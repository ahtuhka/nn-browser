import type { ParkingResumeRecord } from "../parking/ParkingResumeRecord";

const DEFAULT_TRANSIENT_RECOVERY_DELAY_MS = 30_000;

const autoRecoverableReasons = new Set<string>([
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
  "provider_rate_limited_too_frequent",
  "provider_settings_unverified",
  "send_button_disabled",
  "send_button_missing",
  "send_button_unavailable",
  "send_not_ready",
  "send_not_observed",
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
  "runtime_target_not_open",
  "page_agent_timeout",
  "page_agent_renderer_gone",
  "page_agent_renderer_unresponsive",
  "page_agent_destroyed",
  "page_load_timeout",
  "page_script_unavailable",
  "runtime_page_unavailable",
]);

const autoRecoverablePrefixes = [
  "deepseek_tab_open_failed",
  "page_agent_",
  "page_load_",
  "page_script_",
  "runtime_target_",
];

export function isAutoRecoverableRuntimeReason(reason: string | null | undefined): boolean {
  if (!reason) return false;
  if (autoRecoverableReasons.has(reason)) return true;
  if (/^ERR_[A-Z_]+ \(-?\d+\) loading ['"]https?:\/\//u.test(reason)) return true;
  return autoRecoverablePrefixes.some((prefix) => reason.startsWith(prefix));
}

export function autoRecoverableResumeAfter(reason: string | null | undefined, parkedAtIso: string, recoveryAttempt = 1): string | undefined {
  if (!isAutoRecoverableRuntimeReason(reason)) return undefined;
  const parkedAt = Date.parse(parkedAtIso);
  if (!Number.isFinite(parkedAt)) return undefined;
  return new Date(parkedAt + autoRecoverableRecoveryDelayMs(reason, recoveryAttempt)).toISOString();
}

export function autoRecoverableRecoveryDelayMs(reason: string | null | undefined, recoveryAttempt = 1): number {
  if (reason === "provider_rate_limited_too_frequent") {
    const step = Number.isFinite(recoveryAttempt) ? Math.max(0, Math.min(2, Math.trunc(recoveryAttempt) - 1)) : 0;
    return 120_000 * (2 ** step);
  }
  if (reason?.startsWith("deepseek_") || reason === "composer_missing" || reason === "composer_unavailable" || reason?.startsWith("send_")) return 30_000;
  if (reason?.startsWith("hh_content_")) return 45_000;
  if (reason?.startsWith("chrome_")) return 30_000;
  return DEFAULT_TRANSIENT_RECOVERY_DELAY_MS;
}

export function nextProviderRateLimitRecoveryAttempt(
  records: readonly {
    deepSeekSpaceId?: string;
    status: string;
    validatorOutcome?: { reason?: string };
  }[],
  deepSeekSpaceId: string | undefined,
): number {
  let attempt = 1;
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const record = records[index]!;
    if (record.deepSeekSpaceId !== deepSeekSpaceId) continue;
    if (record.status === "accepted") break;
    if (record.validatorOutcome?.reason === "provider_rate_limited_too_frequent") attempt += 1;
  }
  return attempt;
}

export function isHardRuntimeBlockerReason(reason: string | null | undefined): boolean {
  return reason === "login_gate"
    || reason === "account_suspended"
    || reason === "hh_captcha"
    || reason === "hh_global_login"
    || reason === "hh_login"
    || reason === "permission_required"
    || reason === "workspace_reconnect_required"
    || reason === "submit_evidence_gate_missing_for_sent"
    || reason === "submit_retry_uncertainty"
    || reason === "response_flow_retry_uncertainty"
    || reason === "chrome_tabs_api_unavailable"
    || reason === "chrome_tabs_query_unavailable"
    || reason === "chrome_tabs_create_unavailable"
    || reason === "chrome_tabs_update_unavailable"
    || reason === "chrome_tabs_get_unavailable"
    || reason === "chrome_scripting_api_unavailable";
}

export function isAutoResumableParkingRecord(record: ParkingResumeRecord, nowIso: string): boolean {
  if (record.resumeAfter && Date.parse(record.resumeAfter) > Date.parse(nowIso)) return false;
  if (record.kind === "adapter_retry_delay") return true;
  if (record.kind === "network_wait") return true;
  if (record.kind === "provider_unavailable_wait") return true;
  if (record.kind === "scheduled_wait") return true;
  if (record.kind === "limit_wait") return true;
  if (record.kind !== "provider_blocked") return false;
  const reason = typeof record.diagnostics.reason === "string" ? record.diagnostics.reason : undefined;
  return isAutoRecoverableRuntimeReason(reason);
}
