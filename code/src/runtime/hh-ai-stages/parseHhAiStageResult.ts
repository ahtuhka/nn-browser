import { aiStageValidator } from "../policies/aiStageValidator";
import { parseStage2ResponsePlan } from "../../prompts/parsers/stage2ResponsePlanParser";
import type { RuntimeState } from "../state/RuntimeState";
import type { HhAiStageKind } from "./HhAiStageKind";
import { buildRuntimeStage2ResumeChoiceConfig } from "./stage2ResumeChoiceOptions";
import { parseNativeTestAnswer } from "../../prompts/parsers/nativeTestAnswerParser";
import { resolveNativeTestAnswerPlan } from "../native-test/resolveNativeTestAnswerPlan";
import { buildRuntimeCandidateEvidence } from "../candidate-evidence/buildRuntimeCandidateEvidence";
import { formatVacancyForAiPrompt } from "./vacancyText";
import { stableHash } from "../../prompts/renderPrompt";
import type { RouteOutcome, Stage1Diagnostic, Stage1FitDetailBlock, Stage1RouteFitCapsule } from "../../domain/ai/RouteOutcome";
import { vacancyTextForAiPrompt } from "./renderHhAiStagePrompt";
import { deriveFitContractRoute } from "../../domain/fit-contract/FitContract";

export function parseHhAiStageResult(stage: HhAiStageKind, text: string, state?: RuntimeState) {
  if (stage === "prompt_injection_sanitize") {
    return aiStageValidator.stage0(text, {
      sourceVacancyText: state?.currentVacancy ? formatVacancyForAiPrompt(state.currentVacancy) : undefined,
      title: state?.currentVacancy?.title,
      employer: state?.currentVacancy?.company,
      salary: state?.currentVacancy?.salary,
    });
  }
  if (stage === "route") {
    const parsed = aiStageValidator.stage1(text, state?.sessionSnapshot?.fitContract);
    if (!parsed.accepted || !state?.currentVacancy) return parsed;
    const vacancyText = vacancyTextForAiPrompt(state);
    const value = postprocessStage1(parsed.value, vacancyText);
    return {
      ...parsed,
      value: {
        ...value,
        fitCapsule: {
          ...value.fitCapsule,
          salary: state.currentVacancy.salary?.trim() || "не указана",
        },
      },
    };
  }
  if (stage === "resume_choice_and_letter_draft") {
    const config = state ? buildRuntimeStage2ResumeChoiceConfig(state) : undefined;
    if (!config || config.mode === "resume_choice_inactive") return aiStageValidator.stage2FixedResume(text);
    if (config.disabledReason) return { accepted: false as const, reason: config.disabledReason };
    const parsed = parseStage2ResponsePlan(text, "resume_choice_active", { allowedOptions: config.allowedOptions });
    if (!parsed.accepted) return parsed;
    const selectedResumeId = config.allowedOptions.find((option) => option.key === parsed.selectedResumeKey)?.resumeId;
    return { ...parsed, selectedResumeId };
  }
  if (stage === "native_test_answer") {
    const current = state?.currentNativeTest;
    if (!state || !current?.observation || !state.currentVacancy) return { accepted: false as const, reason: "native_test_observation_missing" };
    const parsed = parseNativeTestAnswer(text);
    if (!parsed.accepted) return parsed;
    if (parsed.kind === "manual") return { accepted: true as const, value: { kind: "manual", reasonCode: parsed.reasonCode, reason: parsed.reason } };
    const resolved = resolveNativeTestAnswerPlan({
      sessionId: state.sessionId,
      vacancyId: state.currentVacancy.vacancyId,
      observation: current.observation,
      answers: parsed.answers,
      candidateEvidence: buildRuntimeCandidateEvidence(state),
      acceptedAt: new Date().toISOString(),
    });
    return resolved.accepted
      ? { accepted: true as const, value: { kind: "answer_plan", plan: resolved.plan } }
      : { accepted: false as const, reason: resolved.reason };
  }
  return aiStageValidator.stage3(text);
}

export function deriveStage1Route(fit: Stage1FitDetailBlock): RouteOutcome {
  const checks = [fit.remote, fit.basePay, fit.noPureCommission, fit.halal, fit.leverage, fit.roleFeasible, fit.workload];
  if (checks.includes("FAIL")) return "ROUTE_BAD";
  if (fit.leverage === "PASS"
    && (fit.basePay === "PASS" || fit.basePay === "UNKNOWN")
    && (fit.remote === "PASS" || fit.remote === "NA")
    && fit.noPureCommission === "PASS"
    && fit.halal === "PASS"
    && fit.roleFeasible === "PASS"
    && fit.workload === "PASS") return "ROUTE_GOOD";
  return "ROUTE_MEH";
}

function postprocessStage1(value: Stage1RouteFitCapsule, vacancyText: string): Stage1RouteFitCapsule {
  const diagnostics: Stage1Diagnostic[] = [...(value.diagnostics ?? [])];
  if (value.pay?.evidence && !vacancyContainsEvidence(vacancyText, value.pay.evidence)) diagnostics.push("pay_ev_not_in_vacancy_text");
  if (value.facts?.evidence && !vacancyContainsEvidence(vacancyText, value.facts.evidence)) diagnostics.push("facts_ev_not_in_vacancy_text");
  const derivedRoute = value.fitContractDetail
    ? deriveFitContractRoute(value.fitContractDetail.checks)
    : value.fitDetail
      ? deriveStage1Route(value.fitDetail)
      : undefined;
  if (derivedRoute && derivedRoute !== value.route) diagnostics.push("route_checks_conflict");
  return {
    ...value,
    ...(derivedRoute ? { derivedRoute } : {}),
    vacancyTextHash: stableHash(vacancyText),
    ...(diagnostics.length ? { diagnostics: [...new Set(diagnostics)] } : {}),
  };
}

function vacancyContainsEvidence(vacancyText: string, evidence: string): boolean {
  return normalizeEvidence(vacancyText).includes(normalizeEvidence(evidence));
}

function normalizeEvidence(value: string): string {
  return value
    .replace(/[«»„“”‟]/g, "\"")
    .replace(/[‘’‚‛]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}
