import { describe, expect, it } from "vitest";

import { RUNTIME_COMMAND_ID_MAP } from "../commands/runtimeCommandIds";
import { restartSession } from "../commands/restartSession";
import { startOrResume } from "../commands/startOrResume";
import { createDeepSeekSpacePool, quarantineDeepSeekSpace } from "../deepseek-space-pool/DeepSeekSpacePool";
import { createInitialRuntimeState } from "../state/RuntimeState";
import { WAKE_REASON_ID_MAP } from "../contracts/wakeReasons";

const STARTED_AT = "2026-07-13T09:00:00.000Z";
const RESET_AT = "2026-07-13T10:00:00.000Z";

describe("session controls", () => {
  it("resets all current-session truth without starting another run", () => {
    const initial = createInitialRuntimeState("session_reset", STARTED_AT);
    const dirty = {
      ...initial,
      sessionState: "processing" as const,
      controlEpoch: 7,
      events: [{ type: "SessionStarted" }] as never,
      queue: [{ vacancyId: "vacancy_1" }] as never,
      queueCursor: 1,
      durableUnits: [{ durableUnitId: "unit_1" }] as never,
      responseLedger: { ...initial.responseLedger, records: [{}] } as never,
      marketLedger: { ...initial.marketLedger, records: [{}] } as never,
      journalLedger: { ...initial.journalLedger, records: [{}] } as never,
      finalReportState: { status: "ready" } as never,
    };

    const reset = restartSession(dirty, {
      commandId: RUNTIME_COMMAND_ID_MAP.restartSession,
      commandInstanceId: "reset_1",
      sessionId: dirty.sessionId,
      issuedAt: RESET_AT,
      payload: { reason: "user_requested_reset" },
    });

    expect(reset).toEqual({
      ...createInitialRuntimeState(dirty.sessionId, RESET_AT),
      sessionState: "restarted_by_user",
      controlEpoch: 8,
      currentWakeReasonId: WAKE_REASON_ID_MAP.userRestart,
      responseSubmissionHistory: dirty.responseSubmissionHistory,
    });
  });

  it("resumes the same DeepSeek pool without reviving quarantined accounts", () => {
    const pool = quarantineDeepSeekSpace(
      createDeepSeekSpacePool(["deepseek_1", "deepseek_2"]),
      "deepseek_1",
      "login_required",
      STARTED_AT,
      "login_required",
    );
    const paused = { ...createInitialRuntimeState("session_resume", STARTED_AT), sessionState: "paused_by_user" as const, deepSeekSpacePool: pool };

    const resumed = startOrResume(paused, {
      commandId: RUNTIME_COMMAND_ID_MAP.startOrResume,
      commandInstanceId: "resume_1",
      sessionId: paused.sessionId,
      issuedAt: RESET_AT,
      payload: {},
    });

    expect(resumed.sessionState).toBe("collecting");
    expect(resumed.deepSeekSpacePool).toEqual(pool);
  });
});
