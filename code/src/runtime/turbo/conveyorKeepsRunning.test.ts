import { describe, expect, it } from "vitest";
import type { RuntimeState } from "../state/RuntimeState";
import { createInitialRuntimeState } from "../state/RuntimeState";
import type { ParkingResumeKind, ParkingResumeRecord } from "../parking/ParkingResumeRecord";
import { WAKE_REASON_ID_MAP } from "../contracts/wakeReasons";
import { turboQueueInProgress } from "./TurboRuntime";

function parked(kind: ParkingResumeKind): ParkingResumeRecord {
  return {
    parkingResumeRecordId: `parking_${kind}`,
    sessionId: "session_conveyor",
    kind,
    parkedSessionState: "processing",
    queueCursor: 0,
    wakeReasonId: WAKE_REASON_ID_MAP.adapterRetryDelay,
    conditionEvidenceRefs: [],
    parkedAt: "2026-08-04T19:48:13.640Z",
    diagnostics: {},
  };
}

function working(records: ParkingResumeRecord[]): RuntimeState {
  const base = createInitialRuntimeState("session_conveyor");
  return {
    ...base,
    sessionState: "processing",
    mode: "apply",
    sessionSnapshot: { ...base.sessionSnapshot, turboModeEnabled: true },
    queueFreeze: { frozenAt: "2026-08-04T19:00:00.000Z", queueLength: 3 },
    queue: [0, 1, 2].map((index) => ({
      vacancyId: `vacancy_${index}`,
      url: `https://hh.ru/vacancy/${index}`,
      title: `Вакансия ${index}`,
      companyName: "Компания",
    })),
    parkingResumeLedger: { ...base.parkingResumeLedger, records },
  } as unknown as RuntimeState;
}

describe("конвейер не встает от паузы одного потока", () => {
  it("пауза «подожди и повтори» оставляет остальные потоки в работе", () => {
    // Так умерла сессия 04.08: один поток получил adapter_retry_delay в 19:48:13,
    // и планировщик встал с 1427 вакансиями в очереди — при живых аккаунтах.
    expect(turboQueueInProgress(working([parked("adapter_retry_delay")]))).toBe(true);
  });

  it("паузы, при которых работать некому, по-прежнему останавливают конвейер", () => {
    expect(turboQueueInProgress(working([parked("hh_blocked")]))).toBe(false);
    expect(turboQueueInProgress(working([parked("provider_blocked")]))).toBe(false);
    expect(turboQueueInProgress(working([parked("limit_wait")]))).toBe(false);
    expect(turboQueueInProgress(working([parked("scheduled_wait")]))).toBe(false);
    expect(turboQueueInProgress(working([parked("network_wait")]))).toBe(false);
  });

  it("без парковок конвейер работает", () => {
    expect(turboQueueInProgress(working([]))).toBe(true);
  });
});
