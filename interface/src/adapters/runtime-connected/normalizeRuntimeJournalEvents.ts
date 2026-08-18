import type { RuntimeEvent, Scope, Tone } from "@journal-surface-v2/model"

export function normalizeRuntimeJournalEvents(raw: unknown): RuntimeEvent[] {
  if (!Array.isArray(raw)) return []
  return raw.map((record, index) => normalizeJournalEvent(record, index)).filter((event): event is RuntimeEvent => Boolean(event))
}

function normalizeJournalEvent(raw: unknown, index: number): RuntimeEvent | null {
  if (!raw || typeof raw !== "object") return null
  const record = raw as Record<string, unknown>
  const title = String(record.title ?? record.kind ?? "Событие")
  const detail = String(record.detail ?? record.message ?? title)
  const kind = String(record.kind ?? journalKindFromTitle(title))
  const sourceParams = objectRecord(record.params)
  const reasonCode = optionalString(record.reasonCode) ?? optionalString(sourceParams.reasonCode) ?? extractKeyValue(detail, "reason")
  const vacancyId = optionalString(record.vacancyId) ?? optionalString(sourceParams.vacancyId) ?? extractKeyValue(detail, "vacancyId")
  return {
    at: String(record.at ?? record.createdAt ?? new Date().toISOString()),
    company: optionalString(record.company) ?? optionalString(sourceParams.company),
    detail,
    id: String(record.id ?? record.journalId ?? `runtime_journal_${record.eventSeq ?? index}`),
    kind,
    outcome: optionalString(record.outcome) ?? optionalString(sourceParams.outcome) ?? extractKeyValue(detail, "outcome"),
    params: {
      ...sourceParams,
      eventSeq: record.eventSeq,
      evidenceRefs: record.evidenceRefs,
    },
    reason: optionalString(record.reason) ?? extractKeyValue(detail, "reason"),
    reasonCode,
    route: normalizeJournalRoute(record.route ?? sourceParams.route ?? extractKeyValue(detail, "route")),
    scope: normalizeJournalScope(record.scope, title),
    stage: normalizeJournalStage(record.stage ?? sourceParams.stage),
    terminalKind: optionalString(record.terminalKind) ?? optionalString(sourceParams.terminalKind) ?? extractKeyValue(detail, "terminal"),
    title,
    tone: normalizeJournalTone(record.tone ?? record.level),
    url: optionalString(record.url) ?? optionalString(sourceParams.url),
    vacancyId,
    vacancyTitle: optionalString(record.vacancyTitle) ?? optionalString(sourceParams.vacancyTitle),
  }
}

function normalizeJournalTone(value: unknown): Tone {
  if (value === "danger" || value === "error") return "danger"
  if (value === "warning" || value === "warn") return "warning"
  if (value === "success") return "success"
  if (value === "quiet") return "quiet"
  return "info"
}

function normalizeJournalScope(value: unknown, title: string): Scope {
  if (value === "session" || value === "source" || value === "vacancy" || value === "export") return value
  if (/ваканс/i.test(title)) return "vacancy"
  if (/источник|сбор|очеред|замороз/i.test(title)) return "source"
  if (/экспорт|отчет|файл/i.test(title)) return "export"
  return "session"
}

function normalizeJournalRoute(value: unknown): RuntimeEvent["route"] {
  if (value === "ROUTE_GOOD" || value === "GOOD") return "GOOD"
  if (value === "ROUTE_MEH" || value === "MEH") return "MEH"
  if (value === "ROUTE_BAD" || value === "BAD") return "BAD"
  if (value === "NOT_EVALUATED") return "NOT_EVALUATED"
  return undefined
}

function normalizeJournalStage(value: unknown): RuntimeEvent["stage"] {
  return value === "S0" || value === "S1" || value === "S2" || value === "S3" ? value : undefined
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined
}

function objectRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {}
}

function extractKeyValue(text: string, key: string): string | undefined {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const match = text.match(new RegExp(`${escaped}=([^;]+)`))
  return match?.[1]?.trim()
}

function journalKindFromTitle(title: string): string {
  const map: Record<string, string> = {
    "Market Intelligence готов": "market_report_ready",
    "Отклик записан": "response_ledger_committed",
    "Отклик подготовлен": "response_action_planned",
    "Проверка отклика пройдена": "response_preflight_checked",
    "Финальный отчет готов": "final_report_ready",
    "Нужно внимание": "manual_response_queued",
    "Следующая вакансия выбрана": "next_vacancy_selected",
    "Пост-сессионный анализ начат": "post_session_analysis_started",
    "Сессия запущена": "session_start_requested",
    "Источник найден": "source_validated",
    "Сбор источников начат": "source_collection_started",
    "Источник прочитан": "source_page_collected",
    "Сбор источников завершен": "source_collection_completed",
    "Заморозка очереди начата": "queue_freeze_started",
    "Очередь заморожена": "source_collection_completed",
    "Вакансия взята в работу": "vacancy_open_started",
    "Вакансия прочитана": "vacancy_scraped",
    "Вакансия завершена": "vacancy_completed",
    "Сессия завершена": "session_completed",
    "Сессия заблокирована": "session_parked",
    "Команда принята": "runtime_command_acknowledged",
    "Сессия поставлена на паузу": "session_paused",
    "Сессия перезапущена": "session_restarted",
    "Сессия продолжена": "session_resumed",
  }
  return map[title] ?? "runtime_journal_event"
}
