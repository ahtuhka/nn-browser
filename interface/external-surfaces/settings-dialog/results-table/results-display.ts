import type { ResultRow } from "./results-table.types"
import { boolish, facts, falseish, has, val } from "./results-table.schema"

const routeLabels = { good: "Вакансия хорошая", medium: "Вакансия средняя", bad: "Вакансия плохая" } as const

export const routeLabel = (route: string) => routeLabels[route as keyof typeof routeLabels] ?? "Не оценивалась"
export const routeClass = (route: string) => (route === "good" ? "results-route-good" : route === "medium" ? "results-route-medium" : route === "bad" ? "results-route-bad" : "results-route-muted")

export const reasonText = {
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
  schedule_wait: "Ждём рабочее время",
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
} as const

export type ReasonCode = keyof typeof reasonText

function displayExperience(raw: string) {
  const text = raw.trim()
  const normalized = text.toLowerCase().replace(/[–—]/g, "-")
  if (!text) return "не указан"
  if (has(normalized, ["не требуется", "нет опыта", "без опыта"])) return "не требуется"
  if (has(normalized, ["более 6", "от 6"])) return "более 6 лет"
  if (/(?:3\s*-\s*6|от\s+3)/.test(normalized)) return "3-6 лет"
  if (/(?:1\s*-\s*3|от\s+1)/.test(normalized)) return "1-3 года"
  return text
}

export { displayExperience }

export function reasonCode(row: ResultRow): ReasonCode {
  const explicit = val(row, "display_reason_code")
  if (explicit in reasonText) return explicit as ReasonCode

  const route = val(row, "route")
  const status = val(row, "response_status")
  const response = facts(row, ["response_outcome", "not_sent_reason", "pending_state", "blocker_context"])
  const ai = facts(row, ["analysis_status", "ai_terminal_reason"])
  const form = facts(row, ["response_outcome", "response_attempt_summary", "attention_context", "manual_response_context"])
  const native = facts(row, ["response_outcome", "native_test_state", "attention_context", "manual_response_context"])
  const resume = facts(row, ["response_outcome", "resume_resolution", "attention_context", "manual_response_context"])

  if (val(row, "sent_without_letter") === "true" || response.includes("sent_without_letter")) return "sent_without_letter"
  if (val(row, "submit_uncertainty") === "true" || has(response, ["submit_uncertain", "uncertain", "unknown_confirmation", "local_error_after_submit"])) return "submit_uncertain"
  if (has(response, ["submit_failed", "submit_error", "explicit_submit_error"])) return "submit_error"
  if (response.includes("captcha")) return "hh_captcha"
  if (has(`${ai} ${response}`, ["deepseek", "provider_unavailable", "provider_blocked", "provider login"])) return "deepseek_blocked"
  if (has(response, ["access", "permission", "login"])) return "hh_access_blocked"
  if (has(native, ["policy_disabled", "automation_disabled"])) return "native_test_policy_disabled"
  if (native.includes("unsupported")) return "native_test_unsupported"
  if (has(native, ["apply_failed", "unapplied", "fill_failed"])) return "native_test_apply_failed"
  if (has(native, ["native_test_manual", "manual_required", "needs_human"])) return "native_test_needs_human"
  if (has(resume, ["intended_resume_missing", "selected_resume_unavailable", "strict_resume"])) return "intended_resume_missing"
  if (has(resume, ["no_suitable_resume", "no_usable_resume"])) return "no_suitable_resume"
  if (has(form, ["unknown_response_form", "unknown_response_surface", "unrecognized_surface"])) return "unknown_response_form"
  if (has(form, ["letter_insert", "letter_verification_failed"])) return "letter_insert_failed"
  if (has(form, ["required_field", "field_failed"])) return "required_field_failed"
  if (has(form, ["submit_disabled", "not_enabled"])) return "submit_disabled"
  if (has(response, ["schedule_wait", "outside_working_hours"])) return "schedule_wait"
  if (has(response, ["limit_wait", "limit_exhausted", "response_limit"])) return "limit_wait"
  if (has(response, ["no_apply_path", "ordinary_response_path_absent", "response_path_missing"])) return "no_apply_path"
  if (has(response, ["vacancy_changed", "identity_mismatch"])) return "vacancy_changed"
  if (has(response, ["terminal_unavailable", "vacancy_unavailable", "archived", "deleted"])) return "vacancy_unavailable"
  if (has(response, ["vacancy_unreadable", "readiness_timeout", "scrape_failed"])) return "vacancy_unreadable"
  if (has(`${ai} ${response}`, ["prompt_injection", "unsafe_for_ai"])) return "prompt_injection_blocked"
  if (has(`${ai} ${response}`, ["route_failed", "malformed_route", "ai_route_failed"])) return "ai_route_failed"
  if (val(row, "local_filter_reason")) return "local_filter_excluded"
  if (route === "bad" || has(response, ["policy_skip_low_fit", "low_fit", "route_bad"])) return "route_bad"
  if (has(response, ["policy_skip_medium_fit", "medium_fit_policy", "route_meh_excluded"])) return "route_meh_excluded"
  if (val(row, "duplicate_policy_result") || response.includes("duplicate")) return "duplicate_skipped"
  if (status === "already_applied" || response.includes("already_applied")) return "already_applied"
  if (status === "sent" || has(response, ["sent_success", "sent_confirmed"])) return "sent_confirmed"
  return "ai_route_failed"
}

function human(text: string) {
  const clean = text.trim()
  return clean && !/^[a-z0-9_./:-]+$/i.test(clean) ? clean : ""
}

function detail(row: ResultRow, code: ReasonCode) {
  const first = (...keys: string[]) => keys.map((key) => human(val(row, key))).find(Boolean) ?? ""
  if (code === "sent_without_letter") return first("sent_with_nuance_reason") || "Письмо не прикрепилось."
  if (code === "submit_error" || code === "submit_uncertain") return first("response_attempt_summary", "attention_context")
  if (code === "hh_captcha" || code === "hh_access_blocked" || code === "deepseek_blocked") return first("blocker_context", "attention_context")
  if (code.startsWith("native_test_")) return first("manual_response_context", "attention_context", "response_attempt_summary")
  if (code === "intended_resume_missing" || code === "no_suitable_resume") return first("manual_response_context", "attention_context")
  if (code === "unknown_response_form" || code === "letter_insert_failed" || code === "required_field_failed" || code === "submit_disabled") return first("manual_response_context", "attention_context", "response_attempt_summary")
  if (code === "ai_route_failed") return first("ai_terminal_reason")
  if (code === "vacancy_unreadable") return first("response_attempt_summary")
  return ""
}

export function comments(row: ResultRow) {
  const code = reasonCode(row)
  const stamp = val(row, "response_timestamp")
  const main = human(val(row, "display_reason")) || reasonText[code]
  const parts = stamp && (val(row, "response_status") === "sent" || code === "sent_confirmed" || code === "sent_without_letter") ? [`Когда: ${stamp}`] : []
  if (!(code === "sent_confirmed" && stamp)) parts.push(main)
  const more = detail(row, code)
  if (more && more !== main) parts.push(more)
  return [...new Set(parts)]
}

export function needsManual(row: ResultRow) {
  const explicit = val(row, "needs_attention")
  if (explicit) {
    if (falseish(explicit)) return false
    if (boolish(explicit)) return true
  }

  const status = val(row, "response_status")
  const outcome = val(row, "response_outcome")
  return status === "manual_response" || outcome === "manually_sendable"
}

export function responseFact(row: ResultRow) {
  const status = val(row, "response_status")
  if (status === "sent") return "Отклик отправлен"
  if (status === "already_applied") return "Вы уже откликались"
  if (status === "manual_response") return "Оставили вручную"
  if (status === "pending") return "Ждём"
  if (status === "blocker") return "Нужно действие"
  if (status === "error") return "Ошибка"
  return "Отклик не отправлен"
}

export function responseTone(row: ResultRow) {
  const status = val(row, "response_status")
  if (status === "error") return "danger"
  if (needsManual(row) || status === "manual_response" || status === "pending" || status === "blocker") return "warning"
  if (status === "sent" || status === "already_applied") return "success"
  return "quiet"
}
