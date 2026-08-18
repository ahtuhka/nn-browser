import type { EmployerFilterRules, SavedFilterSettingsSnapshot } from "../start-modal-shared/filterSettingsModel"
import type { SessionPlanDraft, SourceChoiceMode, SourceImportDraft } from "../start-modal-shared/sourceInputModel"
export { KEYWORD_MIN_MEANINGFUL_LENGTH, MAX_SOURCE_FILE_SIZE_BYTES, SOURCE_FILE_ACCEPT, SUPPORTED_SOURCE_FILE_EXTENSIONS } from "../start-modal-shared/startModalConstants"
import { createUploadedSourceSessionPlan, emptySourceImportDraft } from "../start-modal-shared/sourceImportDraft"
export { applySourceColumnMapping, createCurrentContextSessionPlan, createFailedSourceImportDraft, createUploadedSourceSessionPlan, emptySourceImportDraft, emptySummary, parseSourceFile } from "../start-modal-shared/sourceImportDraft"
import { buildKeywordRule, normalizeKeywordRule, validateEmployerRules } from "../start-modal-shared/filterRulesDraft"
export { booleanPreviewTokens, buildKeywordRule, employerIdFrom, normalizeEmployerNameToken, normalizeKeywordRule, normalizeOperator, tokenizeBoolean, validateBoolean, validateEmployerRules } from "../start-modal-shared/filterRulesDraft"

/* START: public Start flow contract */
export type RunMode = "collect"
export type StepId = "source" | "filters" | "final"
export type DuplicateResponsePolicy = "one_representative_per_duplicate_group" | "respond_to_all_duplicate_locations"

export type { EmployerFilterMode, EmployerFilterRules, SavedFilterSettingsSnapshot } from "../start-modal-shared/filterSettingsModel"
export type { SessionPlanDraft, SessionPlanLaunchKind, SourceChoiceMode, SourceColumnMapping, SourceImportDraft, SourceImportRow, SourceImportSummary, SourceInput, SourceInputType, SourceResolutionBranch, SourceValidationState } from "../start-modal-shared/sourceInputModel"

export type StartSessionSnapshot = {
  runMode: RunMode
  sessionPlan: SessionPlanDraft | null
  savedFilterSettings: SavedFilterSettingsSnapshot
  duplicateResponsePolicy: DuplicateResponsePolicy
  finalSelectedSettingsPreviewAccepted: boolean
}
/* END: public Start flow contract */

export type StartModalInitialDraft = Partial<{
  sessionPlan: SessionPlanDraft | null
  savedFilterSettings: Partial<SavedFilterSettingsSnapshot>
  duplicateResponsePolicy: DuplicateResponsePolicy
}>

/* START: constants and authored copy */
export const RUN_MODE: RunMode = "collect"
export const DEFAULT_DUPLICATE_RESPONSE_POLICY: DuplicateResponsePolicy = "one_representative_per_duplicate_group"
export const SOURCE_IMPORT_MESSAGES = {
  currentContextAdapterMissing: "Подключите проверку открытой страницы из основного интеграционного слоя.",
  unsupportedFile: "Поддерживаются только CSV, TXT и XLSX.",
  tooLarge: "Файл слишком большой. Максимальный размер для стартовой модалки - 5 МБ.",
  readFailed: "Не удалось прочитать файл.",
  xlsxReadFailed: "Не удалось прочитать XLSX. Сохраните таблицу как CSV/TXT или проверьте первый лист файла.",
} as const

export const DUPLICATE_POLICY_OPTIONS: Array<{ label: string; value: DuplicateResponsePolicy }> = [
  { label: "оставлять один повтор", value: "one_representative_per_duplicate_group" },
  { label: "оставлять все повторы", value: "respond_to_all_duplicate_locations" },
]

export const steps: Array<{ id: StepId; title: string }> = [
  { id: "source", title: "Откуда берем вакансии?" },
  { id: "filters", title: "Что не берем в сбор?" },
  { id: "final", title: "Финальная проверка перед стартом" },
]

/* END: constants and authored copy */

/* START: state model */
export type StartModalState = {
  stepIndex: number
  sessionPlan: SessionPlanDraft | null
  currentContextStatus: "idle" | "inspecting" | "ready" | "failed"
  currentContextError: string | null
  sourceChoiceMode: SourceChoiceMode
  sourceImportDraft: SourceImportDraft
  sourceImportDetailsOpen: boolean
  employerRules: EmployerFilterRules
  employerValidationErrors: string[]
  employerValidationVisible: boolean
  keywordDraft: string
  keywordDraftError: string
  unwantedKeywordRules: string[]
  duplicateResponsePolicy: DuplicateResponsePolicy
  finalAccepted: boolean
}

export type StartModalAction =
  | { type: "go"; delta: -1 | 1 }
  | { type: "current_context_scan_start" }
  | { type: "current_context_scan_success"; plan: SessionPlanDraft }
  | { type: "current_context_scan_failed"; error: string }
  | { type: "choose_uploaded_table" }
  | { type: "set_source_draft"; draft: SourceImportDraft }
  | { type: "clear_uploaded_source" }
  | { type: "toggle_source_details" }
  | { type: "set_employer_rules"; rules: EmployerFilterRules; errors?: string[] }
  | { type: "validate_employer_rules" }
  | { type: "set_keyword_draft"; value: string }
  | { type: "add_keyword_rule" }
  | { type: "remove_keyword_rule"; rule: string }
  | { type: "set_duplicate_policy"; value: DuplicateResponsePolicy }
  | { type: "accept_final" }
  | { type: "reset_final" }

export const emptyEmployerRules: EmployerFilterRules = {
  mode: "all",
  employerIdRules: [],
  employerNameTokenRules: [],
  booleanQuery: "",
}

export function createInitialState(initialDraft: StartModalInitialDraft = {}): StartModalState {
  const filterDraft = initialDraft.savedFilterSettings ?? {}
  const initialSessionPlan = initialPlanReadyForUi(initialDraft.sessionPlan) ? initialDraft.sessionPlan ?? null : null
  return {
    stepIndex: 0,
    sessionPlan: initialSessionPlan,
    currentContextStatus: initialSessionPlan?.launchKind === "current_context" ? "ready" : "idle",
    currentContextError: null,
    sourceChoiceMode: initialSessionPlan ? (initialSessionPlan.launchKind === "current_context" ? "current_context" : "uploaded_table") : null,
    sourceImportDraft: emptySourceImportDraft,
    sourceImportDetailsOpen: false,
    employerRules: filterDraft.unwantedEmployerRules ?? emptyEmployerRules,
    employerValidationErrors: [],
    employerValidationVisible: false,
    keywordDraft: "",
    keywordDraftError: "",
    unwantedKeywordRules: filterDraft.unwantedKeywordRules ?? [],
    duplicateResponsePolicy: initialDraft.duplicateResponsePolicy ?? DEFAULT_DUPLICATE_RESPONSE_POLICY,
    finalAccepted: false,
  }
}

function initialPlanReadyForUi(plan: SessionPlanDraft | null | undefined): boolean {
  if (!plan) return false
  if (plan.launchKind !== "current_context") return true
  return Boolean(plan.sourceResolutionBranch && plan.sources.some((source) => source.enabled && source.validationState === "valid"))
}

export function startModalReducer(state: StartModalState, action: StartModalAction): StartModalState {
  switch (action.type) {
    case "go":
      return { ...state, finalAccepted: action.delta < 0 ? false : state.finalAccepted, stepIndex: clamp(state.stepIndex + action.delta, 0, steps.length - 1) }
    case "current_context_scan_start":
      return { ...state, sourceChoiceMode: "current_context", currentContextStatus: "inspecting", currentContextError: null, sourceImportDraft: emptySourceImportDraft, sourceImportDetailsOpen: false, sessionPlan: null }
    case "current_context_scan_success":
      return { ...state, sourceChoiceMode: "current_context", currentContextStatus: "ready", currentContextError: null, sourceImportDraft: emptySourceImportDraft, sourceImportDetailsOpen: false, sessionPlan: action.plan }
    case "current_context_scan_failed":
      return { ...state, sourceChoiceMode: "current_context", currentContextStatus: "failed", currentContextError: action.error, sessionPlan: null }
    case "choose_uploaded_table":
      return { ...state, sourceChoiceMode: "uploaded_table", currentContextStatus: "idle", currentContextError: null, sessionPlan: state.sessionPlan?.launchKind === "current_context" ? null : state.sessionPlan }
    case "set_source_draft":
      return { ...state, sourceChoiceMode: "uploaded_table", currentContextStatus: "idle", currentContextError: null, sourceImportDraft: action.draft, sessionPlan: createUploadedSourceSessionPlan(action.draft) }
    case "clear_uploaded_source":
      return { ...state, sourceChoiceMode: null, sourceImportDraft: emptySourceImportDraft, sourceImportDetailsOpen: false, sessionPlan: null }
    case "toggle_source_details":
      return { ...state, sourceImportDetailsOpen: !state.sourceImportDetailsOpen }
    case "set_employer_rules":
      return { ...state, employerRules: action.rules, employerValidationErrors: action.errors ?? (state.employerValidationVisible ? validateEmployerRules(action.rules) : []) }
    case "validate_employer_rules":
      return { ...state, employerValidationVisible: true, employerValidationErrors: validateEmployerRules(state.employerRules) }
    case "set_keyword_draft":
      return { ...state, keywordDraft: action.value, keywordDraftError: "" }
    case "add_keyword_rule": {
      const result = buildKeywordRule(state.keywordDraft)
      if (result.error) return { ...state, keywordDraftError: result.error }
      if (!result.rule) return state
      const normalized = normalizeKeywordRule(result.rule)
      const exists = state.unwantedKeywordRules.some((rule) => normalizeKeywordRule(rule) === normalized)
      return { ...state, keywordDraft: "", keywordDraftError: "", unwantedKeywordRules: exists ? state.unwantedKeywordRules : [...state.unwantedKeywordRules, result.rule] }
    }
    case "remove_keyword_rule": {
      const normalized = normalizeKeywordRule(action.rule)
      return { ...state, unwantedKeywordRules: state.unwantedKeywordRules.filter((rule) => normalizeKeywordRule(rule) !== normalized) }
    }
    case "set_duplicate_policy":
      return { ...state, duplicateResponsePolicy: action.value }
    case "accept_final":
      return { ...state, finalAccepted: true }
    case "reset_final":
      return { ...state, finalAccepted: false }
    default:
      return state
  }
}
/* END: state model */

/* START: selectors */
export function selectCanGoNext(state: StartModalState) {
  const stepId = steps[state.stepIndex]?.id
  if (stepId === "final") return !state.finalAccepted
  return Boolean(stepId && (stepId !== "source" || state.sessionPlan))
}

export function selectNextLabel(state: StartModalState) {
  const stepId = steps[state.stepIndex]?.id
  if (stepId === "final") return state.finalAccepted ? "Запуск подтвержден" : "Собрать вакансии"
  return stepId === "filters" ? "Финальная проверка" : "Далее"
}

export function selectStartSessionSnapshot(state: StartModalState): StartSessionSnapshot {
  return {
    runMode: RUN_MODE,
    sessionPlan: state.sessionPlan,
    savedFilterSettings: { unwantedEmployerRules: state.employerRules, unwantedKeywordRules: state.unwantedKeywordRules },
    duplicateResponsePolicy: state.duplicateResponsePolicy,
    finalSelectedSettingsPreviewAccepted: state.finalAccepted,
  }
}
/* END: selectors */

/* START: final summary */
export function finalSummaryParagraphs(snapshot: StartSessionSnapshot) {
  const employerRules = snapshot.savedFilterSettings.unwantedEmployerRules

  return [
    { label: "Источник", text: sourceSentence(snapshot.sessionPlan) },
    { label: "Компании", text: employerFilterSummary(employerRules) },
    { label: "Слова", text: keywordFilterSummary(snapshot.savedFilterSettings.unwantedKeywordRules) },
    { label: "Повторы", text: duplicateResponsePolicySummary(snapshot.duplicateResponsePolicy) },
    { text: "NN только соберет вакансии в таблицу: без ИИ и без откликов.", final: true },
  ]
}

function sourceSentence(plan: SessionPlanDraft | null) {
  if (!plan) return "источник вакансий еще не выбран."
  if (plan.launchKind === "current_context") {
    if (plan.sourceResolutionBranch === "fallback_open_search_tabs") return "берем вакансии из найденной вкладки поиска."
    if (plan.sourceResolutionBranch === "fallback_open_vacancy_tabs") return "берем одну вакансию из найденной вкладки с вакансией."
    return "берем вакансии из открытой страницы с вакансиями."
  }

  const fileName = plan.uploadedFileName ?? "загруженный файл"
  const { search, vacancy, validEnabled } = plan.validationSummary
  const sourceNoun = pluralRu(validEnabled, "источник", "источника", "источников")

  if (plan.launchKind === "uploaded_vacancy_table") return `берем вакансии из файла ${fileName}: ${validEnabled} ${sourceNoun}, все это прямые ссылки на вакансии.`
  if (plan.launchKind === "uploaded_search_table") return `берем вакансии из файла ${fileName}: ${search} ${pluralRu(search, "страница поиска", "страницы поиска", "страниц поиска")}.`
  return `берем вакансии из файла ${fileName}: ${vacancy} ${pluralRu(vacancy, "прямая вакансия", "прямые вакансии", "прямых вакансий")} и ${search} ${pluralRu(search, "страница поиска", "страницы поиска", "страниц поиска")}.`
}

function employerFilterSummary(rules: EmployerFilterRules) {
  if (rules.mode === "all") return "не фильтруем работодателей, рассматриваем все компании."
  if (rules.mode === "advanced") return rules.booleanQuery ? `фильтруем по точному условию: ${rules.booleanQuery}.` : "не фильтруем, потому что сложное правило пустое."

  const parts = [
    rules.employerNameTokenRules.length ? `по названию: ${compactList(rules.employerNameTokenRules)}` : "",
    rules.employerIdRules.length ? `по ID работодателя: ${compactList(rules.employerIdRules.map((id) => `id:${id}`))}` : "",
  ].filter(Boolean)

  return parts.length ? `фильтруем по списку запретов: ${parts.join("; ")}.` : "не фильтруем, потому что список исключений пуст."
}

function keywordFilterSummary(rules: string[]) {
  return rules.length ? `скрываем вакансии, если в превью или полном тексте встретится: ${compactList(rules)}.` : "не фильтруем слова в тексте вакансии."
}

function duplicateResponsePolicySummary(duplicateResponsePolicy: DuplicateResponsePolicy) {
  return duplicateResponsePolicy === "respond_to_all_duplicate_locations"
    ? "оставляем все похожие вакансии из группы повторов."
    : "оставляем одного представителя группы повторов, остальные отмечаем как пропущенные по политике дублей."
}

function compactList(items: string[], empty = "ничего не выбрано") {
  if (!items.length) return empty
  if (items.length <= 3) return items.join(", ")
  return `${items.slice(0, 3).join(", ")} и еще ${items.length - 3}`
}

export function appendUnique(items: string[], value: string) {
  const normalized = value.trim()
  return normalized && !items.some((item) => item.toLowerCase() === normalized.toLowerCase()) ? [...items, normalized] : items
}

export function removeNormalized(items: string[], value: string) {
  const normalized = value.trim().toLowerCase()
  return items.filter((item) => item.trim().toLowerCase() !== normalized)
}

function pluralRu(count: number, one: string, few: string, many: string) {
  const absolute = Math.abs(count)
  const lastTwo = absolute % 100
  const last = absolute % 10
  if (lastTwo >= 11 && lastTwo <= 14) return many
  if (last === 1) return one
  if (last >= 2 && last <= 4) return few
  return many
}

function clamp(value: number, min: number, max: number) {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min
}
/* END: shared helpers */
