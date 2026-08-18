import { describe, expect, it } from "vitest";
import type { RuntimeState } from "../state/RuntimeState";
import { createInitialRuntimeState } from "../state/RuntimeState";
import { verifyBlockerResolution } from "./verifyBlockerResolution";
import { WAKE_REASON_ID_MAP } from "../contracts/wakeReasons";

const NOW = "2026-08-05T01:45:00.000Z";

function stopped(patch: Partial<RuntimeState> = {}): RuntimeState {
  const base = createInitialRuntimeState("session_verify_blocker");
  return {
    ...base,
    sessionState: "failed_with_unresolved_action",
    queueFreeze: { frozenAt: "2026-08-04T21:00:00.000Z", queueLength: 3, sourceStats: [], excludedCandidates: [] },
    queue: [0, 1, 2].map((index) => ({
      vacancyId: `vacancy_${index}`,
      url: `https://hh.ru/vacancy/${index}`,
      title: `Вакансия ${index}`,
      companyName: "Компания",
    })),
    ...patch,
  } as unknown as RuntimeState;
}

function verify(state: RuntimeState) {
  return verifyBlockerResolution(state, {
    commandId: "verify_blocker_resolution",
    issuedAt: NOW,
    payload: {},
  } as Parameters<typeof verifyBlockerResolution>[1]);
}

describe("проверка блокера", () => {
  it("возвращает в работу остановку, у которой нет записи парковки", () => {
    // Раньше проверка искала запись, не находила и молча возвращала то же
    // состояние: надпись «проверяем» висела бесконечно.
    const next = verify(stopped());

    expect(next.sessionState).toBe("processing");
    expect(next.controlEpoch).toBe(1);
  });

  it("законченную сессию не трогает", () => {
    const done = stopped({ sessionState: "done", queue: [], queueFreeze: undefined });

    expect(verify(done)).toBe(done);
  });

  it("при открытой парковке по-прежнему отмечает условие снятым", () => {
    const parked = stopped({
      sessionState: "hh_blocked",
      parkingResumeLedger: {
        records: [{
          parkingResumeRecordId: "parking_1",
          sessionId: "session_verify_blocker",
          kind: "hh_blocked",
          parkedSessionState: "hh_blocked",
          queueCursor: 0,
          wakeReasonId: WAKE_REASON_ID_MAP.adapterRetryDelay,
          conditionEvidenceRefs: [],
          parkedAt: "2026-08-05T01:00:00.000Z",
          diagnostics: {},
        }],
      },
    } as unknown as Partial<RuntimeState>);

    expect(verify(parked).parkingResumeLedger.records[0]?.verifiedClearAt).toBe(NOW);
  });
});
