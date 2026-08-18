import { describe, expect, it } from "vitest";
import { WAKE_REASON_ID_MAP } from "../contracts/wakeReasons";
import type { ParkingResumeRecord } from "../parking/ParkingResumeRecord";
import { decideParkingResume } from "../parking/parkingResumePolicy";
import {
  autoRecoverableRecoveryDelayMs,
  autoRecoverableResumeAfter,
  isAutoRecoverableRuntimeReason,
  nextProviderRateLimitRecoveryAttempt,
} from "../recovery/runtimeRecoveryPolicy";
import { createInitialRuntimeState } from "../state/RuntimeState";

describe("parking resume policy", () => {
  it("auto-resumes transient adapter retry parking without manual verification", () => {
    const state = parkedState({ kind: "adapter_retry_delay", diagnostics: { reason: "hh_content_bridge_timeout" } });

    expect(decideParkingResume(state, WAKE_REASON_ID_MAP.adapterRetryDelay, "2026-01-01T00:01:00.000Z")).toMatchObject({
      kind: "resume_from_parking",
      parkingResumeRecordId: "parking_test",
    });
  });

  it("auto-resumes provider rate-limit parking without manual verification", () => {
    const state = parkedState({ kind: "provider_blocked", diagnostics: { reason: "provider_rate_limited_too_frequent" } });

    expect(decideParkingResume(state, WAKE_REASON_ID_MAP.providerWaitContinue, "2026-01-01T00:01:00.000Z")).toMatchObject({
      kind: "resume_from_parking",
      parkingResumeRecordId: "parking_test",
    });
  });

  it("keeps auto-recoverable parking asleep until resumeAfter", () => {
    const state = parkedState({
      kind: "provider_blocked",
      diagnostics: { reason: "provider_rate_limited_too_frequent" },
      resumeAfter: autoRecoverableResumeAfter("provider_rate_limited_too_frequent", "2026-01-01T00:00:00.000Z"),
    });

    expect(decideParkingResume(state, WAKE_REASON_ID_MAP.providerWaitContinue, "2026-01-01T00:01:00.000Z")).toMatchObject({
      kind: "remain_parked",
      parkingResumeRecordId: "parking_test",
    });
    expect(decideParkingResume(state, WAKE_REASON_ID_MAP.providerWaitContinue, "2026-01-01T00:02:00.000Z")).toMatchObject({
      kind: "resume_from_parking",
      parkingResumeRecordId: "parking_test",
    });
  });

  it("backs off per DeepSeek Space and resets the strike after success", () => {
    const attempts = [
      { deepSeekSpaceId: "deepseek-a", status: "provider_health_observed", validatorOutcome: { reason: "provider_rate_limited_too_frequent" } },
      { deepSeekSpaceId: "deepseek-b", status: "provider_health_observed", validatorOutcome: { reason: "provider_rate_limited_too_frequent" } },
      { deepSeekSpaceId: "deepseek-a", status: "provider_health_observed", validatorOutcome: { reason: "provider_rate_limited_too_frequent" } },
    ];

    expect(nextProviderRateLimitRecoveryAttempt(attempts, "deepseek-a")).toBe(3);
    expect(nextProviderRateLimitRecoveryAttempt(attempts, "deepseek-b")).toBe(2);
    expect(autoRecoverableRecoveryDelayMs("provider_rate_limited_too_frequent", 1)).toBe(120_000);
    expect(autoRecoverableRecoveryDelayMs("provider_rate_limited_too_frequent", 2)).toBe(240_000);
    expect(autoRecoverableRecoveryDelayMs("provider_rate_limited_too_frequent", 3)).toBe(480_000);
    expect(autoRecoverableRecoveryDelayMs("provider_rate_limited_too_frequent", 4)).toBe(480_000);

    const afterSuccess = [
      ...attempts,
      { deepSeekSpaceId: "deepseek-a", status: "accepted" },
      { deepSeekSpaceId: "deepseek-a", status: "provider_health_observed", validatorOutcome: { reason: "provider_rate_limited_too_frequent" } },
    ];
    expect(nextProviderRateLimitRecoveryAttempt(afterSuccess, "deepseek-a")).toBe(2);
  });

  it("holds a provider verification gate only until the first pause has passed", () => {
    const state = parkedState({ kind: "provider_blocked", diagnostics: { reason: "provider_blocker" } });

    // Сразу дёргать провайдера незачем, а через полминуты стоит попробовать самому:
    // попытка открывает свежую вкладку и делает обычную работу.
    expect(decideParkingResume(state, WAKE_REASON_ID_MAP.providerWaitContinue, "2026-01-01T00:00:20.000Z")).toMatchObject({
      kind: "remain_parked",
      parkingResumeRecordId: "parking_test",
    });
    expect(decideParkingResume(state, WAKE_REASON_ID_MAP.providerWaitContinue, "2026-01-01T00:01:00.000Z")).toMatchObject({
      kind: "resume_from_parking",
      parkingResumeRecordId: "parking_test",
    });
  });

  it("retries a provider login gate too, and waits for a human only after the attempts run out", () => {
    const state = parkedState({ kind: "provider_blocked", diagnostics: { reason: "login_gate" } });

    expect(decideParkingResume(state, WAKE_REASON_ID_MAP.providerWaitContinue, "2026-01-01T00:01:00.000Z")).toMatchObject({
      kind: "resume_from_parking",
      parkingResumeRecordId: "parking_test",
    });

    const exhausted = {
      ...state,
      parkingResumeLedger: {
        ...state.parkingResumeLedger,
        records: [
          ...[0, 1, 2, 3].map((index) => ({
            ...state.parkingResumeLedger.records[0]!,
            parkingResumeRecordId: `attempt_${index}`,
            parkedAt: `2026-01-01T00:0${index}:00.000Z`,
            resumedAt: `2026-01-01T00:0${index}:40.000Z`,
          })),
          ...state.parkingResumeLedger.records,
        ],
      },
    };

    expect(decideParkingResume(exhausted, WAKE_REASON_ID_MAP.providerWaitContinue, "2026-01-01T00:10:00.000Z")).toMatchObject({
      kind: "remain_parked",
    });
  });

  it("does not treat missing Chrome extension APIs as transient timeouts", () => {
    expect(isAutoRecoverableRuntimeReason("chrome_tabs_query_timeout")).toBe(true);
    for (const reason of [
      "runtime_target_not_open",
      "page_agent_timeout",
      "page_agent_renderer_gone",
      "page_load_timeout",
      "send_not_ready",
      "send_not_observed",
      "ERR_FAILED (-2) loading 'https://hh.ru/vacancy/1'",
    ]) expect(isAutoRecoverableRuntimeReason(reason)).toBe(true);
    expect(isAutoRecoverableRuntimeReason("chrome_tabs_api_unavailable")).toBe(false);
    expect(isAutoRecoverableRuntimeReason("chrome_scripting_api_unavailable")).toBe(false);
  });
});

function parkedState(patch: Pick<ParkingResumeRecord, "kind" | "diagnostics"> & Pick<Partial<ParkingResumeRecord>, "resumeAfter">) {
  const base = createInitialRuntimeState("session_parking_policy", "2026-01-01T00:00:00.000Z");
  const parkedSessionState: ParkingResumeRecord["parkedSessionState"] = patch.kind === "provider_blocked" ? "provider_blocked" : "processing";
  const record: ParkingResumeRecord = {
    parkingResumeRecordId: "parking_test",
    sessionId: base.sessionId,
    kind: patch.kind,
    parkedSessionState,
    queueCursor: 0,
    wakeReasonId: patch.kind === "provider_blocked" ? WAKE_REASON_ID_MAP.providerWaitContinue : WAKE_REASON_ID_MAP.adapterRetryDelay,
    conditionEvidenceRefs: [],
    parkedAt: "2026-01-01T00:00:00.000Z",
    resumeAfter: patch.resumeAfter,
    diagnostics: patch.diagnostics,
  };
  return {
    ...base,
    sessionState: patch.kind === "provider_blocked" ? "provider_blocked" as const : "processing" as const,
    parkingResumeLedger: {
      records: [record],
    },
  };
}
