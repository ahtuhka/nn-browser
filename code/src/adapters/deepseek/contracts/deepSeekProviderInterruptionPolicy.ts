import type { ProviderHealthObservationRecord } from "../../../domain/blockers/ProviderHealthObservationRecord";

export const DEEPSEEK_PROVIDER_INTERRUPTION_REASONS = {
  composerUnavailable: "composer_unavailable",
  composerMissing: "composer_missing",
  documentUnavailable: "deepseek_document_unavailable",
  waitForBoundAnswer: "deepseek_wait_for_bound_answer",
  freshChatUnavailable: "fresh_chat_unavailable",
  freshChatNotReadyAfterNewChat: "fresh_chat_not_ready_after_new_chat",
  generationInProgress: "generation_in_progress",
  providerBusyInstantAvailable: "provider_busy_instant_available",
  providerRateLimitedTooFrequent: "provider_rate_limited_too_frequent",
  sendButtonDisabled: "send_button_disabled",
  sendButtonMissing: "send_button_missing",
  sendButtonUnavailable: "send_button_unavailable",
} as const;

const recoverableProviderInterruptionReasons = new Set<string>([
  DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.composerUnavailable,
  DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.composerMissing,
  DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.documentUnavailable,
  DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.waitForBoundAnswer,
  DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.freshChatUnavailable,
  DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.freshChatNotReadyAfterNewChat,
  DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.generationInProgress,
  DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.sendButtonDisabled,
  DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.sendButtonMissing,
  DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.sendButtonUnavailable,
  "send_not_observed",
]);

const immediateParkingReasons = new Set<string>([
  DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.providerRateLimitedTooFrequent,
]);

export type DeepSeekAdapterFailureShape = {
  kind: string;
  reason?: string;
  blockerClass?: string;
  retryAt?: string;
};

export type DeepSeekAccountHealthTransition = {
  state: "ready" | "login_required" | "cooldown";
  reason?: string;
  changedAt: string;
  retryAt?: string;
  lastReadyAt?: string;
};

export function deepSeekAccountHealthTransition(
  result: DeepSeekAdapterFailureShape,
  changedAt: string,
): DeepSeekAccountHealthTransition | null {
  if (result.kind === "success") return { state: "ready", changedAt, lastReadyAt: changedAt };
  if (result.kind === "local_blocker" && result.reason === "login_gate") return { state: "login_required", reason: "login_gate", changedAt };
  if (result.kind === "local_blocker" && result.reason === "account_suspended") {
    const retryAt = Date.parse(result.retryAt ?? "");
    return Number.isFinite(retryAt) && retryAt > Date.parse(changedAt)
      ? { state: "cooldown", reason: "account_suspended", changedAt, retryAt: new Date(retryAt).toISOString() }
      : cooldown("account_suspended", changedAt, 60 * 60_000);
  }
  if (result.kind === "local_blocker" && (result.reason === "provider_blocker" || result.reason === "technical_error")) {
    return cooldown(result.reason, changedAt, 60 * 60_000);
  }
  if (result.kind === "retryable_infrastructure_error" && result.reason === DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.providerRateLimitedTooFrequent) {
    return cooldown(DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.providerRateLimitedTooFrequent, changedAt, 2 * 60_000);
  }
  if (result.kind === "retryable_infrastructure_error" && result.reason === DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.freshChatNotReadyAfterNewChat) {
    return cooldown("fresh_chat_unavailable", changedAt, 10 * 60_000);
  }
  return null;
}

function cooldown(reason: string, changedAt: string, durationMs: number): DeepSeekAccountHealthTransition {
  return { state: "cooldown", reason, changedAt, retryAt: new Date(Date.parse(changedAt) + durationMs).toISOString() };
}

export function isDeepSeekProviderRateLimitReason(reason: string): boolean {
  return reason === DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.providerRateLimitedTooFrequent;
}

export function isDeepSeekProviderBusyInstantReason(reason: string): boolean {
  return reason === DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.providerBusyInstantAvailable;
}

export function isRecoverableDeepSeekProviderInterruptionReason(reason: string): boolean {
  return recoverableProviderInterruptionReasons.has(reason);
}

export function shouldParkDeepSeekProviderInterruptionImmediately(reason: string): boolean {
  return immediateParkingReasons.has(reason);
}

export function providerHealthStatusForDeepSeekAdapterFailure(
  failure: DeepSeekAdapterFailureShape,
  adapterFailureReason: string,
): ProviderHealthObservationRecord["status"] | null {
  if (failure.kind === "local_blocker" && failure.reason === "login_gate") return "provider_blocked";
  if (failure.kind === "local_blocker" && failure.reason === "account_suspended") return "provider_blocked";
  if (failure.kind === "local_blocker" && failure.reason === "provider_blocker") return "provider_blocked";
  if (failure.kind === "local_blocker" && failure.reason === "provider_settings_unverified") return "provider_unavailable";
  if (failure.kind === "local_blocker" && failure.reason === "technical_error") return "provider_unavailable";
  if (failure.kind === "retryable_infrastructure_error" && isDeepSeekProviderBusyInstantReason(failure.reason ?? "")) return "provider_blocked";
  if (failure.kind === "retryable_infrastructure_error" && isDeepSeekProviderRateLimitReason(failure.reason ?? "")) return "degraded";
  if ((failure.kind === "retryable_infrastructure_error" || failure.kind === "timeout") && isRecoverableDeepSeekProviderInterruptionReason(adapterFailureReason)) return "provider_unavailable";
  if (failure.kind === "global_blocker_candidate" && (failure.blockerClass ?? "").includes("provider")) return "provider_blocked";
  if (failure.kind === "provider_or_runtime_error") return "provider_unavailable";
  return null;
}
