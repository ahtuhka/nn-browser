import { describe, expect, it } from "vitest";

import { globalBlockerCodeForProjection, shouldOpenGlobalBlockerSurface } from "../../../interface/src/adapters/runtime-connected/runtimeReasonDisplay";

const sessionIdentity = {
  isStale: false,
  lastEventSeq: 1,
  projectionGeneratedAt: "2026-07-11T00:00:00.000Z",
  runMode: "collect" as const,
  sessionId: "session-1",
  snapshotId: "snapshot-1",
};

describe("runtime global blocker projection", () => {
  it("does not open a blocker for the synthetic no-session startup projection", () => {
    expect(globalBlockerCodeForProjection({
      identity: { ...sessionIdentity, sessionId: null },
      sessionState: "start_blocked",
      waitProblemCategory: "unknown_blocker",
      waitProblemCause: "runtime_projection_unavailable",
    })).toBeNull();
  });

  it("does not show a modal for a start that never began", () => {
    expect(globalBlockerCodeForProjection({
      identity: sessionIdentity,
      sessionState: "start_blocked",
      waitProblemCategory: "unknown_blocker",
      waitProblemCause: undefined,
    })).toBeNull();
  });

  it("keeps real session blockers visible", () => {
    expect(globalBlockerCodeForProjection({
      identity: sessionIdentity,
      sessionState: "failed_with_unresolved_action",
      waitProblemCategory: "unknown_blocker",
      waitProblemCause: undefined,
    })).toBe("unresolved_runtime_blocker");

    expect(globalBlockerCodeForProjection({
      identity: sessionIdentity,
      sessionState: "hh_blocked",
      waitProblemCategory: undefined,
      waitProblemCause: "hh_captcha",
    })).toBe("hh_captcha");
  });

  it("does not reopen a stale blocker after the active session ended", () => {
    const staleProjection = {
      identity: sessionIdentity,
      sessionState: "hh_blocked" as const,
      waitProblemCategory: undefined,
      waitProblemCause: "hh_captcha",
    };

    expect(shouldOpenGlobalBlockerSurface(null, true, staleProjection)).toBe(false);
    expect(shouldOpenGlobalBlockerSurface(sessionIdentity.sessionId, true, staleProjection)).toBe(true);
  });
});
