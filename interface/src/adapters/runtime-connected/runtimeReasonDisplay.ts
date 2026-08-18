import type { GlobalBlockerCode } from "@global-blocker/model"
import type { CockpitRuntimeViewProjection } from "../../model/cockpitRuntimeViewProjection"

export const RUNTIME_WAIT_REASON_IDS = {
  providerRateLimitedTooFrequent: "provider_rate_limited_too_frequent",
} as const

const runtimeReasonLabels: Record<string, string> = {
  assets: "утвердить ассеты",
  safety: "пройти проверки безопасности",
  hh: "подтвердить доступ к сайту",
  deepseek: "подтвердить DeepSeek",
  "live-smoke": "пройти живой smoke-test",
  runtime_projection_unavailable: "восстановить связь с NN",
  wake_schedule_window_open: "открытие рабочего окна",
  wake_limit_window_clear: "освобождение лимита откликов",
  hh_captcha: "капчу сайта",
  hh_login: "вход на сайт",
  provider_blocked: "доступ к DeepSeek",
  provider_unavailable_wait: "готовность DeepSeek",
  composer_unavailable: "поле ввода DeepSeek после сбоя страницы",
  composer_missing: "поле ввода DeepSeek после сбоя страницы",
  deepseek_document_unavailable: "страницу DeepSeek",
  fresh_chat_unavailable: "новый чат DeepSeek",
  generation_in_progress: "завершение текущего ответа DeepSeek",
  [RUNTIME_WAIT_REASON_IDS.providerRateLimitedTooFrequent]: "DeepSeek ограничил частоту сообщений",
  workspace_reconnect_required: "подключение рабочей папки",
  chrome_tabs_api_unavailable: "доступ NN к вкладкам браузера",
  chrome_tabs_query_unavailable: "доступ NN к списку вкладок браузера",
  chrome_tabs_create_unavailable: "доступ NN к созданию вкладок браузера",
  chrome_tabs_update_unavailable: "доступ NN к переключению вкладок браузера",
  chrome_tabs_get_unavailable: "доступ NN к чтению вкладки браузера",
  chrome_scripting_api_unavailable: "доступ NN к странице браузера",
  hh_content_tab_not_found: "рабочую вкладку с поиском или вакансией",
  hh_content_script_unavailable: "перезагрузить рабочую вкладку, content script недоступен",
  hh_content_bridge_invalid_response: "перезагрузить рабочую вкладку, bridge вернул неожиданный ответ",
  hh_resume_inventory_tab_not_available: "открыть страницу резюме",
  vacancy_observation_identity_mismatch: "вакансия открылась не та, что была выбрана из очереди",
  search_not_fully_hydrated: "догрузку страницы поиска",
  search_pagination_not_observed: "пагинацию страницы поиска",
  provider_settings_unverified: "настройки нового чата DeepSeek",
  provider_busy_instant_available: "готовность DeepSeek",
  deepseek_tab_not_found: "вкладку DeepSeek",
  deepseek_content_bridge_timeout: "готовность вкладки DeepSeek",
  deepseek_content_bridge_invalid_response: "готовность вкладки DeepSeek",
  deepseek_content_script_unavailable: "перезагрузить вкладку DeepSeek",
  send_button_disabled: "готовность кнопки отправки DeepSeek",
  send_button_missing: "кнопку отправки DeepSeek",
  send_button_unavailable: "готовность кнопки отправки DeepSeek",
  submit_retry_uncertainty: "состояние отправки отклика",
  response_flow_retry_uncertainty: "состояние формы отклика",
}

const autoRecoverableWaitProblemCauses = new Set<string>([
  "network_connectivity_unavailable",
  "hh_content_tab_not_found",
  "hh_content_bridge_timeout",
  "hh_content_bridge_invalid_response",
  "hh_content_script_unavailable",
  "deepseek_tab_not_found",
  "deepseek_content_bridge_timeout",
  "deepseek_content_bridge_invalid_response",
  "deepseek_content_script_unavailable",
  "composer_unavailable",
  "composer_missing",
  "deepseek_document_unavailable",
  "deepseek_wait_for_bound_answer",
  "fresh_chat_unavailable",
  "fresh_chat_not_ready_after_new_chat",
  "generation_in_progress",
  "provider_busy_instant_available",
  RUNTIME_WAIT_REASON_IDS.providerRateLimitedTooFrequent,
  "provider_settings_unverified",
  "send_button_disabled",
  "send_button_missing",
  "send_button_unavailable",
  "search_not_fully_hydrated",
  "search_pagination_not_observed",
  "chrome_tabs_query_timeout",
  "chrome_tabs_create_timeout",
  "chrome_tabs_update_timeout",
  "chrome_tabs_get_timeout",
  "chrome_tabs_remove_timeout",
  "chrome_tabs_query_failed",
  "chrome_tabs_create_failed",
  "chrome_tabs_update_failed",
  "chrome_tabs_get_failed",
  "chrome_tabs_remove_failed",
  "chrome_scripting_execute_timeout",
  "chrome_scripting_execute_failed",
])

const autoRecoverableWaitProblemPrefixes = [
  "deepseek_tab_open_failed",
]

export function humanizeRuntimeReason(reason: string): string {
  return runtimeReasonLabels[reason] ?? "состояние страницы"
}

export function isAutoRecoverableWaitProblemCause(waitProblemCause: string | null | undefined): boolean {
  if (!waitProblemCause) return false
  if (autoRecoverableWaitProblemCauses.has(waitProblemCause)) return true
  return autoRecoverableWaitProblemPrefixes.some((prefix) => waitProblemCause.startsWith(prefix))
}

export function globalBlockerCodeForWaitProblemCause(waitProblemCause: string | null | undefined): GlobalBlockerCode | null {
  if (isAutoRecoverableWaitProblemCause(waitProblemCause)) return null
  if (waitProblemCause === "submit_retry_uncertainty" || waitProblemCause === "response_flow_retry_uncertainty" || waitProblemCause === "submit_evidence_gate_missing_for_sent") return "submit_uncertainty"
  if (waitProblemCause === "hh_captcha") return "hh_captcha"
  if (waitProblemCause === "hh_login" || waitProblemCause === "hh_global_login" || waitProblemCause === "login_gate") return "hh_login"
  if (waitProblemCause === "permission_required"
    || waitProblemCause === "chrome_tabs_api_unavailable"
    || waitProblemCause === "chrome_tabs_query_unavailable"
    || waitProblemCause === "chrome_tabs_create_unavailable"
    || waitProblemCause === "chrome_tabs_update_unavailable"
    || waitProblemCause === "chrome_tabs_get_unavailable"
    || waitProblemCause === "chrome_scripting_api_unavailable") return "missing_permission"
  if (waitProblemCause === "workspace_reconnect_required") return "workspace_lost"
  return null
}

export function globalBlockerCodeForWaitProblemCategory(waitProblemCategory: string | null | undefined): GlobalBlockerCode | null {
  if (waitProblemCategory === "deepseek_rate_limit") return null
  if (waitProblemCategory === "unknown_blocker") return "unresolved_runtime_blocker"
  return null
}

export function globalBlockerCodeForProjection(
  projection: Pick<CockpitRuntimeViewProjection, "identity" | "sessionState" | "waitProblemCategory" | "waitProblemCause">,
): GlobalBlockerCode | null {
  if (!projection.identity?.sessionId) return null
  if (!globalBlockerSessionStates.has(projection.sessionState)) return null
  if (isAutoRecoverableWaitProblemCause(projection.waitProblemCause)) return null
  const waitProblemBlocker = globalBlockerCodeForWaitProblemCause(projection.waitProblemCause)
  if (waitProblemBlocker) return waitProblemBlocker
  const waitProblemCategoryBlocker = globalBlockerCodeForWaitProblemCategory(projection.waitProblemCategory)
  if (waitProblemCategoryBlocker) return waitProblemCategoryBlocker
  switch (projection.sessionState) {
    case "provider_unavailable_wait": return "provider_unavailable"
    case "provider_blocked": return "provider_blocker"
    case "hh_blocked": return "hh_captcha"
    case "workspace_blocked": return "workspace_lost"
    case "permission_blocked": return "missing_permission"
    case "parked_by_blocker": return "provider_blocker"
    default: return null
  }
}

export function shouldOpenGlobalBlockerSurface(
  activeSessionId: string | null,
  surfaceOpen: boolean | null | undefined,
  projection: Pick<CockpitRuntimeViewProjection, "identity" | "sessionState" | "waitProblemCategory" | "waitProblemCause">,
): boolean {
  return Boolean(activeSessionId && surfaceOpen && globalBlockerCodeForProjection(projection))
}

const globalBlockerSessionStates = new Set<CockpitRuntimeViewProjection["sessionState"]>([
  "provider_unavailable_wait",
  "provider_blocked",
  "hh_blocked",
  "workspace_blocked",
  "permission_blocked",
  "parked_by_blocker",
  "failed_with_unresolved_action",
])
