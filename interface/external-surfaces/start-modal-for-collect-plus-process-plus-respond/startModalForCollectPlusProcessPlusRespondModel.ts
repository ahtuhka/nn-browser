import type { CandidateProfileSnapshot } from "../start-modal-shared/candidateProfileModel"
export { profileFields } from "../start-modal-shared/candidateProfileFields"
import { buildAiStartFinalSummary, clampNumber, selectAiStartCandidateProfile, selectAiStartCanGoNext, selectAiStartNextLabel, selectAiStartProfileCompletion, selectAiStartProfileReady, selectAiStartResumePolicyValid } from "../start-modal-shared/aiStartModelShared"
export { appendUnique, compactList, formatTime, pad2, parseTime, removeNormalized, wrapIndex } from "../start-modal-shared/aiStartModelShared"
import { createCommonStartModalState, emptyEmployerRules, reduceCommonStartModalAction, type CommonStartModalAction, type CommonStartModalState } from "../start-modal-shared/startModalCommonModel"
import type { SavedFilterSettingsSnapshot } from "../start-modal-shared/filterSettingsModel"
import type { ResumeBucketName, ResumeCandidate, ResumePolicyMode, ResumePolicySnapshot, SemanticFallbackPolicy } from "../start-modal-shared/resumePolicyModel"
import { canonicalizeResumePolicy as canonicalizeSharedResumePolicy, createDefaultResumePolicy as createSharedDefaultResumePolicy, moveResume as moveSharedResume, normalizeResumeScanResult, resumeBucketFor, setResumePolicyMode as setSharedResumePolicyMode } from "../start-modal-shared/resumePolicyOperations"
import type { SessionPlanDraft } from "../start-modal-shared/sourceInputModel"
import type { SessionFitContract } from "../../../code/src/domain/fit-contract/FitContract"
export { KEYWORD_MIN_MEANINGFUL_LENGTH, MAX_SOURCE_FILE_SIZE_BYTES, SOURCE_FILE_ACCEPT, SUPPORTED_SOURCE_FILE_EXTENSIONS } from "../start-modal-shared/startModalConstants"
export { applySourceColumnMapping, createCurrentContextSessionPlan, createFailedSourceImportDraft, createUploadedSourceSessionPlan, emptySourceImportDraft, emptySummary, parseSourceFile } from "../start-modal-shared/sourceImportDraft"
export { booleanPreviewTokens, buildKeywordRule, employerIdFrom, normalizeEmployerNameToken, normalizeKeywordRule, normalizeOperator, tokenizeBoolean, validateBoolean, validateEmployerRules } from "../start-modal-shared/filterRulesDraft"

/* START: public Start flow contract */
export type RunMode = "collect_plus_process_plus_respond"
export type StepId = "ai_consent" | "deepseek_accounts" | "source" | "profile" | "filters" | "boundaries" | "resumes" | "final"
export type DuplicateResponsePolicy = "one_representative_per_duplicate_group" | "respond_to_all_duplicate_locations"
export type RouteResponsePolicy = "respond_good_only" | "respond_good_and_meh"
export type NativeTestAutomationPolicyMode = "disabled" | "answer_supported_tests"

export type { CandidateProfileSnapshot, ProfileFieldKey } from "../start-modal-shared/candidateProfileModel"
export type { EmployerFilterMode, EmployerFilterRules, SavedFilterSettingsSnapshot } from "../start-modal-shared/filterSettingsModel"
export type { ResumeBucketName, ResumeCandidate, ResumePolicyMode, ResumePolicySnapshot, ResumeScanResult, SemanticFallbackPolicy } from "../start-modal-shared/resumePolicyModel"
export type { SessionPlanDraft, SessionPlanLaunchKind, SourceChoiceMode, SourceColumnMapping, SourceImportDraft, SourceImportRow, SourceImportSummary, SourceInput, SourceInputType, SourceResolutionBranch, SourceValidationState } from "../start-modal-shared/sourceInputModel"

export type StartSessionSnapshot = {
  runMode: RunMode
  sessionPlan: SessionPlanDraft | null
  candidateProfile: CandidateProfileSnapshot
  fitContract: SessionFitContract | null
  savedFilterSettings: SavedFilterSettingsSnapshot
  duplicateResponsePolicy: DuplicateResponsePolicy
  routeResponsePolicy: RouteResponsePolicy
  dailyResponseLimit: number
  schedulePolicy: {
    windowStartLocalTime: string
    windowEndLocalTime: string
  }
  nativeTestAutomationPolicy: {
    mode: NativeTestAutomationPolicyMode
  }
  resumePolicySnapshot: ResumePolicySnapshot | null
  aiDataTransferConsentAccepted: boolean
  deepSeekSpaceIds: string[]
  turboModeEnabled: boolean
  finalSelectedSettingsPreviewAccepted: boolean
}
/* END: public Start flow contract */

export type StartModalInitialDraft = Partial<{
  sessionPlan: SessionPlanDraft | null
  candidateProfile: Partial<CandidateProfileSnapshot>
  savedFilterSettings: Partial<SavedFilterSettingsSnapshot>
  duplicateResponsePolicy: DuplicateResponsePolicy
  routeResponsePolicy: RouteResponsePolicy
  dailyResponseLimit: number
  schedulePolicy: Partial<StartSessionSnapshot["schedulePolicy"]>
  nativeTestAutomationPolicy: Partial<StartSessionSnapshot["nativeTestAutomationPolicy"]>
  resumePolicySnapshot: ResumePolicySnapshot | null
  // Первый запуск начинает с одного явно выбранного резюме; опытный запуск
  // сохраняет прежнее чередование.
  defaultMultiResumePolicyMode: ResumePolicyMode
}>

/* START: constants and authored copy */
export const RUN_MODE: RunMode = "collect_plus_process_plus_respond"
export const DEFAULT_DUPLICATE_POLICY: DuplicateResponsePolicy = "one_representative_per_duplicate_group"
export const DEFAULT_ROUTE_RESPONSE_POLICY: RouteResponsePolicy = "respond_good_and_meh"
export const DEFAULT_NATIVE_TEST_AUTOMATION_MODE: NativeTestAutomationPolicyMode = "disabled"
export const DEFAULT_MULTI_RESUME_POLICY_MODE: ResumePolicyMode = "ab_test_rotation"
export const DAILY_RESPONSE_LIMIT_MIN = 1
export const DAILY_RESPONSE_LIMIT_MAX = 200
export const DEFAULT_DAILY_RESPONSE_LIMIT = 50
export const DEFAULT_SCHEDULE_START = "08:00"
export const DEFAULT_SCHEDULE_END = "19:00"
export const SOURCE_IMPORT_MESSAGES = {
  adapterMissing: "Подключите проверку резюме из основного интеграционного слоя.",
  currentContextAdapterMissing: "Подключите проверку открытой страницы из основного интеграционного слоя.",
  unsupportedFile: "Поддерживаются только CSV, TXT и XLSX.",
  tooLarge: "Файл слишком большой. Максимальный размер для стартовой модалки - 5 МБ.",
  readFailed: "Не удалось прочитать файл.",
  xlsxReadFailed: "Не удалось прочитать XLSX. Сохраните таблицу как CSV/TXT или проверьте первый лист файла.",
} as const

export const ROUTE_POLICY_OPTIONS: Array<{ label: string; value: RouteResponsePolicy }> = [
  { label: "Только подходящие", value: "respond_good_only" },
  { label: "Подходящие и возможные", value: "respond_good_and_meh" },
]

export const DUPLICATE_POLICY_OPTIONS: Array<{ label: string; value: DuplicateResponsePolicy }> = [
  { label: "откликаться на один повтор", value: "one_representative_per_duplicate_group" },
  { label: "откликаться на все повторы", value: "respond_to_all_duplicate_locations" },
]

export const TEST_POLICY_OPTIONS: Array<{ label: string; value: NativeTestAutomationPolicyMode }> = [
  { label: "Пройти тест", value: "answer_supported_tests" },
  { label: "Оставить в «Нужно внимание»", value: "disabled" },
]

export const RESUME_POLICY_MODE_OPTIONS: Array<{ label: string; value: ResumePolicyMode }> = [
  { label: "Выбирать резюме по смыслу", value: "semantic_best_fit" },
  { label: "Использовать одно резюме", value: "single_selected_resume" },
  { label: "Чередовать выбранные резюме", value: "ab_test_rotation" },
]

export const SEMANTIC_FALLBACK_OPTIONS: Array<{ label: string; value: SemanticFallbackPolicy }> = [
  { label: "Откликаться выбранным по смыслу, но можно заменить если иначе никак", value: "allow_semantic_substitution" },
  { label: "Строго по смыслу, без замены", value: "strict_semantic_resume_only" },
]

export const steps: Array<{ id: StepId; title: string }> = [
  { id: "ai_consent", title: "Вы согласны работать с ИИ?" },
  { id: "deepseek_accounts", title: "Какие аккаунты DeepSeek использовать?" },
  { id: "profile", title: "Расскажите о себе" },
  { id: "source", title: "Откуда берем вакансии?" },
  { id: "filters", title: "Не все вакансии одинаково полезны" },
  { id: "boundaries", title: "Границы дозволенного" },
  { id: "resumes", title: "Какими резюме откликаемся?" },
  { id: "final", title: "Финальная проверка перед стартом" },
]
/* END: constants and authored copy */

/* START: state model */
export type StartModalState = CommonStartModalState<ResumePolicySnapshot> & {
  duplicateResponsePolicy: DuplicateResponsePolicy
  routeResponsePolicy: RouteResponsePolicy
  dailyResponseLimit: number
  defaultMultiResumePolicyMode: ResumePolicyMode
  nativeTestAutomationMode: NativeTestAutomationPolicyMode
}

export type StartModalAction = CommonStartModalAction<ResumePolicySnapshot>
  | { type: "set_route_policy"; value: RouteResponsePolicy }
  | { type: "set_duplicate_policy"; value: DuplicateResponsePolicy }
  | { type: "set_daily_limit"; value: number }
  | { type: "set_test_policy"; value: NativeTestAutomationPolicyMode }

export { emptyEmployerRules }

export function createInitialState(initialDraft: StartModalInitialDraft = {}): StartModalState {
  const nativeTestMode = initialDraft.nativeTestAutomationPolicy?.mode ?? DEFAULT_NATIVE_TEST_AUTOMATION_MODE
  return {
    ...createCommonStartModalState({
      candidateProfile: initialDraft.candidateProfile,
      resumePolicy: initialDraft.resumePolicySnapshot ?? null,
      savedFilterSettings: initialDraft.savedFilterSettings,
      scheduleEnd: initialDraft.schedulePolicy?.windowEndLocalTime ?? DEFAULT_SCHEDULE_END,
      scheduleStart: initialDraft.schedulePolicy?.windowStartLocalTime ?? DEFAULT_SCHEDULE_START,
      sessionPlan: initialDraft.sessionPlan,
    }),
    duplicateResponsePolicy: initialDraft.duplicateResponsePolicy ?? DEFAULT_DUPLICATE_POLICY,
    routeResponsePolicy: initialDraft.routeResponsePolicy ?? DEFAULT_ROUTE_RESPONSE_POLICY,
    dailyResponseLimit: clampNumber(Math.round(initialDraft.dailyResponseLimit ?? DEFAULT_DAILY_RESPONSE_LIMIT), DAILY_RESPONSE_LIMIT_MIN, DAILY_RESPONSE_LIMIT_MAX),
    defaultMultiResumePolicyMode: initialDraft.defaultMultiResumePolicyMode ?? DEFAULT_MULTI_RESUME_POLICY_MODE,
    nativeTestAutomationMode: nativeTestMode === "answer_supported_tests" ? "answer_supported_tests" : DEFAULT_NATIVE_TEST_AUTOMATION_MODE,
  }
}

export function startModalReducer(state: StartModalState, action: StartModalAction): StartModalState {
  switch (action.type) {
    case "set_route_policy": return { ...state, routeResponsePolicy: action.value }
    case "set_duplicate_policy": return { ...state, duplicateResponsePolicy: action.value }
    case "set_daily_limit": return { ...state, dailyResponseLimit: clampNumber(Math.round(action.value), DAILY_RESPONSE_LIMIT_MIN, DAILY_RESPONSE_LIMIT_MAX) }
    case "set_test_policy": return { ...state, nativeTestAutomationMode: action.value }
    default:
      return reduceCommonStartModalAction(state, action, {
        canonicalizeResumePolicy,
        createDefaultResumePolicy: (resumes) => createSharedDefaultResumePolicy(resumes, state.defaultMultiResumePolicyMode),
        currentContextAdapterMissing: SOURCE_IMPORT_MESSAGES.currentContextAdapterMissing,
        normalizeResumeScanResult,
        stepCount: steps.length,
      })
  }
}

/* END: state model */

/* START: selectors */
export function selectCandidateProfile(state: StartModalState): CandidateProfileSnapshot {
  return selectAiStartCandidateProfile(state)
}

export function selectProfileReady(state: StartModalState) {
  return selectAiStartProfileReady(state)
}

export function selectProfileCompletion(state: StartModalState) {
  return selectAiStartProfileCompletion(state)
}

export function selectResumePolicyValid(state: StartModalState) {
  return selectAiStartResumePolicyValid(state, true)
}

export function selectCanGoNext(state: StartModalState) {
  return selectAiStartCanGoNext(state, steps, selectResumePolicyValid(state))
}

export function selectNextLabel(state: StartModalState) {
  return selectAiStartNextLabel(state, steps, "Начать автоотклики")
}

export function selectStartSessionSnapshot(state: StartModalState): StartSessionSnapshot {
  return {
    runMode: RUN_MODE,
    sessionPlan: state.sessionPlan,
    candidateProfile: selectCandidateProfile(state),
    fitContract: null,
    savedFilterSettings: {
      unwantedEmployerRules: state.employerRules,
      unwantedKeywordRules: state.unwantedKeywordRules,
    },
    duplicateResponsePolicy: state.duplicateResponsePolicy,
    routeResponsePolicy: state.routeResponsePolicy,
    dailyResponseLimit: state.dailyResponseLimit,
    schedulePolicy: {
      windowStartLocalTime: state.scheduleWindowStartLocalTime,
      windowEndLocalTime: state.scheduleWindowEndLocalTime,
    },
    nativeTestAutomationPolicy: {
      mode: state.nativeTestAutomationMode,
    },
    resumePolicySnapshot: canonicalizeResumePolicy(state.resumePolicy),
    aiDataTransferConsentAccepted: state.aiConsentAccepted,
    deepSeekSpaceIds: [],
    turboModeEnabled: false,
    finalSelectedSettingsPreviewAccepted: state.finalAccepted,
  }
}
/* END: selectors */

/* START: resume policy model */
export { normalizeResumeScanResult, resumeBucketFor }

export function createDefaultResumePolicy(resumes: ResumeCandidate[]): ResumePolicySnapshot | null {
  return createSharedDefaultResumePolicy(resumes, DEFAULT_MULTI_RESUME_POLICY_MODE)
}

export function canonicalizeResumePolicy(policy: ResumePolicySnapshot | null, resumes?: ResumeCandidate[]): ResumePolicySnapshot | null {
  return canonicalizeSharedResumePolicy(policy, resumes, true)
}

export function setResumePolicyMode(policy: ResumePolicySnapshot, resumes: ResumeCandidate[], resumeUsageMode: ResumePolicyMode): ResumePolicySnapshot {
  return setSharedResumePolicyMode(policy, resumes, resumeUsageMode, true)
}

export function moveResume(policy: ResumePolicySnapshot, resumes: ResumeCandidate[], resumeId: string, target: ResumeBucketName): ResumePolicySnapshot {
  return moveSharedResume(policy, resumes, resumeId, target, true)
}
/* END: resume policy model */

/* START: final summary */
export function dailyLimitTempoLabel(limit: number) {
  if (limit <= 20) return "маловато, вас будут нечасто замечать"
  if (limit <= 50) return "нормально, баланс безопасности и количества"
  if (limit <= 100) return "выше нормы, годится только на короткий срок"
  return "много, день-два - и нужно будет сбавить темп"
}

export function finalSummaryParagraphs(snapshot: StartSessionSnapshot, resumes: ResumeCandidate[] | null, deepSeekAccountLabels: Readonly<Record<string, string>> = {}) {
  return buildAiStartFinalSummary({
    candidateProfile: snapshot.candidateProfile,
    deepSeekAccountLabels,
    deepSeekSpaceIds: snapshot.deepSeekSpaceIds,
    finalNote: realResponsesNote(snapshot),
    policyParagraphs: [
      { label: "Дубликаты", text: duplicateResponsePolicySummary(snapshot.duplicateResponsePolicy) },
      { label: "Отклики", text: routeResponsePolicySummary(snapshot.routeResponsePolicy) },
      { label: "Тесты", text: nativeTestPolicySummary(snapshot.nativeTestAutomationPolicy.mode) },
      { label: "Скорость", text: snapshot.turboModeEnabled ? "турбо-режим: вакансии анализируются параллельно, отклики отправляются по одному, CRM обновляется по мере обработки." : "обычный последовательный режим." },
      {
        label: "Лимит",
        text: `${snapshot.dailyResponseLimit} в сутки - ${dailyLimitTempoLabel(snapshot.dailyResponseLimit)}. Работаем каждый день с ${snapshot.schedulePolicy.windowStartLocalTime} до ${snapshot.schedulePolicy.windowEndLocalTime}.`,
      },
    ],
    resumePolicySnapshot: snapshot.resumePolicySnapshot,
    resumePurpose: "response",
    resumes,
    savedFilterSettings: snapshot.savedFilterSettings,
    sessionPlan: snapshot.sessionPlan,
  })
}

export function realResponsesNote(snapshot: Pick<StartSessionSnapshot, "dailyResponseLimit" | "routeResponsePolicy" | "schedulePolicy">) {
  const scope = snapshot.routeResponsePolicy === "respond_good_only" ? "только на подходящие вакансии" : "на подходящие и возможные вакансии"
  return `NN начнет отправлять настоящие отклики: до ${snapshot.dailyResponseLimit} в сутки, с ${snapshot.schedulePolicy.windowStartLocalTime} до ${snapshot.schedulePolicy.windowEndLocalTime}, ${scope}.`
}

function routeResponsePolicySummary(routePolicy: RouteResponsePolicy) {
  return routePolicy === "respond_good_only" ? "автоматически откликаемся только на хорошие вакансии." : "автоматически откликаемся на хорошие и средние вакансии."
}

function duplicateResponsePolicySummary(duplicateResponsePolicy: DuplicateResponsePolicy) {
  return duplicateResponsePolicy === "respond_to_all_duplicate_locations"
    ? "если одна вакансия встретится в нескольких местах, допускаем отклик в каждой найденной точке."
    : "если одна вакансия встретится в нескольких местах, берем один представитель и не плодим повторные отклики."
}

function nativeTestPolicySummary(testMode: NativeTestAutomationPolicyMode) {
  return testMode === "answer_supported_tests"
    ? "пробуем проходить тесты автоматически; если ответа нет в профиле, вакансия останется в «Нужно внимание»."
    : "не проходим тесты автоматически, такие вакансии остаются в «Нужно внимание»."
}

/* END: final summary */
