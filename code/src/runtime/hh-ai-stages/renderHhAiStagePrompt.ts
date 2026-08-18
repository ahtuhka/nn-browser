import type { HhNativeTestObservation } from "../../adapters/hh/page-recognition/response-fill/readHhNativeTest";
import { PROMPT_FRAGMENT_PATHS } from "../../prompts/approvedPromptAssetManifest.generated";
import { loadPromptAssetText, renderAuthorApprovedPrompt, stableHash, type PromptRenderResult } from "../../prompts/renderPrompt";
import { buildNativeTestAnswerSheet } from "../native-test/buildNativeTestAnswerSheet";
import type { RuntimeState } from "../state/RuntimeState";
import { buildRuntimeStage2ResumeChoiceConfig, formatRuntimeStage2ResumeChoiceOptions } from "./stage2ResumeChoiceOptions";
import { formatVacancyForAiPrompt } from "./vacancyText";
import type { CandidateProfile } from "../../domain/profile/CandidateProfile";
import { FIT_CONTRACT_MAX_TAG_LENGTH, fitContractMeasurementOf, type SessionFitContract } from "../../domain/fit-contract/FitContract";

export const FIT_DETAIL_CONTRACT_BLOCK_MAX_CHARS = 8_000;

export function renderHhAiPromptInjectionSanitizePrompt(state: RuntimeState): Promise<PromptRenderResult> {
  return renderAuthorApprovedPrompt("deepseek.stage0.prompt_injection_sanitize", { vacancy_text: formatVacancyForAiPrompt(state.currentVacancy) });
}

export function renderHhAiRoutePrompt(state: RuntimeState): Promise<PromptRenderResult> {
  return renderAuthorApprovedPrompt("deepseek.stage1.route_fit_capsule", {
    candidate_profile_snippet: profile(state),
    vacancy_text: vacancyTextForAiPrompt(state),
    company_context_snippet: companyContextForAiPrompt(state),
    fit_detail_contract_block: renderFitDetailContractBlock(state.sessionSnapshot?.fitContract),
  });
}

export async function renderHhAiFixedResumePlanPrompt(state: RuntimeState): Promise<PromptRenderResult> {
  return renderAuthorApprovedPrompt("deepseek.stage2.response_plan_fixed_resume", {
    candidate_profile_snippet: profile(state),
    vacancy_text: vacancyTextForAiPrompt(state),
    stage2_resume_policy_block: await fragment("stage2_resume_choice_forbidden_block"),
    cover_letter_style_preferences_block: await style(state),
  });
}

export async function renderHhAiResponsePlanPrompt(state: RuntimeState): Promise<PromptRenderResult> {
  const config = buildRuntimeStage2ResumeChoiceConfig(state);
  if (config.mode === "resume_choice_inactive") return renderHhAiFixedResumePlanPrompt(state);
  if (config.disabledReason) return disabledPrompt("deepseek.stage2.response_plan_semantic_resume", config.disabledReason);
  const resumeOptions = formatRuntimeStage2ResumeChoiceOptions(config.allowedOptions);
  const policyBlock = (await fragment("stage2_resume_choice_required_block"))
    .replaceAll("{{stage2_resume_options}}", resumeOptions)
    .replaceAll("{{allowed_resume_options}}", resumeOptions)
    .replaceAll("{{instruction_for_semantic_resume_choice}}", config.instruction)
    .replaceAll("{{resume_usage_explanation}}", config.instruction);
  return renderAuthorApprovedPrompt("deepseek.stage2.response_plan_semantic_resume", {
    candidate_profile_snippet: profile(state),
    vacancy_text: vacancyTextForAiPrompt(state),
    stage2_resume_policy_block: policyBlock,
    stage2_resume_options: resumeOptions,
    instruction_for_semantic_resume_choice: config.instruction,
    cover_letter_style_preferences_block: await style(state),
  });
}

export async function renderHhAiCoverLetterPrompt(state: RuntimeState): Promise<PromptRenderResult> {
  return renderAuthorApprovedPrompt("deepseek.stage3.cover_letter", {
    candidate_profile_snippet: profile(state),
    vacancy_text: vacancyTextForAiPrompt(state),
    response_plan_text: state.stage2PlanningText?.trim() || "unknown",
    cover_letter_style_preferences_block: await style(state),
  });
}

export function renderHhNativeTestAnswerPrompt(state: RuntimeState, observation: HhNativeTestObservation, retryContext = "none"): Promise<PromptRenderResult> {
  return renderAuthorApprovedPrompt("deepseek.native_test_answer", {
    native_test_snippet: buildNativeTestAnswerSheet(state, observation),
    native_test_retry_context: retryContext.trim() || "none",
  });
}

function profile({ sessionSnapshot }: RuntimeState): string {
  const p = sessionSnapshot?.candidateProfile;
  const profileLines = p ? [
    `searchStrategy: ${p.searchStrategy}`,
    `marketOffer: ${p.marketOffer}`,
    `desiredPrice: ${p.desiredPrice}`,
    `stopFactors: ${p.stopFactors}`,
    `contacts: ${p.contacts}`,
  ].filter((line) => line.split(": ")[1]?.trim()) : [];
  const confirmedFacts = (sessionSnapshot?.confirmedCandidateFacts ?? []).map((fact) => `confirmedFact: ${fact.question} — ${fact.answer}`);
  return [...profileLines, ...confirmedFacts].join("\n") || "unknown";
}

export function profileSnippetForFitContractCompiler(profile: Pick<CandidateProfile, "searchStrategy" | "marketOffer" | "desiredPrice" | "stopFactors">): string {
  return [
    `searchStrategy: ${profile.searchStrategy}`,
    `marketOffer: ${profile.marketOffer}`,
    `desiredPrice: ${profile.desiredPrice}`,
    `stopFactors: ${profile.stopFactors}`,
  ].filter((line) => line.split(": ")[1]?.trim()).join("\n") || "unknown";
}

/*
  Строки наблюдений сверх вердикта. Вердикт спрашивается всегда и решает
  маршрут; наблюдение спрашивается только там, где его есть чем измерить, и
  нужно исключительно статистике. Поэтому UNKNOWN здесь разрешён везде: модель
  не должна выдумывать число, которого в вакансии нет.
*/
function observationLines(check: SessionFitContract["checks"][number]): string[] {
  const slug = check.slug.toUpperCase();
  const measurement = fitContractMeasurementOf(check);
  if (measurement === "scale" && check.bands?.length) {
    return [`${slug}_BAND: ${check.bands.join(", ")} или UNKNOWN`];
  }
  if (measurement === "threshold") {
    return [`${slug}_VALUE: число${check.unit ? ` в ${check.unit}` : ""} без пробелов и разделителей или UNKNOWN`];
  }
  if (measurement === "category") {
    return [`${slug}_TAG: область одним словом или коротким словосочетанием до ${FIT_CONTRACT_MAX_TAG_LENGTH} символов или UNKNOWN`];
  }
  return [];
}

export function renderFitDetailContractBlock(contract?: SessionFitContract): string {
  const block = contract
    ? [
        ...contract.checks.flatMap((check) => [
          `${check.slug.toUpperCase()}: PASS, FAIL, PARTIAL, UNKNOWN или NA — ${check.criterion}`,
          ...observationLines(check),
        ]),
        "ODDS: HIGH, MID, LOW или UNKNOWN",
        "WHY: одна фраза до 120 символов",
      ].join("\n")
    : [
        "REMOTE: PASS, FAIL, UNKNOWN или NA",
        "BASE_PAY: PASS, LOW, FAIL или UNKNOWN",
        "NO_PURE_COMMISSION: PASS, FAIL или UNKNOWN",
        "HALAL: PASS или FAIL",
        "LEVERAGE: PASS, WEAK или FAIL",
        "ROLE_FEASIBLE: PASS или FAIL",
        "WORKLOAD: PASS, FAIL или UNKNOWN",
        "ODDS: HIGH, MID, LOW или UNKNOWN",
        "REASONS: от 1 до 4 старых тега через запятую",
        "WHY: одна фраза до 120 символов",
      ].join("\n");
  if (block.length > FIT_DETAIL_CONTRACT_BLOCK_MAX_CHARS) throw new Error("fit_contract_prompt_block_too_large");
  return block;
}

export function vacancyTextForAiPrompt({ currentVacancy, stage0PromptInjectionSanitization }: RuntimeState): string {
  if (!currentVacancy) return "unknown";
  if (stage0PromptInjectionSanitization?.vacancyId === currentVacancy.vacancyId) return stage0PromptInjectionSanitization.sanitizedVacancyText;
  return formatVacancyForAiPrompt(currentVacancy);
}

export function companyContextForAiPrompt({ currentVacancy, currentCompanyContext }: RuntimeState): string {
  if (!currentVacancy || currentCompanyContext?.vacancyId !== currentVacancy.vacancyId || currentCompanyContext.status !== "ready") {
    return "Данные страницы компании недоступны.";
  }
  const company = currentCompanyContext.employer;
  return [
    line("Название", company.name),
    line("Описание", company.descriptionText, 30_000),
    line("Сведения", company.detailsText, 10_000),
    line("Сайт", company.siteUrl),
    line("Адрес", company.address),
    line("Отрасли", company.industries),
    line("Категория", company.category),
    line("Рейтинг", company.rating),
    line("Отзывы", company.reviewCount),
    line("Рекомендуют", company.recommendation),
    company.vacancyCount === null ? null : `Открытых вакансий: ${company.vacancyCount}`,
    company.badges.length ? `Метки: ${company.badges.join(", ")}` : null,
  ].filter((value): value is string => Boolean(value)).join("\n") || "На странице компании нет полезных сведений.";
}

function line(label: string, value: string | null, limit = 2_000): string | null {
  const text = value?.trim();
  return text ? `${label}: ${text.slice(0, limit)}` : null;
}

async function style({ sessionSnapshot }: RuntimeState): Promise<string> {
  const value = sessionSnapshot?.candidateProfile?.coverLetterStylePreferences?.trim();
  return value ? (await fragment("cover_letter_style_preferences_block")).replaceAll("{{cover_letter_style_preferences}}", value) : "";
}

async function fragment(fragmentId: keyof typeof PROMPT_FRAGMENT_PATHS): Promise<string> {
  return loadPromptAssetText(PROMPT_FRAGMENT_PATHS[fragmentId]);
}

function disabledPrompt(templateId: PromptRenderResult["templateId"], reason: string): PromptRenderResult {
  return { templateId, text: "", promptHash: stableHash(""), disabledReason: reason };
}
