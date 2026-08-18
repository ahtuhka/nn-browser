import type { RuntimeCommandEnvelope } from "../contracts/RuntimeCommandEnvelope";
import type { RuntimeState } from "../state/RuntimeState";
import { WAKE_REASON_ID_MAP } from "../contracts/wakeReasons";
import { createInitialRuntimeState } from "../state/RuntimeState";

export type RestartSessionPayload = {
  reason?: string;
};

export function restartSession(state: RuntimeState, command: RuntimeCommandEnvelope<RestartSessionPayload>): RuntimeState {
  if (!canRestart(state.sessionState)) return state;
  return {
    ...createInitialRuntimeState(state.sessionId, command.issuedAt),
    sessionState: "restarted_by_user",
    controlEpoch: state.controlEpoch + 1,
    currentWakeReasonId: WAKE_REASON_ID_MAP.userRestart,
    responseSubmissionHistory: state.responseSubmissionHistory,
  };
}

function canRestart(sessionState: RuntimeState["sessionState"]): boolean {
  return sessionState !== "planned" && sessionState !== "restarted_by_user";
}
