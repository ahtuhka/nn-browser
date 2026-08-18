export type Tone = "info" | "success" | "warning" | "danger" | "quiet"
export type Scope = "session" | "source" | "vacancy" | "export"
/* «Результаты» — список найденных и обработанных вакансий. Живёт здесь, рядом
   с журналом сессии, а не отдельной кнопкой в командной строке панели. */
export type Tab = "brief" | "events" | "results"
export type RunMode = "collect" | "collect_plus_process" | "collect_plus_process_plus_respond"

export type RuntimeEvent = {
  at: string
  company?: string
  detail?: string
  duration?: string
  id: string
  kind: string
  outcome?: string
  params?: Record<string, unknown>
  reason?: string
  reasonCode?: string
  route?: "GOOD" | "MEH" | "BAD" | "NOT_EVALUATED"
  scope: Scope
  stage?: "S0" | "S1" | "S2" | "S3"
  terminalKind?: string
  title: string
  tone: Tone
  url?: string
  vacancyId?: string
  vacancyTitle?: string
}

export type OutcomeId =
  | "collect_saved"
  | "collect_skipped"
  | "collect_failed"
  | "analysis_good"
  | "analysis_meh"
  | "analysis_bad"
  | "analysis_skipped"
  | "analysis_failed"
  | "letter_ready"
  | "full_success"
  | "partial_success"
  | "checked_rejected"
  | "skipped_without_analysis"
  | "already_applied"
  | "attention_required"
  | "impossible_to_send"
  | "response_failure"
  | "unclear_status"

export type JournalEntry = {
  at: string
  detail: string
  events: RuntimeEvent[]
  id: string
  meta: string[]
  outcome?: OutcomeId
  status: string
  story: string[]
  subtitle: string
  title: string
  tone: Tone
  type: "session" | "source" | "vacancy" | "export"
  url?: string
}

export const DEFAULT_EVENTS_URL = "/fixtures/journal-surface/runtime-events.fixture.json"

const routeText = { BAD: "плохая", GOOD: "хорошая", MEH: "средняя", NOT_EVALUATED: "не оценивалась" } as const
const routeHuman = { BAD: "слабое совпадение", GOOD: "хорошее совпадение", MEH: "спорное совпадение", NOT_EVALUATED: "без оценки" } as const
const scopeText: Record<Scope, string> = { export: "Экспорт", session: "Сессия", source: "Поиск", vacancy: "Вакансия" }
const stageText = { S0: "очистка текста", S1: "оценка вакансии", S2: "план отклика", S3: "сопроводительное письмо" } as const

const modeCopy: Record<RunMode, { detail: string; subtitle: string }> = {
  collect: {
    detail: "Сессия запущена: собираем вакансии по настройкам. Анализ и отклики не запускаем.",
    subtitle: "Сбор",
  },
  collect_plus_process: {
    detail: "Сессия запущена: собираем вакансии, оцениваем их и готовим письма. Отклики не отправляем.",
    subtitle: "Сбор и анализ",
  },
  collect_plus_process_plus_respond: {
    detail: "Сессия запущена: собираем вакансии, оцениваем их, пишем письма и откликаемся там, где это безопасно.",
    subtitle: "Сбор, анализ и отклики",
  },
}

const outcomeMeta: Record<OutcomeId, { label: string; title: string; tone: Tone }> = {
  already_applied: { label: "Уже откликались", title: "Повтор не отправляли", tone: "quiet" },
  analysis_bad: { label: "Плохая", title: "Вакансия оценена", tone: "quiet" },
  analysis_failed: { label: "Сбой анализа", title: "Анализ сорвался", tone: "danger" },
  analysis_good: { label: "Хорошая", title: "Вакансия оценена", tone: "success" },
  analysis_meh: { label: "Средняя", title: "Вакансия оценена", tone: "warning" },
  analysis_skipped: { label: "Без анализа", title: "До анализа не дошли", tone: "quiet" },
  attention_required: { label: "Нужно внимание", title: "Нужен человек", tone: "warning" },
  checked_rejected: { label: "Отклик не нужен", title: "Вакансию отбраковали", tone: "quiet" },
  collect_failed: { label: "Сбой сбора", title: "Сбор сорвался", tone: "danger" },
  collect_saved: { label: "Собрано", title: "Вакансия собрана", tone: "success" },
  collect_skipped: { label: "Не попало в сбор", title: "Вакансию не добавили", tone: "quiet" },
  full_success: { label: "Отклик отправлен", title: "Отклик отправлен", tone: "success" },
  impossible_to_send: { label: "Отклик невозможен", title: "Не можем откликнуться", tone: "warning" },
  letter_ready: { label: "Письмо готово", title: "Письмо написано", tone: "success" },
  partial_success: { label: "Отклик с нюансом", title: "Отклик отправлен с нюансом", tone: "warning" },
  response_failure: { label: "Сбой отклика", title: "Отклик сорвался", tone: "danger" },
  skipped_without_analysis: { label: "Пропущена", title: "Вакансию пропустили", tone: "quiet" },
  unclear_status: { label: "Нужно проверить", title: "Статус отклика неясен", tone: "danger" },
}

const rawKindToCanonical: Record<string, string> = {
  AI_STAGE0_ACCEPTED: "stage0_sanitized",
  AI_STAGE1_ACCEPTED: "route_saved",
  AI_STAGE2_ACCEPTED: "response_plan_saved",
  AI_STAGE3_ACCEPTED: "letter_saved",
  COMPANION_FINAL_SESSION_REPORT_ACCEPTED: "final_report_ready",
  HH_CURRENT_BROWSER_CONTEXT_RESOLVED: "source_validated",
  HH_NEXT_VACANCY_SELECTED: "next_vacancy_selected",
  HH_QUEUE_COLLECTED: "source_collection_completed",
  HH_SOURCE_COLLECTION_ADVANCED: "source_page_collected",
  HH_SOURCE_COLLECTION_COMPLETED: "source_collection_completed",
  HH_SOURCE_COLLECTION_STARTED: "source_collection_started",
  HH_VACANCY_SCRAPED: "vacancy_scraped",
  HH_VACANCY_TERMINAL_RECORDED: "vacancy_completed",
  LOCAL_PRODUCT_DATA_DELETED: "local_product_data_deleted",
  MARKET_INTELLIGENCE_REPORT_ACCEPTED: "market_report_ready",
  NATIVE_TEST_ANSWER_ACCEPTED: "native_test_answered",
  NATIVE_TEST_ANSWER_REJECTED: "native_test_retry",
  NATIVE_TEST_FILL_COMPLETED: "native_test_filled",
  NATIVE_TEST_READ: "native_test_read",
  PLANNED_HH_RESPONSE_ACTION_CREATED: "response_action_planned",
  POST_SESSION_ANALYSIS_STARTED: "post_session_analysis_started",
  QUEUE_FREEZE_COMPLETED: "queue_freeze_completed",
  QUEUE_FREEZE_STARTED: "queue_freeze_started",
  RUNTIME_BLOCKED: "runtime_blocked",
  RUNTIME_COMMAND_ACKNOWLEDGED: "runtime_command_acknowledged",
  ResponseLedgerCommitted: "response_ledger_committed",
  ResponseSafetyChecked: "response_preflight_checked",
  SESSION_DONE: "session_completed",
  SESSION_STARTED: "session_start_requested",
  SessionParked: "session_parked",
  SessionPaused: "session_paused",
  SessionRestarted: "session_restarted",
  SessionResumed: "session_resumed",
  VACANCY_OBSERVATION_READY: "vacancy_scraped",
  VACANCY_UNIT_STARTED: "vacancy_open_started",
  WORKSPACE_RECONNECTED: "workspace_reconnected",
}

const eventText: Record<string, string> = {
  final_report_failed: "Финальный отчет не создан.",
  final_report_ready: "Финальный отчет готов.",
  letter_saved: "Сопроводительное письмо готово.",
  local_product_data_deleted: "Локальные данные продукта удалены.",
  market_report_failed: "Анализ рынка не создан.",
  market_report_ready: "Анализ рынка готов.",
  native_test_answered: "Ответы на тест подготовлены.",
  native_test_filled: "Тест работодателя заполнен.",
  native_test_retry: "Ответ на тест не принят, нужна новая попытка.",
  next_vacancy_selected: "Следующая вакансия выбрана.",
  post_session_analysis_started: "Готовим итоговые отчеты.",
  queue_freeze_completed: "Очередь вакансий заморожена.",
  queue_freeze_started: "Замораживаем очередь вакансий.",
  response_action_planned: "Отклик подготовлен.",
  response_ledger_committed: "Итог отклика записан.",
  response_plan_saved: "План отклика готов.",
  response_preflight_checked: "Проверили, можно ли безопасно откликаться.",
  route_saved: "Оценка вакансии готова.",
  runtime_blocked: "Работа остановилась: {reason}.",
  runtime_command_acknowledged: "Команда принята.",
  session_completed: "Сессия завершена.",
  session_parked: "Работа поставлена на паузу: {reason}.",
  session_paused: "Работа приостановлена пользователем.",
  session_restarted: "Сессия сброшена пользователем.",
  session_resumed: "Работа продолжена.",
  session_start_requested: "Сессия запущена.",
  source_collection_completed: "Источник собран.",
  source_collection_started: "Начали сбор вакансий.",
  source_page_collected: "Страница поиска прочитана.",
  source_validated: "Источник найден.",
  stage0_sanitized: "Текст вакансии очищен перед анализом.",
  vacancy_completed: "Вакансия завершена.",
  vacancy_open_started: "Вакансия взята в работу.",
  vacancy_scraped: "Вакансия прочитана.",
  workspace_reconnected: "Рабочая папка подключена.",
}

const eventLabel: Record<string, string> = {
  final_report_failed: "Финальный отчет не создан",
  final_report_ready: "Финальный отчет",
  letter_saved: "Письмо готово",
  market_report_failed: "Анализ рынка не создан",
  market_report_ready: "Анализ рынка",
  native_test_answered: "Тест",
  native_test_filled: "Тест",
  native_test_read: "Проверка теста",
  response_ledger_committed: "Отклик",
  response_preflight_checked: "Проверка отклика",
  route_saved: "Вакансия оценена",
  runtime_blocked: "Проблема",
  session_parked: "Пауза",
  session_start_requested: "Сессия запущена",
  source_collection_completed: "Источник собран",
  stage0_sanitized: "Текст очищен",
  vacancy_completed: "Вакансия завершена",
  vacancy_open_started: "Вакансия открыта",
  vacancy_scraped: "Вакансия прочитана",
}

const reasonText: Record<string, string> = {
  access_restricted_unavailable: "Сайт ограничил доступ к вакансии",
  already_applied: "по этой вакансии уже был отклик",
  already_applied_preclick: "по этой вакансии уже был отклик",
  archived: "вакансия в архиве",
  cap_response_submit_not_enabled: "автоматическая отправка отклика выключена настройками безопасности",
  capability_not_enabled: "нужная возможность расширения выключена",
  deleted: "вакансия удалена",
  deleted_404: "вакансия удалена",
  discard_or_rejected: "вакансия уже отклонена или скрыта",
  execute_response_flow_port_missing: "нет доступного канала для выполнения отклика",
  final_cover_letter_missing: "нет готового сопроводительного письма",
  intended_resume_unavailable_strict: "нужное резюме недоступно",
  letter_insertion_not_verified: "не удалось подтвердить вставку письма",
  local_error_after_submit: "после попытки отправки возникла неясность",
  local_error_before_submit: "ошибка произошла до финальной отправки",
  locally_filtered: "вакансия не прошла локальные фильтры",
  native_test_answer_unapplied: "ответы на тест не удалось применить",
  native_test_disabled: "автопрохождение тестов выключено",
  native_test_needs_human: "тест требует ручного ответа",
  native_test_unanswerable_no_facts: "на тест нельзя безопасно ответить по имеющимся фактам",
  native_test_unsupported: "такой тест пока не поддерживается",
  ordinary_response_path_id_mismatch: "путь отклика ведет не к той вакансии",
  parked_global_blocker: "работа припаркована из-за общей проблемы",
  post_click_applied_state_evidence_window_expired: "подтверждение отправки не успели получить надежно",
  provider_rate_limited_too_frequent: "DeepSeek ограничил частоту сообщений",
  related_response_path_only: "найден только связанный путь отклика, не обычный отклик",
  response_path_missing: "на странице нет обычной кнопки отклика",
  response_safety_denied: "проверка перед отправкой запретила отклик",
  response_surface_unknown: "форма отклика не распознана",
  route_bad: "вакансия плохо подходит под текущую стратегию",
  route_meh_excluded: "вакансия спорная, а настройки разрешают только сильные совпадения",
  sent_clean: "Отклик подтвержден",
  sent_confirmed_without_letter: "отклик ушел, но письмо не удалось подтвердить",
  submit_evidence_unresolved: "не удалось надежно доказать итог отправки",
  submit_response_port_missing: "нет доступного канала отправки",
  submit_uncertain: "не удалось надежно доказать итог отправки",
  terminal_before_ai: "вакансию остановили до анализа",
  unavailable: "вакансия недоступна",
  vacancy_specific_permission_or_login: "Сайт требует вход или отдельное действие для этой вакансии",
}

const primaryFactorText: Record<string, string> = {
  compensation_mismatch: "условия по деньгам не совпали с ожиданиями",
  experience_mismatch: "требуемый опыт плохо совпал с профилем",
  location_mismatch: "локация или формат работы не подошли",
  role_mismatch: "роль плохо совпала с профилем кандидата",
  seniority_mismatch: "уровень роли не совпал с профилем",
  strategy_constraint: "вакансия не проходит текущую стратегию поиска",
  strong_match: "есть сильное совпадение с профилем кандидата",
  terms_mismatch: "условия вакансии выглядят спорно",
}

export function compact<T>(items: Array<T | false | null | undefined | "">) {
  return items.filter(Boolean) as T[]
}

export function pluralRu(count: number, forms: [string, string, string]) {
  const n = Math.abs(count)
  if (n % 100 >= 11 && n % 100 <= 14) return forms[2]
  if (n % 10 === 1) return forms[0]
  if (n % 10 >= 2 && n % 10 <= 4) return forms[1]
  return forms[2]
}

export function count(count: number, forms: [string, string, string]) {
  return `${count} ${pluralRu(count, forms)}`
}

export function formatJournalDateTime(value?: string) {
  if (!value) return ""
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) return value
  return new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(parsed))
}

function canonicalKind(event: RuntimeEvent) {
  if (event.kind === "session_started") return "session_start_requested"
  if (event.kind === "source_collected") return "source_collection_completed"
  if (event.kind === "ai_stage_accepted") return "route_saved"
  if (event.kind === "response_gate_passed") return "response_preflight_checked"
  if (event.kind === "native_test_manual") return "native_test_needs_human"
  if (event.kind === "route_saved") return "route_saved"
  if (event.kind === "export_done") return (event.detail ?? "").toLowerCase().includes("journal") ? "journal_exported" : "results_exported"
  if (stringParam(event, "reportStatus") === "failed") {
    if (event.kind === "MARKET_INTELLIGENCE_REPORT_ACCEPTED") return "market_report_failed"
    if (event.kind === "COMPANION_FINAL_SESSION_REPORT_ACCEPTED") return "final_report_failed"
  }
  return rawKindToCanonical[event.kind] ?? event.kind
}

function param(event: RuntimeEvent | undefined, key: string) {
  if (!event) return undefined
  const value = event.params?.[key]
  if (value !== undefined) return String(value)
  if (key === "reason") return humanReason(event.reasonCode ?? event.reason ?? event.detail)
  if (key === "vacancy_title") return event.vacancyTitle ?? event.title
  if (key === "stage_name") return event.stage ? stageText[event.stage] : "работа"
  return undefined
}

function fill(template: string, event: RuntimeEvent) {
  return template.replace(/\{([a-z0-9_]+)\}/gi, (_match, key) => param(event, key) ?? "").replace(/\s+([,.])/g, "$1").replace(/:\s*\./g, ".").trim()
}

export function message(event: RuntimeEvent) {
  if (canonicalKind(event) === "native_test_read") return nativeTestReadText(event)
  return fill(eventText[canonicalKind(event)] ?? event.detail ?? event.title ?? event.kind, event)
}

export function heading(event: RuntimeEvent) {
  return eventLabel[canonicalKind(event)] ?? scopeText[event.scope]
}

function timestamp(value?: string) {
  if (!value) return undefined
  const parsed = Date.parse(value)
  if (Number.isFinite(parsed)) return parsed
  const parts = value.split(":").map(Number)
  return parts.length === 3 && !parts.some(Number.isNaN) ? (parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000 : undefined
}

function elapsed(from?: string, to?: string) {
  const start = timestamp(from)
  const end = timestamp(to)
  return start !== undefined && end !== undefined && end >= start ? Math.round((end - start) / 1000) : undefined
}

function human(seconds?: number) {
  if (!seconds || seconds < 0) return undefined
  const min = Math.floor(seconds / 60)
  const sec = seconds % 60
  return min ? compact([`${min} мин`, sec && `${sec} сек`]).join(" ") : `${sec} сек`
}

function timeLine(label: string, group: RuntimeEvent[]) {
  return human(elapsed(group[0]?.at, group.at(-1)?.at)) ? `${label}: ${human(elapsed(group[0]?.at, group.at(-1)?.at))}.` : undefined
}

function byVacancy(events: RuntimeEvent[]) {
  const groups = new Map<string, RuntimeEvent[]>()
  for (const event of events) if (event.vacancyId) groups.set(event.vacancyId, [...(groups.get(event.vacancyId) ?? []), event])
  return [...groups.entries()].map(([id, group]) => [id, group.sort((a, b) => a.at.localeCompare(b.at))] as const)
}

function eventsOf(events: RuntimeEvent[], predicate: (event: RuntimeEvent) => boolean) {
  return events.filter(predicate).sort((a, b) => a.at.localeCompare(b.at))
}

function last(group: RuntimeEvent[], predicate: (event: RuntimeEvent) => boolean) {
  return [...group].reverse().find(predicate)
}

function has(group: RuntimeEvent[], canonical: string) {
  return Boolean(last(group, (event) => canonicalKind(event) === canonical))
}

function normalizeRoute(value?: string): RuntimeEvent["route"] {
  if (value === "ROUTE_GOOD" || value === "GOOD") return "GOOD"
  if (value === "ROUTE_MEH" || value === "MEH") return "MEH"
  if (value === "ROUTE_BAD" || value === "BAD") return "BAD"
  if (value === "NOT_EVALUATED") return "NOT_EVALUATED"
  return undefined
}

function route(group: RuntimeEvent[]) {
  return [...group].reverse().map((event) => event.route ?? normalizeRoute(stringParam(event, "route"))).find(Boolean)
}

function stringParam(event: RuntimeEvent | undefined, key: string) {
  const value = event?.params?.[key]
  return typeof value === "string" && value.length ? value : undefined
}

function numberParam(event: RuntimeEvent | undefined, key: string) {
  const value = event?.params?.[key]
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function nativeTestReadText(event: RuntimeEvent) {
  const status = stringParam(event, "nativeTestStatus")
  const support = stringParam(event, "nativeTestSupport")
  const questions = numberParam(event, "nativeTestQuestions") ?? 0
  if (status === "absent" || support === "absent") return "Проверили форму: тест работодателя не найден."
  if (support === "supported" || status === "observed" || status === "answer_accepted" || status === "filled") {
    return questions > 0
      ? `В форме есть тест работодателя: ${count(questions, ["вопрос", "вопроса", "вопросов"])}.`
      : "В форме есть тест работодателя."
  }
  if (support === "unsupported" || status === "manual_required") return "В форме есть тест работодателя, но безопасно пройти его автоматически не получилось."
  return "Проверили форму отклика на наличие теста работодателя."
}

function nativeTestPresent(event: RuntimeEvent | undefined) {
  if (!event) return false
  const status = stringParam(event, "nativeTestStatus")
  const support = stringParam(event, "nativeTestSupport")
  const questions = numberParam(event, "nativeTestQuestions") ?? 0
  if (status === "absent" || support === "absent") return false
  return questions > 0 || support === "supported" || support === "unsupported" || status === "observed" || status === "answer_accepted" || status === "filled" || status === "manual_required"
}

function normalizeRunMode(value?: string): RunMode | undefined {
  const text = value?.toLowerCase()
  if (!text) return undefined
  if (text.includes("collect_plus_process_plus_respond") || text.includes("respond") || text.includes("response") || text.includes("apply") || text.includes("отклик")) return "collect_plus_process_plus_respond"
  if (text.includes("collect_plus_process") || text.includes("process") || text.includes("analysis") || text.includes("analyze") || text.includes("анализ")) return "collect_plus_process"
  if (text.includes("collect") || text.includes("сбор")) return "collect"
  return undefined
}

function inferRunMode(events: RuntimeEvent[]): RunMode {
  const session = events.find((event) => canonicalKind(event) === "session_snapshot_created") ?? events.find((event) => canonicalKind(event) === "session_start_requested")
  const configured = normalizeRunMode(stringParam(session, "runMode") ?? stringParam(session, "mode") ?? session?.detail ?? session?.title)
  if (configured) return configured
  if (events.some((event) => ["response_ledger_committed", "response_preflight_checked", "response_action_planned"].includes(canonicalKind(event)))) return "collect_plus_process_plus_respond"
  if (events.some((event) => event.stage || canonicalKind(event).startsWith("route_saved") || canonicalKind(event) === "letter_saved")) return "collect_plus_process"
  return "collect"
}

function vacancyLabel(id: string, group: RuntimeEvent[]) {
  const rich = group.find((event) => event.vacancyTitle || event.company)
  const title = rich?.vacancyTitle ?? group.find((event) => event.vacancyTitle)?.vacancyTitle ?? `Вакансия ${id}`
  return compact([title, rich?.company]).join(" / ")
}

function vacancyUrl(group: RuntimeEvent[]) {
  return group.find((event) => event.url)?.url
}

function humanReason(reason?: string) {
  if (!reason) return "причина не указана"
  return reasonText[reason] ?? reason.replaceAll("_", " ")
}

function fitReason(group: RuntimeEvent[]) {
  const stage1 = last(group, (event) => canonicalKind(event) === "route_saved")
  const factor = stringParam(stage1, "fitPrimaryFactor")
  const capsule = stringParam(stage1, "fitCapsuleShort")
  if (factor && primaryFactorText[factor]) return primaryFactorText[factor]
  if (capsule) return capsule
  return undefined
}

function responseOutcome(group: RuntimeEvent[]) {
  return last(group, (event) => canonicalKind(event) === "response_ledger_committed")?.outcome
    ?? stringParam(last(group, (event) => canonicalKind(event) === "response_ledger_committed"), "outcome")
}

function terminalKind(group: RuntimeEvent[]) {
  return last(group, (event) => canonicalKind(event) === "vacancy_completed")?.terminalKind
    ?? stringParam(last(group, (event) => canonicalKind(event) === "vacancy_completed"), "terminalKind")
}

function terminalReason(group: RuntimeEvent[]) {
  return last(group, (event) => Boolean(event.reasonCode))?.reasonCode
    ?? stringParam(last(group, () => true), "reasonCode")
}

function vacancyComplete(group: RuntimeEvent[]) {
  return Boolean(terminalKind(group) || responseOutcome(group) || has(group, "manual_response_queued"))
}

function classifyVacancy(group: RuntimeEvent[], mode: RunMode): OutcomeId | undefined {
  const outcome = responseOutcome(group)
  const terminal = terminalKind(group)
  const r = route(group)
  const reason = terminalReason(group)

  if (mode === "collect") {
    if (terminal === "terminal_before_ai" || ["archived", "deleted", "unavailable", "locally_filtered"].includes(reason ?? "")) return "collect_skipped"
    return vacancyComplete(group) || has(group, "vacancy_scraped") ? "collect_saved" : undefined
  }

  if (outcome === "sent_confirmed" || terminal === "sent_confirmed") return "full_success"
  if (outcome === "sent_confirmed_without_letter" || terminal === "sent_confirmed_without_letter") return "partial_success"
  if (outcome === "already_applied" || terminal === "already_applied" || reason === "already_applied_preclick" || reason === "invited") return "already_applied"
  if (outcome === "manual_response" || outcome === "manually_sendable" || terminal === "manually_sendable") return "attention_required"
  if (outcome === "impossible_to_send" || terminal === "impossible_to_send") return "impossible_to_send"
  if (outcome === "ambiguous_after_click" || outcome === "local_error_after_submit" || terminal === "local_error_after_submit") return "unclear_status"
  if (outcome === "local_error_before_submit" || outcome === "blocked_by_safety" || terminal === "local_error_before_submit") return "response_failure"
  if (terminal === "letter_ready") return mode === "collect_plus_process" ? "letter_ready" : "response_failure"
  if (terminal === "route_bad" || r === "BAD") return mode === "collect_plus_process" ? "analysis_bad" : "checked_rejected"
  if (terminal === "route_meh_excluded") return mode === "collect_plus_process" ? "analysis_meh" : "checked_rejected"
  if (terminal === "terminal_before_ai") return "skipped_without_analysis"

  if (mode === "collect_plus_process") {
    if (r === "GOOD") return "analysis_good"
    if (r === "MEH") return "analysis_meh"
  }
  return undefined
}

function entryForVacancy(id: string, rawGroup: RuntimeEvent[], mode: RunMode): JournalEntry | undefined {
  const group = rawGroup.sort((a, b) => a.at.localeCompare(b.at))
  if (!vacancyComplete(group) && mode !== "collect_plus_process") return undefined
  const outcome = classifyVacancy(group, mode)
  if (!outcome) return undefined
  const meta = outcomeMeta[outcome]
  const r = route(group)
  const reason = terminalReason(group)
  const fit = fitReason(group)
  const nativeTest = nativeTestPresent(last(group, (event) => canonicalKind(event) === "native_test_read"))
  const nativeTestFilled = has(group, "native_test_filled")
  const stage0 = has(group, "stage0_sanitized")
  const letter = has(group, "letter_saved") || has(group, "response_action_planned")
  const label = vacancyLabel(id, group)
  const detail = vacancyDetail(outcome, r, reason, mode)
  const routeLine = r && r !== "NOT_EVALUATED"
    ? `DeepSeek оценил вакансию как ${routeHuman[r]}.`
    : undefined
  const readLine = has(group, "vacancy_scraped")
    ? stage0
      ? "Открыли вакансию, прочитали описание и очистили текст от инструкций, которые могли сбить анализ."
      : "Открыли вакансию и прочитали описание."
    : undefined
  const story = compact([
    compact([readLine, routeLine]).join(" "),
    vacancyOutcomeLine(outcome, { fit, letter, nativeTest, nativeTestFilled, reason, r }),
    vacancyNextLine(outcome, reason),
    timeLine(outcome === "response_failure" || outcome === "unclear_status" ? "Время до остановки" : "Время обработки", group),
  ])
  return {
    at: group.at(-1)?.at ?? "",
    detail,
    events: group,
    id: `vacancy-${id}`,
    meta: compact([
      `ID ${id}`,
      r && r !== "NOT_EVALUATED" && `оценка: ${routeText[r]}`,
      reason && `причина: ${humanReason(reason)}`,
      nativeTest && (nativeTestFilled ? "тест пройден" : "есть тест"),
    ]),
    outcome,
    status: meta.label,
    story,
    subtitle: label,
    title: meta.title,
    tone: meta.tone,
    type: "vacancy",
    url: vacancyUrl(group),
  }
}

function vacancyDetail(outcome: OutcomeId, r: RuntimeEvent["route"], reason: string | undefined, mode: RunMode) {
  switch (outcome) {
    case "full_success":
      return "Вакансию обработали полностью: оценили, написали письмо и отправили отклик."
    case "partial_success":
      return "Отклик ушел, но результат не полностью чистый."
    case "checked_rejected":
      return `Вакансию проверили и отбраковали: ${humanReason(reason ?? (r === "BAD" ? "route_bad" : "route_meh_excluded"))}.`
    case "letter_ready":
      return "Вакансию оценили и написали сопроводительное письмо."
    case "already_applied":
      return "Сайт показал, что по этой вакансии уже был отклик."
    case "attention_required":
      return `Автоматика не стала завершать отклик сама: ${humanReason(reason)}.`
    case "impossible_to_send":
      return `Отклик по этой вакансии невозможен: ${humanReason(reason)}.`
    case "unclear_status":
      return "Попытка отправки была, но надежного подтверждения нет."
    case "response_failure":
      return `Отклик сорвался до безопасного завершения: ${humanReason(reason)}.`
    case "analysis_good":
    case "analysis_meh":
    case "analysis_bad":
      return mode === "collect_plus_process"
        ? `Вакансию прочитали и оценили: вакансия ${r ? routeText[r] : "оценена"}.`
        : "Вакансию прочитали и оценили."
    case "collect_saved":
      return "Вакансия сохранена в результатах сбора."
    case "collect_skipped":
    case "analysis_skipped":
    case "skipped_without_analysis":
      return `Вакансию пропустили до полного анализа: ${humanReason(reason)}.`
    case "collect_failed":
    case "analysis_failed":
      return `Работа по вакансии сорвалась: ${humanReason(reason)}.`
  }
}

function vacancyOutcomeLine(outcome: OutcomeId, facts: { fit?: string; letter: boolean; nativeTest: boolean; nativeTestFilled: boolean; reason?: string; r?: RuntimeEvent["route"] }) {
  if (outcome === "full_success") {
    return compact([
      facts.letter ? "Подготовили план отклика и написали сопроводительное письмо." : "Подготовили отклик.",
      facts.nativeTest ? facts.nativeTestFilled ? "Тест работодателя прошли автоматически." : "В форме был тест работодателя." : undefined,
      "Отклик принят с сопроводительным письмом.",
    ]).join(" ")
  }
  if (outcome === "partial_success") return "Отклик принят, но сопроводительное письмо не удалось надежно подтвердить."
  if (outcome === "checked_rejected" || outcome === "analysis_bad" || outcome === "analysis_meh" || outcome === "analysis_good") {
    return compact([facts.fit && `Главная причина: ${facts.fit}.`, outcome === "checked_rejected" ? "Отклик не отправляли." : undefined]).join(" ")
  }
  if (outcome === "letter_ready") return "Подготовили план отклика и написали письмо. Автоотправка в этом режиме не выполняется."
  if (outcome === "attention_required") {
    return facts.nativeTest
      ? "У вакансии есть тест работодателя; безопасно закончить его автоматически не получилось."
      : "Письмо и данные могли быть готовы, но форма требует ручного завершения."
  }
  if (outcome === "already_applied") return "Повторно ничего не отправляли."
  if (outcome === "impossible_to_send") return "Безопасного обычного пути отклика нет, поэтому вакансию не отправляли."
  if (outcome === "unclear_status") return "Лучше проверить вручную, чтобы не потерять реальный отклик и не отправить дубль."
  if (outcome === "response_failure") return "Отклик не считаем отправленным."
  return undefined
}

function vacancyNextLine(outcome: OutcomeId, reason?: string) {
  if (outcome === "attention_required") return `Что сделать: открыть вакансию и завершить вручную${reason ? ` (${humanReason(reason)})` : ""}.`
  if (outcome === "unclear_status") return "Что сделать: проверить статус вручную."
  if (outcome === "partial_success") return "Что сделать: при необходимости проверить, приложилось ли письмо."
  return undefined
}

function sessionEntry(events: RuntimeEvent[], mode: RunMode): JournalEntry | undefined {
  const sessionEvents = eventsOf(events, (event) => ["session_start_requested", "session_snapshot_created"].includes(canonicalKind(event)))
  const first = sessionEvents[0]
  if (!first) return undefined
  return {
    at: first.at,
    detail: modeCopy[mode].detail,
    events: sessionEvents,
    id: "session-start",
    meta: compact([`режим: ${modeCopy[mode].subtitle}`]),
    status: "Сессия",
    story: compact([sessionEvents.length > 1 ? "Настройки запуска зафиксированы перед началом работы." : undefined]),
    subtitle: modeCopy[mode].subtitle,
    title: "Сессия запущена",
    tone: "info",
    type: "session",
  }
}

function sourceEntry(events: RuntimeEvent[], mode: RunMode): JournalEntry | undefined {
  const sourceEvents = eventsOf(events, (event) => event.scope === "source" || ["source_validated", "source_collection_started", "source_page_collected", "source_collection_completed", "queue_freeze_started", "queue_freeze_completed"].includes(canonicalKind(event)))
  if (!sourceEvents.length) return undefined
  const queued = Math.max(...sourceEvents.map((event) => numberParam(event, "queueCount") ?? 0), 0)
  const candidates = Math.max(...sourceEvents.map((event) => numberParam(event, "collectionCandidates") ?? 0), 0)
  const pages = Math.max(...sourceEvents.map((event) => numberParam(event, "collectionPages") ?? 0), 0)
  return {
    at: sourceEvents.at(-1)?.at ?? sourceEvents[0].at,
    detail: mode === "collect" ? "Собрали вакансии и сохранили результат." : "Собрали вакансии и зафиксировали очередь обработки.",
    events: sourceEvents,
    id: "source-collection",
    meta: compact([queued ? `${queued} в очереди` : undefined, candidates ? `${candidates} найдено` : undefined, pages ? `${pages} страниц` : undefined]),
    status: "Поиск",
    story: compact([
      "Проверили открытую вкладку, прочитали выдачу и собрали ссылки на вакансии.",
      queued ? `В работу попало ${count(queued, ["вакансия", "вакансии", "вакансий"])}.` : candidates ? `Найдено ${count(candidates, ["вакансия", "вакансии", "вакансий"])}.` : undefined,
      timeLine("Время сбора", sourceEvents),
    ]),
    subtitle: "Источник",
    title: "Источник собран",
    tone: "success",
    type: "source",
  }
}

function blockerEntries(events: RuntimeEvent[]): JournalEntry[] {
  return eventsOf(events, (event) => ["runtime_blocked", "session_parked"].includes(canonicalKind(event))).map((event, index) => {
    const reason = event.reasonCode ?? stringParam(event, "reasonCode") ?? stringParam(event, "reason")
    const resumeAfter = stringParam(event, "resumeAfter")
    const rateLimited = reason === "provider_rate_limited_too_frequent"
    return {
      at: event.at,
      detail: rateLimited ? "DeepSeek ограничил частоту сообщений." : `Работа остановилась: ${humanReason(reason)}.`,
      events: [event],
      id: `blocker-${event.id}-${index}`,
      meta: compact([reason && `причина: ${humanReason(reason)}`, resumeAfter && `продолжить после ${resumeAfter}`]),
      status: "Пауза",
      story: compact([
        rateLimited ? "Текущая вакансия, этап и очередь сохранены." : "Прогресс сессии сохранен, пока причина не устранена.",
        rateLimited ? "Подождите немного и нажмите «Проверить снова»; при повторе стоит снизить темп или сменить аккаунт DeepSeek." : "После устранения причины можно продолжить работу с того же места.",
      ]),
      subtitle: rateLimited ? "DeepSeek ограничил частоту сообщений" : "Работа поставлена на паузу",
      title: "Работа на паузе",
      tone: event.tone === "danger" ? "danger" : "warning",
      type: "session",
    } satisfies JournalEntry
  })
}

function postSessionEntry(events: RuntimeEvent[]): JournalEntry | undefined {
  const reportEvents = eventsOf(events, (event) => ["post_session_analysis_started", "market_report_ready", "market_report_failed", "final_report_ready", "final_report_failed", "session_completed"].includes(canonicalKind(event)))
  if (!reportEvents.length) return undefined
  const done = reportEvents.some((event) => canonicalKind(event) === "session_completed")
  const market = reportEvents.some((event) => canonicalKind(event) === "market_report_ready")
  const companion = reportEvents.some((event) => canonicalKind(event) === "final_report_ready")
  const marketFailed = reportEvents.some((event) => canonicalKind(event) === "market_report_failed")
  const companionFailed = reportEvents.some((event) => canonicalKind(event) === "final_report_failed")
  const failed = marketFailed || companionFailed
  return {
    at: reportEvents.at(-1)?.at ?? "",
    detail: done ? failed ? "Сессия завершена, часть отчетов не создана." : "Сессия завершена, итоговые материалы собраны." : "Итоговый анализ запущен.",
    events: reportEvents,
    id: "post-session",
    meta: compact([market && "рынок готов", marketFailed && "рынок не создан", companion && "финальный отчет готов", companionFailed && "финальный отчет не создан"]),
    status: failed ? "Ошибка" : done ? "Готово" : "Отчеты",
    story: compact([
      market ? "Анализ рынка получен." : marketFailed ? "Анализ рынка не создан." : "Анализ рынка еще не готов.",
      companion ? "Финальный отчет получен." : companionFailed ? "Финальный отчет не создан." : "Финальный отчет еще не готов.",
      timeLine("Время финализации", reportEvents),
    ]),
    subtitle: "Итоги сессии",
    title: done ? "Сессия завершена" : "Итоговый анализ",
    tone: failed ? "danger" : done ? "success" : "info",
    type: "export",
  }
}

function exportEntry(events: RuntimeEvent[]): JournalEntry | undefined {
  const exportEvents = eventsOf(events, (event) => event.scope === "export" && !["post_session_analysis_started", "market_report_ready", "final_report_ready", "session_completed"].includes(canonicalKind(event)))
  if (!exportEvents.length) return undefined
  return {
    at: exportEvents.at(-1)?.at ?? "",
    detail: "Файлы результатов сохранены в удобную папку пользователя.",
    events: exportEvents,
    id: "export",
    meta: exportEvents.map((event) => event.detail ?? event.title),
    status: "Экспорт",
    story: [],
    subtitle: "XLSX и TXT",
    title: "Экспорт выполнен",
    tone: "success",
    type: "export",
  }
}

export function project(events: RuntimeEvent[]) {
  const sorted = events.filter(Boolean).sort((a, b) => a.at.localeCompare(b.at))
  const mode = inferRunMode(sorted)
  const vacancyEntries = compact(byVacancy(sorted).map(([id, group]) => entryForVacancy(id, group, mode)))
  const entries = compact<JournalEntry>([
    sessionEntry(sorted, mode),
    sourceEntry(sorted, mode),
    ...vacancyEntries,
    ...blockerEntries(sorted),
    postSessionEntry(sorted),
    exportEntry(sorted),
  ]).sort((a, b) => a.at.localeCompare(b.at))
  return { entries, events: sorted, mode, summary: summarize(entries, mode) }
}

export function summarize(entries: JournalEntry[], mode: RunMode = "collect_plus_process_plus_respond") {
  const n = (ids: OutcomeId[]) => entries.filter((entry) => entry.outcome && ids.includes(entry.outcome)).length
  const stats = mode === "collect"
    ? [
      { label: "собрано", value: n(["collect_saved"]) },
      { label: "не попало в сбор", value: n(["collect_skipped"]) },
      { label: "сбой сбора", value: n(["collect_failed"]) },
    ]
    : mode === "collect_plus_process"
      ? [
        { label: "хороших", value: n(["analysis_good", "letter_ready"]) },
        { label: "средних", value: n(["analysis_meh"]) },
        { label: "плохих", value: n(["analysis_bad"]) },
        { label: "сбой анализа", value: n(["analysis_failed"]) },
      ]
      : [
        { label: pluralRu(n(["full_success", "partial_success"]), ["успешный отклик", "успешных отклика", "успешных откликов"]), value: n(["full_success", "partial_success"]) },
        { label: "без отклика", value: n(["checked_rejected", "skipped_without_analysis", "already_applied"]) },
        { label: "нужно проверить", value: n(["attention_required", "response_failure", "unclear_status", "impossible_to_send"]) },
      ]
  return stats.filter((item) => item.value > 0)
}

export function eventView(event: RuntimeEvent) {
  return {
    at: event.at,
    context: event.scope === "vacancy" ? compact([compact([event.vacancyTitle, event.company]).join(" / "), event.vacancyId && `ID ${event.vacancyId}`]).join(" · ") : "",
    heading: heading(event),
    id: event.id,
    message: message(event),
    meta: compact([event.route && `ИИ: ${routeText[event.route]}`, event.stage && stageText[event.stage], event.outcome && `итог: ${event.outcome}`, event.reasonCode && `причина: ${humanReason(event.reasonCode)}`]),
    scope: scopeText[event.scope],
    tone: event.tone,
  }
}

export function matches(value: JournalEntry | RuntimeEvent, query: string) {
  return JSON.stringify(value).toLowerCase().includes(query)
}

export function exportLine(entry: JournalEntry) {
  return compact([formatJournalDateTime(entry.at), entry.status, entry.subtitle, entry.detail, ...entry.story, ...entry.meta]).join(" | ")
}

export function exportBriefJournal(entries: JournalEntry[]) {
  return entries.map(exportLine).join("\n---\n")
}

export function eventLine(event: RuntimeEvent) {
  const view = eventView(event)
  return compact([formatJournalDateTime(view.at), view.scope, view.heading, view.context, view.message, ...view.meta]).join(" | ")
}

export function coerceEvents(value: unknown): RuntimeEvent[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is RuntimeEvent => Boolean(item && typeof item === "object" && "id" in item && "kind" in item && "scope" in item && "at" in item))
}
