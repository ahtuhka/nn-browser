import type { RunMode } from "./cockpitRuntimeViewProjection"
export { RUNTIME_COMMAND_IDS, type RuntimeCommandId } from "../ports/runtimeCommandEnvelope"

export const RUN_MODE_LABELS: Record<RunMode, string> = {
  collect: "Только сбор",
  collect_plus_process: "Сбор + Анализ",
  collect_plus_process_plus_respond: "Сбор + Анализ + Отклик",
}

export const LOCKED_CONTROL_CHANGE_REJECTED_COPY = "Настройки нельзя менять во время активной сессии. Перезапустите сессию, чтобы изменить параметры"

export const SETTINGS_TAB_LABELS = {
  profile: "Профиль",
  filters: "Фильтры",
  work_mode: "Режим работы",
  results: "Результаты",
  general_settings: "Настройки",
} as const

export const LOGIN_LABELS = {
  title: "С возвращением",
  subtitle: "Войдите в аккаунт NN, чтобы вернуться к работе",
  emailLabel: "Почта",
  emailPlaceholder: "ivan@mail.ru",
  passwordLabel: "Пароль",
  showPassword: "Показать пароль",
  hidePassword: "Скрыть пароль",
  submit: "Войти",
  emailEmpty: "Введите почту",
  emailMalformed: "Это не похоже на адрес почты. Нужен вид ivan@mail.ru",
  passwordEmpty: "Введите пароль",
  artAlt: "Помощник NN машет рукой",
  note: "Аккаунт открывает панель NN. Сессии, письма и журнал остаются на этом компьютере.",
} as const

export const COUNTER_COLUMN_LABELS = {
  collection: "Сбор",
  analytics: "Аналитика",
  responses: "Отклики",
} as const

export const COMPLETED_COMPANION_LABELS = {
  sessionHealth: "Как прошла сессия",
  marketAnalysis: "Анализ рынка",
} as const

export const RESULTS_VIEW_LABELS = {
  allVacancies: "Все вакансии",
  attention: "Нужно внимание",
  dataAndStorage: "Данные и хранение",
} as const

export const RESULT_ROW_ACTION_IDS = [
  "open_vacancy_url",
  "copy_cover_letter",
  "hide_result_row_in_current_view",
  "add_unwanted_employer_rule",
  "add_unwanted_keyword_rule",
] as const

export const EXPORT_ACTION_IDS = [
  "export_results_table",
  "export_manual_response_table",
  "copy_journal",
  "download_journal_txt",
  "copy_final_report",
  "download_final_report_txt",
  "download_market_report_txt",
] as const

export type ResultRowActionId = (typeof RESULT_ROW_ACTION_IDS)[number]
export type ExportActionId = (typeof EXPORT_ACTION_IDS)[number]

export const FINAL_REPORT_SECTION_LABELS = {
  sessionHealth: "Итоги",
  responseOutcomes: "Отклики",
  marketAnalysis: "Анализ рынка",
  profileVsMarket: "Профиль vs рынок",
  recommendations: "Рекомендации",
} as const

export const SOURCE_LAUNCH_KIND_VALUES = [
  "planned_sources",
  "current_context",
  "uploaded_vacancy_table",
  "uploaded_search_table",
] as const

export const SOURCE_INPUT_TYPE_VALUES = [
  "hh_search_url",
  "hh_vacancy_url",
  "current_hh_search",
  "current_hh_vacancy",
] as const

export const DUPLICATE_RESPONSE_POLICY_VALUES = [
  "one_representative_per_duplicate_group",
  "respond_to_all_duplicate_locations",
] as const

export const ROUTE_RESPONSE_POLICY_VALUES = [
  "respond_good_only",
  "respond_good_and_meh",
] as const

export const NATIVE_TEST_AUTOMATION_POLICY_VALUES = [
  "disabled",
  "answer_supported_tests",
] as const

export const RESUME_POLICY_SNAPSHOT_USAGE_VALUES = [
  "semantic_best_fit",
  "single_selected_resume",
  "ab_test_rotation",
] as const

export const SEMANTIC_FALLBACK_POLICY_VALUES = [
  "allow_semantic_substitution",
  "strict_semantic_resume_only",
] as const

export const THEME_MODE_VALUES = ["system", "light", "dark"] as const
