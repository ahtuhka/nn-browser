import type { CandidateProfileSnapshot } from "../start-modal-shared/candidateProfileModel"
export { profileFields } from "../start-modal-shared/candidateProfileFields"
import { buildAiStartFinalSummary, selectAiStartCandidateProfile, selectAiStartCanGoNext, selectAiStartNextLabel, selectAiStartProfileCompletion, selectAiStartProfileReady, selectAiStartResumePolicyValid } from "../start-modal-shared/aiStartModelShared"
export { appendUnique, compactList, formatTime, pad2, parseTime, removeNormalized, wrapIndex } from "../start-modal-shared/aiStartModelShared"
import { createCommonStartModalState, emptyEmployerRules, reduceCommonStartModalAction, type CommonStartModalAction, type CommonStartModalState } from "../start-modal-shared/startModalCommonModel"
import type { SavedFilterSettingsSnapshot } from "../start-modal-shared/filterSettingsModel"
import type { ResumeBucketName, ResumeCandidate, ResumePolicySnapshot as SharedResumePolicySnapshot, SemanticFallbackPolicy } from "../start-modal-shared/resumePolicyModel"
import { canonicalizeResumePolicy as canonicalizeSharedResumePolicy, createDefaultResumePolicy as createSharedDefaultResumePolicy, moveResume as moveSharedResume, normalizeResumeScanResult, resumeBucketFor, setResumePolicyMode as setSharedResumePolicyMode } from "../start-modal-shared/resumePolicyOperations"
import type { SessionPlanDraft } from "../start-modal-shared/sourceInputModel"
import type { SessionFitContract } from "../../../code/src/domain/fit-contract/FitContract"
export { KEYWORD_MIN_MEANINGFUL_LENGTH, MAX_SOURCE_FILE_SIZE_BYTES, SOURCE_FILE_ACCEPT, SUPPORTED_SOURCE_FILE_EXTENSIONS } from "../start-modal-shared/startModalConstants"
export { applySourceColumnMapping, createCurrentContextSessionPlan, createFailedSourceImportDraft, createUploadedSourceSessionPlan, emptySourceImportDraft, emptySummary, parseSourceFile } from "../start-modal-shared/sourceImportDraft"
export { booleanPreviewTokens, buildKeywordRule, employerIdFrom, normalizeEmployerNameToken, normalizeKeywordRule, normalizeOperator, tokenizeBoolean, validateBoolean, validateEmployerRules } from "../start-modal-shared/filterRulesDraft"

/* START: public Start flow contract */
export type RunMode = "collect_plus_process"
export type StepId = "ai_consent" | "deepseek_accounts" | "source" | "profile" | "filters" | "boundaries" | "resumes" | "final"
export type DuplicateProcessingPolicy = "one_representative_per_duplicate_group" | "process_all_duplicate_locations"
export type RouteProcessingPolicy = "process_good_only" | "process_good_and_meh"
export type ResumePolicyMode = "semantic_best_fit" | "single_selected_resume"
export type ResumePolicySnapshot = SharedResumePolicySnapshot<ResumePolicyMode>

export type { CandidateProfileSnapshot, ProfileFieldKey } from "../start-modal-shared/candidateProfileModel"
export type { EmployerFilterMode, EmployerFilterRules, SavedFilterSettingsSnapshot } from "../start-modal-shared/filterSettingsModel"
export type { ResumeBucketName, ResumeCandidate, ResumeScanResult, SemanticFallbackPolicy } from "../start-modal-shared/resumePolicyModel"
export type { SessionPlanDraft, SessionPlanLaunchKind, SourceChoiceMode, SourceColumnMapping, SourceImportDraft, SourceImportRow, SourceImportSummary, SourceInput, SourceInputType, SourceResolutionBranch, SourceValidationState } from "../start-modal-shared/sourceInputModel"

export type StartSessionSnapshot = {
  runMode: RunMode
  sessionPlan: SessionPlanDraft | null
  candidateProfile: CandidateProfileSnapshot
  fitContract: SessionFitContract | null
  savedFilterSettings: SavedFilterSettingsSnapshot
  duplicateProcessingPolicy: DuplicateProcessingPolicy
  routeProcessingPolicy: RouteProcessingPolicy
  schedulePolicy: {
    windowStartLocalTime: string
    windowEndLocalTime: string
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
  duplicateProcessingPolicy: DuplicateProcessingPolicy
  routeProcessingPolicy: RouteProcessingPolicy
  schedulePolicy: Partial<StartSessionSnapshot["schedulePolicy"]>
  resumePolicySnapshot: ResumePolicySnapshot | null
}>

/* START: constants and authored copy */
export const RUN_MODE: RunMode = "collect_plus_process"
export const DEFAULT_DUPLICATE_PROCESSING_POLICY: DuplicateProcessingPolicy = "one_representative_per_duplicate_group"
export const DEFAULT_ROUTE_PROCESSING_POLICY: RouteProcessingPolicy = "process_good_and_meh"
export const DEFAULT_MULTI_RESUME_POLICY_MODE: ResumePolicyMode = "semantic_best_fit"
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

export const ROUTE_POLICY_OPTIONS: Array<{ label: string; value: RouteProcessingPolicy }> = [
  { label: "Письма только для хороших", value: "process_good_only" },
  { label: "Письма для хороших + средних", value: "process_good_and_meh" },
]

export const DUPLICATE_POLICY_OPTIONS: Array<{ label: string; value: DuplicateProcessingPolicy }> = [
  { label: "готовить письмо для одного повтора", value: "one_representative_per_duplicate_group" },
  { label: "готовить письмо для всех повторов", value: "process_all_duplicate_locations" },
]

export const RESUME_POLICY_MODE_OPTIONS: Array<{ label: string; value: ResumePolicyMode }> = [
  { label: "Выбирать резюме по смыслу", value: "semantic_best_fit" },
  { label: "Использовать одно резюме", value: "single_selected_resume" },
]

export const SEMANTIC_FALLBACK_OPTIONS: Array<{ label: string; value: SemanticFallbackPolicy }> = [
  { label: "Выбирать по смыслу, но можно заменить если иначе никак", value: "allow_semantic_substitution" },
  { label: "Строго по смыслу, без замены", value: "strict_semantic_resume_only" },
]

export const steps: Array<{ id: StepId; title: string }> = [
  { id: "ai_consent", title: "Вы согласны работать с ИИ?" },
  { id: "deepseek_accounts", title: "Какие аккаунты DeepSeek использовать?" },
  { id: "profile", title: "Расскажите о себе" },
  { id: "source", title: "Откуда берем вакансии?" },
  { id: "filters", title: "Не все вакансии одинаково полезны" },
  { id: "boundaries", title: "Как готовим письма?" },
  { id: "resumes", title: "Какими резюме готовим письма?" },
  { id: "final", title: "Финальная проверка перед стартом" },
]
/* END: constants and authored copy */

/* START: state model */
export type StartModalState = CommonStartModalState<ResumePolicySnapshot> & {
  duplicateProcessingPolicy: DuplicateProcessingPolicy
  routeProcessingPolicy: RouteProcessingPolicy
}

export type StartModalAction = CommonStartModalAction<ResumePolicySnapshot>
  | { type: "set_route_policy"; value: RouteProcessingPolicy }
  | { type: "set_duplicate_policy"; value: DuplicateProcessingPolicy }

export { emptyEmployerRules }

export function createInitialState(initialDraft: StartModalInitialDraft = {}): StartModalState {
  return {
    ...createCommonStartModalState({
      candidateProfile: initialDraft.candidateProfile,
      resumePolicy: initialDraft.resumePolicySnapshot ?? null,
      savedFilterSettings: initialDraft.savedFilterSettings,
      scheduleEnd: initialDraft.schedulePolicy?.windowEndLocalTime ?? DEFAULT_SCHEDULE_END,
      scheduleStart: initialDraft.schedulePolicy?.windowStartLocalTime ?? DEFAULT_SCHEDULE_START,
      sessionPlan: initialDraft.sessionPlan,
    }),
    duplicateProcessingPolicy: initialDraft.duplicateProcessingPolicy ?? DEFAULT_DUPLICATE_PROCESSING_POLICY,
    routeProcessingPolicy: initialDraft.routeProcessingPolicy ?? DEFAULT_ROUTE_PROCESSING_POLICY,
  }
}

export function startModalReducer(state: StartModalState, action: StartModalAction): StartModalState {
  switch (action.type) {
    case "set_route_policy": return { ...state, routeProcessingPolicy: action.value }
    case "set_duplicate_policy": return { ...state, duplicateProcessingPolicy: action.value }
    default:
      return reduceCommonStartModalAction(state, action, {
        canonicalizeResumePolicy,
        createDefaultResumePolicy,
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
  return selectAiStartResumePolicyValid(state, false)
}

export function selectCanGoNext(state: StartModalState) {
  return selectAiStartCanGoNext(state, steps, selectResumePolicyValid(state))
}

export function selectNextLabel(state: StartModalState) {
  return selectAiStartNextLabel(state, steps, "Начать подбор")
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
    duplicateProcessingPolicy: state.duplicateProcessingPolicy,
    routeProcessingPolicy: state.routeProcessingPolicy,
    schedulePolicy: {
      windowStartLocalTime: state.scheduleWindowStartLocalTime,
      windowEndLocalTime: state.scheduleWindowEndLocalTime,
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
  return createSharedDefaultResumePolicy(resumes, DEFAULT_MULTI_RESUME_POLICY_MODE) as ResumePolicySnapshot | null
}

export function canonicalizeResumePolicy(policy: ResumePolicySnapshot | null, resumes?: ResumeCandidate[]): ResumePolicySnapshot | null {
  return canonicalizeSharedResumePolicy(policy, resumes, false) as ResumePolicySnapshot | null
}

export function setResumePolicyMode(policy: ResumePolicySnapshot, resumes: ResumeCandidate[], resumeUsageMode: ResumePolicyMode): ResumePolicySnapshot {
  return setSharedResumePolicyMode(policy, resumes, resumeUsageMode, false) as ResumePolicySnapshot
}

export function moveResume(policy: ResumePolicySnapshot, resumes: ResumeCandidate[], resumeId: string, target: ResumeBucketName): ResumePolicySnapshot {
  return moveSharedResume(policy, resumes, resumeId, target, false) as ResumePolicySnapshot
}
/* END: resume policy model */

/* START: final summary */
export function finalSummaryParagraphs(snapshot: StartSessionSnapshot, resumes: ResumeCandidate[] | null, deepSeekAccountLabels: Readonly<Record<string, string>> = {}) {
  return buildAiStartFinalSummary({
    candidateProfile: snapshot.candidateProfile,
    deepSeekAccountLabels,
    deepSeekSpaceIds: snapshot.deepSeekSpaceIds,
    finalNote: "NN оценит вакансии и подготовит письма. Отклики не отправляются — вы отправите их сами.",
    policyParagraphs: [
      { label: "Дубликаты", text: duplicateProcessingPolicySummary(snapshot.duplicateProcessingPolicy) },
      { label: "Письма", text: routeProcessingPolicySummary(snapshot.routeProcessingPolicy) },
      { label: "Расписание", text: `работаем каждый день с ${snapshot.schedulePolicy.windowStartLocalTime} до ${snapshot.schedulePolicy.windowEndLocalTime}.` },
      { label: "Скорость", text: snapshot.turboModeEnabled ? "турбо-режим: по одной вакансии на каждый свободный аккаунт DeepSeek." : "обычный последовательный режим." },
    ],
    resumePolicySnapshot: snapshot.resumePolicySnapshot,
    resumePurpose: "cover_letter",
    resumes,
    savedFilterSettings: snapshot.savedFilterSettings,
    sessionPlan: snapshot.sessionPlan,
  })
}

function routeProcessingPolicySummary(routePolicy: RouteProcessingPolicy) {
  return routePolicy === "process_good_only" ? "готовим письма только для хороших вакансий." : "готовим письма для хороших и средних вакансий."
}

function duplicateProcessingPolicySummary(duplicateProcessingPolicy: DuplicateProcessingPolicy) {
  return duplicateProcessingPolicy === "process_all_duplicate_locations"
    ? "если одна вакансия встретится в нескольких местах, готовим один общий AI-вывод и письмо для всей группы."
    : "если одна вакансия встретится в нескольких местах, берем одного представителя и не плодим повторные письма."
}

/* END: final summary */
