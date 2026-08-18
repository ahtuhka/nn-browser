import { describe, expect, it } from "vitest";
import { deepSeekAccountHealthTransition } from "./deepSeekProviderInterruptionPolicy";

const NOW = "2026-07-13T12:00:00.000Z";

describe("DeepSeek shared account-health policy", () => {
  it.each([
    [{ kind: "local_blocker", reason: "login_gate" }, { state: "login_required", reason: "login_gate", changedAt: NOW }],
    [{ kind: "local_blocker", reason: "provider_blocker" }, { state: "cooldown", reason: "provider_blocker", changedAt: NOW, retryAt: "2026-07-13T13:00:00.000Z" }],
    [{ kind: "local_blocker", reason: "technical_error" }, { state: "cooldown", reason: "technical_error", changedAt: NOW, retryAt: "2026-07-13T13:00:00.000Z" }],
    [{ kind: "local_blocker", reason: "account_suspended", retryAt: "2026-07-23T04:19:00.000Z" }, { state: "cooldown", reason: "account_suspended", changedAt: NOW, retryAt: "2026-07-23T04:19:00.000Z" }],
    [{ kind: "retryable_infrastructure_error", reason: "provider_rate_limited_too_frequent" }, { state: "cooldown", reason: "provider_rate_limited_too_frequent", changedAt: NOW, retryAt: "2026-07-13T12:02:00.000Z" }],
    [{ kind: "retryable_infrastructure_error", reason: "fresh_chat_not_ready_after_new_chat" }, { state: "cooldown", reason: "fresh_chat_unavailable", changedAt: NOW, retryAt: "2026-07-13T12:10:00.000Z" }],
  ] as const)("persists account-specific provider failures", (failure, expected) => {
    expect(deepSeekAccountHealthTransition(failure, NOW)).toEqual(expected);
  });

  it.each([
    { kind: "retryable_infrastructure_error", reason: "generation_in_progress" },
    { kind: "timeout", operation: "submit" },
    { kind: "provider_or_runtime_error", reason: "page_agent_timeout" },
    { kind: "local_blocker", reason: "provider_settings_unverified" },
    { kind: "invalid_command", reason: "answer_unbound" },
  ])("does not damage account health for browser, busy, prompt, or parser failures", (failure) => {
    expect(deepSeekAccountHealthTransition(failure, NOW)).toBeNull();
  });

  it("records a successful account without inventing a cooldown", () => {
    expect(deepSeekAccountHealthTransition({ kind: "success" }, NOW)).toEqual({ state: "ready", changedAt: NOW, lastReadyAt: NOW });
  });
});
