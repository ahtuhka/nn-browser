import { createHash, randomUUID } from "node:crypto";
import type { RuntimeSessionStore } from "../src/runtime/storage/RuntimeSessionStore";
import {
  type FitContractBindingEvidence,
  type FitContractCompilation,
  type FitContractCompileInput,
  type FitContractConfirmation,
  type FitContractConfirmInput,
  type FitContractProfileInput,
  type FitContractRevision,
  fitContractMeasurementOf,
  validFitContractDraft,
} from "../src/domain/fit-contract/FitContract";
import type { RuntimeTraceSink } from "../src/runtime/workflow/executeEffect";
import { DEFAULT_DEEPSEEK_SETTINGS } from "../src/domain/settings/DeepSeekSettings";
import { renderAuthorApprovedPrompt } from "../src/prompts/renderPrompt";
import { parseFitContract, type FitContractParseResult } from "../src/prompts/parsers/fitContractParser";
import {
  profileSnippetForFitContractCompiler,
} from "../src/runtime/hh-ai-stages/renderHhAiStagePrompt";
import {
  candidateProfileCanonicalJson,
  candidateProfileRevision,
} from "../../interface/external-surfaces/start-modal-shared/candidateProfileRevision";
import type { CandidateProfileSnapshot } from "../../interface/external-surfaces/start-modal-shared/candidateProfileModel";
import type { BrowserHost } from "./browserHost";
import { runCandidateCrmAi } from "./candidateCrmAi";
import type { CandidateCrmStore } from "./candidateCrmStore";

export type FitContractCoordinator = {
  compile(input: FitContractCompileInput): Promise<FitContractCompilation>;
  confirm(input: FitContractConfirmInput): Promise<FitContractRevision>;
  readLatest(): Promise<FitContractRevision | null>;
  readHistory(): Promise<FitContractRevision[]>;
};

export function createFitContractCoordinator(
  browser: BrowserHost,
  store: CandidateCrmStore,
  runtimeStore?: RuntimeSessionStore,
  onConfirmed?: (contract: FitContractRevision) => void | Promise<void>,
  runtimeTrace?: RuntimeTraceSink,
): FitContractCoordinator {
  /*
    Сбор правил раньше не оставлял в трассе ни одной записи: когда он падал,
    разбираться было не с чем. Профиль и текст правил сюда не попадают —
    только слаги, причины отказа и поправки оформления.
  */
  const trace = (record: Record<string, unknown>) => {
    runtimeTrace?.({ occurredAt: new Date().toISOString(), ...record } as Parameters<RuntimeTraceSink>[0]);
  };
  return {
    compile: async (input) => {
      const compileId = randomUUID();
      if (!input || typeof input !== "object") throw new Error("fit_contract_input_invalid");
      const profile = parseProfile(input.candidateProfile);
      if (input.aiConsentAccepted !== true) throw new Error("fit_contract_ai_consent_required");
      if (await autoApplyOwnsBrowser(runtimeStore)) throw new Error("candidate_crm_auto_apply_active");
      /*
        Имена критериев прошлого контракта уходят в промпт: по имени собрана
        вся накопленная статистика, и то же требование под новым именем
        означало бы, что история критерия начинается заново.
      */
      const prompt = await renderAuthorApprovedPrompt("deepseek.contract.compile_from_profile", {
        candidate_profile_snippet: profileSnippetForFitContractCompiler(profile),
        existing_check_names_block: existingCheckNamesBlock(await store.readLatestFitContract().catch(() => null)),
      });
      if (prompt.disabledReason) throw new Error(prompt.disabledReason);
      trace({ event: "fit_contract_compile_started", sessionId: compileId, correlationId: compileId, promptHash: prompt.promptHash });
      const diagnostics: Array<Extract<FitContractParseResult, { accepted: false }>> = [];
      const evidence: FitContractBindingEvidence[] = [];
      for (let attemptNumber = 1; attemptNumber <= 3; attemptNumber += 1) {
        /* Обрыв на стороне провайдера — самая частая причина, по которой сбор
           правил не доходит до разбора; без этой записи её не видно вообще. */
        const result = await runCandidateCrmAi(
          browser,
          `fit_contract_${randomUUID()}_${attemptNumber}`,
          "contract_compile_from_profile",
          prompt.text,
          prompt.promptHash,
          DEFAULT_DEEPSEEK_SETTINGS,
          0,
          () => true,
          parseFitContract,
          undefined,
          attemptNumber,
        ).catch((cause: unknown) => {
          trace({
            event: "fit_contract_compile_threw",
            sessionId: compileId,
            correlationId: compileId,
            attemptNumber,
            reasonCode: cause instanceof Error ? cause.message : "unknown",
          });
          throw cause;
        });
        evidence.push(bindingEvidence(result));
        if (result.value.accepted) {
          trace({
            event: "fit_contract_compile_succeeded",
            sessionId: compileId,
            correlationId: compileId,
            attemptNumber,
            slugs: result.value.value.checks.map((check) => check.slug),
            measurements: result.value.value.checks.map((check) => fitContractMeasurementOf(check)),
            adjustments: result.value.adjustments,
          });
          return {
            accepted: true,
            draft: result.value.value,
            compilerPromptHash: prompt.promptHash,
            bindingEvidence: evidence,
            candidateProfileId: candidateProfileRevision(profile),
            profileSha256: profileSha256(profile),
          };
        }
        trace({
          event: "fit_contract_compile_attempt_rejected",
          sessionId: compileId,
          correlationId: compileId,
          attemptNumber,
          reason: result.value.reason,
          detail: result.value.detail,
          ...(result.value.line ? { line: result.value.line } : {}),
        });
        diagnostics.push(result.value);
      }
      trace({ event: "fit_contract_compile_failed", sessionId: compileId, correlationId: compileId, attemptCount: diagnostics.length });
      return {
        accepted: false,
        reason: "fit_contract_compile_failed",
        diagnostics,
        compilerPromptHash: prompt.promptHash,
        bindingEvidence: evidence,
      };
    },
    confirm: async (input) => {
      if (!input || typeof input !== "object") throw new Error("fit_contract_input_invalid");
      const profile = parseProfile(input.candidateProfile);
      if (!validFitContractDraft(input.draft)) throw new Error("fit_contract_invalid");
      const confirmation: FitContractConfirmation = {
        ...structuredClone(input.draft),
        candidateProfileId: candidateProfileRevision(profile),
        profileSha256: profileSha256(profile),
        source: input.source,
        compilerPromptHash: input.compilerPromptHash,
        bindingEvidence: structuredClone(input.bindingEvidence),
      };
      const confirmed = await store.confirmFitContract(confirmation);
      trace({
        event: "fit_contract_confirmed",
        sessionId: `contract_${confirmed.contractRev}`,
        correlationId: `contract_${confirmed.contractRev}`,
        contractRev: confirmed.contractRev,
        source: confirmed.source,
        slugs: confirmed.checks.map((check) => check.slug),
        measurements: confirmed.checks.map((check) => fitContractMeasurementOf(check)),
      });
      await onConfirmed?.(confirmed);
      return confirmed;
    },
    readLatest: () => store.readLatestFitContract(),
    readHistory: () => store.readFitContractHistory(),
  };
}

function existingCheckNamesBlock(contract: FitContractRevision | null): string {
  const checks = contract?.checks ?? [];
  return checks.length
    ? checks.map((check) => `   ${check.slug} — ${check.label}`).join("\n")
    : "   контракта ещё не было, имена придумай сам";
}

function parseProfile(value: FitContractProfileInput): CandidateProfileSnapshot {
  if (!value || typeof value !== "object") throw new Error("fit_contract_profile_invalid");
  const field = (candidate: unknown, maximum: number) => {
    if (typeof candidate !== "string" || candidate.length > maximum) throw new Error("fit_contract_profile_invalid");
    return candidate.replace(/\r\n?/gu, "\n").trim();
  };
  const profile = {
    searchStrategy: field(value.searchStrategy, 50_000),
    marketOffer: field(value.marketOffer, 50_000),
    desiredPrice: field(value.desiredPrice, 10_000),
    stopFactors: field(value.stopFactors, 50_000),
    contacts: field(value.contacts, 10_000),
    coverLetterStylePreferences: value.coverLetterStylePreferences === null
      ? null
      : field(value.coverLetterStylePreferences, 20_000),
  };
  if (!profile.searchStrategy || !profile.marketOffer || !profile.desiredPrice || !profile.stopFactors) {
    throw new Error("fit_contract_profile_invalid");
  }
  return profile;
}

function profileSha256(profile: CandidateProfileSnapshot): `sha256:${string}` {
  return `sha256:${createHash("sha256").update(candidateProfileCanonicalJson(profile), "utf8").digest("hex")}`;
}

function bindingEvidence(result: Awaited<ReturnType<typeof runCandidateCrmAi<FitContractParseResult>>>): FitContractBindingEvidence {
  return {
    attemptNumber: result.attemptNumber,
    deepSeekSpaceId: result.deepSeekSpaceId,
    promptHash: result.bindingEvidence.promptHash,
    submittedPromptHash: result.bindingEvidence.submittedPromptHash ?? result.bindingEvidence.promptHash,
    answerHash: result.answerHash,
    assistantAnswerIndex: result.bindingEvidence.assistantAnswerIndex,
    preSubmitAssistantCount: result.bindingEvidence.preSubmitAssistantCount ?? 0,
    answerSourceMode: result.bindingEvidence.answerSourceMode ?? "assistant_main_final",
  };
}

async function autoApplyOwnsBrowser(runtimeStore?: RuntimeSessionStore): Promise<boolean> {
  const activeSessionId = await runtimeStore?.readActiveSessionId();
  const state = activeSessionId ? await runtimeStore?.readSession(activeSessionId) : undefined;
  if (!state) return false;
  if (state.turboRuntime?.enabled && state.hhVacancyTerminals.length < state.queue.length) return true;
  return !["planned", "start_blocked", "paused_by_user", "restarted_by_user", "done", "done_with_unresolved_items", "failed_with_unresolved_action"]
    .includes(state.sessionState);
}
