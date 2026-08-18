import { describe, expect, it } from "vitest";
import { createInitialRuntimeState } from "../state/RuntimeState";
import type { ParkingResumeKind, ParkingResumeRecord } from "../parking/ParkingResumeRecord";
import { decideParkingResume } from "../parking/parkingResumePolicy";
import { WAKE_REASON_ID_MAP } from "../contracts/wakeReasons";

const PARKED_AT = "2026-08-04T10:00:00.000Z";

function parked(kind: ParkingResumeKind, patch: Partial<ParkingResumeRecord> = {}): ParkingResumeRecord {
  return {
    parkingResumeRecordId: patch.parkingResumeRecordId ?? `parking_${kind}_${patch.parkedAt ?? PARKED_AT}`,
    sessionId: "session_self_retry",
    kind,
    parkedSessionState: "hh_blocked",
    queueCursor: 0,
    wakeReasonId: WAKE_REASON_ID_MAP.adapterRetryDelay,
    conditionEvidenceRefs: [],
    parkedAt: PARKED_AT,
    diagnostics: {},
    ...patch,
  };
}

function stateWith(records: ParkingResumeRecord[]) {
  const base = createInitialRuntimeState("session_self_retry");
  return { ...base, parkingResumeLedger: { ...base.parkingResumeLedger, records } };
}

function decide(records: ParkingResumeRecord[], nowIso: string) {
  return decideParkingResume(stateWith(records), WAKE_REASON_ID_MAP.adapterRetryDelay, nowIso);
}

describe("parking self retry", () => {
  it("keeps a captcha parked for the first half minute instead of hammering the site", () => {
    expect(decide([parked("hh_blocked")], "2026-08-04T10:00:20.000Z")).toMatchObject({ kind: "remain_parked" });
  });

  it("tries the work again by itself once the pause has passed", () => {
    // Раньше остановка из-за капчи ждала человека сколько угодно долго.
    expect(decide([parked("hh_blocked")], "2026-08-04T10:00:31.000Z")).toMatchObject({
      kind: "resume_from_parking",
      parkingResumeRecordId: "parking_hh_blocked_2026-08-04T10:00:00.000Z",
    });
  });

  it("waits longer before each next attempt", () => {
    const firstAttempt = parked("hh_blocked", { parkingResumeRecordId: "first", resumedAt: "2026-08-04T10:00:31.000Z" });
    const second = parked("hh_blocked", { parkingResumeRecordId: "second", parkedAt: "2026-08-04T10:00:35.000Z" });

    expect(decide([firstAttempt, second], "2026-08-04T10:01:10.000Z")).toMatchObject({ kind: "remain_parked" });
    expect(decide([firstAttempt, second], "2026-08-04T10:01:36.000Z")).toMatchObject({ kind: "resume_from_parking" });
  });

  it("stops trying and waits for a human after four attempts in one episode", () => {
    const attempts = [0, 1, 2, 3].map((index) => parked("hh_blocked", {
      parkingResumeRecordId: `attempt_${index}`,
      parkedAt: `2026-08-04T10:0${index}:00.000Z`,
      resumedAt: `2026-08-04T10:0${index}:31.000Z`,
    }));
    const open = parked("hh_blocked", { parkingResumeRecordId: "open", parkedAt: "2026-08-04T10:05:00.000Z" });

    expect(decide([...attempts, open], "2026-08-04T10:30:00.000Z")).toMatchObject({ kind: "remain_parked" });
  });

  it("forgets old attempts so a later obstacle is tried again", () => {
    const oldAttempts = [0, 1, 2, 3].map((index) => parked("hh_blocked", {
      parkingResumeRecordId: `old_${index}`,
      parkedAt: `2026-08-04T08:0${index}:00.000Z`,
      resumedAt: `2026-08-04T08:0${index}:31.000Z`,
    }));
    const open = parked("hh_blocked", { parkingResumeRecordId: "fresh", parkedAt: "2026-08-04T10:00:00.000Z" });

    expect(decide([...oldAttempts, open], "2026-08-04T10:00:31.000Z")).toMatchObject({ kind: "resume_from_parking" });
  });

  it("counts attempts per obstacle, not across different ones", () => {
    const providerAttempts = [0, 1, 2, 3].map((index) => parked("provider_blocked", {
      parkingResumeRecordId: `provider_${index}`,
      parkedAt: `2026-08-04T10:0${index}:00.000Z`,
      resumedAt: `2026-08-04T10:0${index}:31.000Z`,
    }));
    const open = parked("permission_blocked", { parkingResumeRecordId: "permission", parkedAt: "2026-08-04T10:05:00.000Z" });

    expect(decide([...providerAttempts, open], "2026-08-04T10:05:31.000Z")).toMatchObject({ kind: "resume_from_parking" });
  });

  it("still respects a wait that has not expired yet", () => {
    const open = parked("provider_blocked", { resumeAfter: "2026-08-04T10:10:00.000Z" });

    expect(decide([open], "2026-08-04T10:05:00.000Z")).toMatchObject({ kind: "remain_parked" });
    expect(decide([open], "2026-08-04T10:10:01.000Z")).toMatchObject({ kind: "resume_from_parking" });
  });

  it("resumes at once when a human confirmed the obstacle is gone", () => {
    const open = parked("hh_blocked", { verifiedClearAt: "2026-08-04T10:00:05.000Z" });

    expect(decide([open], "2026-08-04T10:00:06.000Z")).toMatchObject({ kind: "resume_from_parking" });
  });
});
