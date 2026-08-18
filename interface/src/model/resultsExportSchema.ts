import { USER_FACING_RESULTS_XLSX_COLUMNS } from "@nn/shared-contracts/results-export"

export type ResponseStatus =
  | "sent"
  | "not_sent"
  | "already_applied"
  | "manual_response"
  | "pending"
  | "blocker"
  | "error"

export type ResponseOutcome =
  | "sent_confirmed"
  | "sent_confirmed_without_letter"
  | "already_applied"
  | "manually_sendable"
  | "impossible_to_send"
  | "local_error_before_submit"
  | "local_error_after_submit"
  | "pending"
  | "blocker"
  | "route_bad"
  | "route_meh_excluded"
  | "local_filter_excluded"
  | "duplicate_skipped"
  | "submit_uncertain"

export type DisplayReasonCode =
  | "sent_confirmed"
  | "sent_without_letter"
  | "submit_error"
  | "submit_uncertain"
  | "route_bad"
  | "route_meh_excluded"
  | "local_filter_excluded"
  | "already_applied"
  | "duplicate_skipped"
  | "vacancy_unreadable"
  | "vacancy_unavailable"
  | "ai_route_failed"
  | "deepseek_blocked"
  | "prompt_injection_blocked"
  | "no_apply_path"
  | "hh_access_blocked"
  | "hh_captcha"
  | "vacancy_changed"
  | "schedule_wait"
  | "limit_wait"
  | "intended_resume_missing"
  | "no_suitable_resume"
  | "unknown_response_form"
  | "letter_insert_failed"
  | "required_field_failed"
  | "submit_disabled"
  | "native_test_policy_disabled"
  | "native_test_unsupported"
  | "native_test_needs_human"
  | "native_test_apply_failed"


export const DISPLAY_REASON_LABELS: Record<DisplayReasonCode, string> = Object.freeze({
  sent_confirmed: "Отклик отправлен",
  sent_without_letter: "Отклик отправлен без письма",
  submit_error: "Сайт не принял отклик",
  submit_uncertain: "Статус отклика неясен",
  route_bad: "Не подходит, отклик не нужен",
  route_meh_excluded: "Средние вакансии сейчас не отправляем",
  local_filter_excluded: "Не прошла ваши фильтры",
  already_applied: "Вы уже откликались на эту вакансию",
  duplicate_skipped: "Повтор вакансии, пропущено",
  vacancy_unreadable: "Не удалось прочитать вакансию",
  vacancy_unavailable: "Вакансия больше недоступна",
  ai_route_failed: "Не удалось получить оценку вакансии",
  deepseek_blocked: "DeepSeek сейчас недоступен",
  prompt_injection_blocked: "Текст вакансии небезопасен для ИИ",
  no_apply_path: "Нет обычного отклика",
  hh_access_blocked: "Сайт не дал доступ к отклику",
  hh_captcha: "Сайт попросил капчу",
  vacancy_changed: "Вакансия изменилась перед откликом",
  schedule_wait: "Ждем рабочее время",
  limit_wait: "Достигнут лимит откликов",
  intended_resume_missing: "Нужное резюме недоступно",
  no_suitable_resume: "Нет резюме для отклика",
  unknown_response_form: "Не удалось распознать форму отклика",
  letter_insert_failed: "Не удалось вставить письмо",
  required_field_failed: "Не удалось заполнить форму",
  submit_disabled: "Сайт не разрешил отклик",
  native_test_policy_disabled: "Тест работодателя нужен вручную",
  native_test_unsupported: "Тест работодателя не поддержан",
  native_test_needs_human: "Тест требует вашего ответа",
  native_test_apply_failed: "Не удалось заполнить тест",
})

export const APPROVED_RESULTS_EXPORT_HEADERS = USER_FACING_RESULTS_XLSX_COLUMNS

export type ResultsExportHeader = (typeof APPROVED_RESULTS_EXPORT_HEADERS)[number]
export type ResultsExportRow = Record<ResultsExportHeader, string>
export type ResultsExportInputRow = Partial<Record<ResultsExportHeader, unknown>>

export type ResultsRow = ResultsExportRow & {
  display_reason_code: DisplayReasonCode
  response_outcome: ResponseOutcome
  response_status: ResponseStatus
}

export type ResultsExportReadiness = {
  finalReportReady?: boolean
  finalReportReason?: string | null
  marketAnalysisReady?: boolean
  marketAnalysisReason?: string | null
  reason: string | null
  ready: boolean
}

export function createEmptyResultsExportRow(): ResultsExportRow {
  return APPROVED_RESULTS_EXPORT_HEADERS.reduce((row, header) => {
    row[header] = ""
    return row
  }, {} as ResultsExportRow)
}

export function serializeResultsRow(row: ResultsExportInputRow): ResultsExportRow {
  const serialized = createEmptyResultsExportRow()
  for (const header of APPROVED_RESULTS_EXPORT_HEADERS) {
    const value = row[header]
    serialized[header] = value === undefined || value === null ? "" : String(value)
  }
  return serialized
}
