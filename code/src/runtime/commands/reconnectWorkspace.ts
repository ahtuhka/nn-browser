import type { RuntimeCommandEnvelope } from "../contracts/RuntimeCommandEnvelope";
import type { RuntimeState } from "../state/RuntimeState";
import { WAKE_REASON_ID_MAP } from "../contracts/wakeReasons";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";

export type ReconnectWorkspacePayload = {
  folder?: { name?: string; pathLabel?: string };
};

export function reconnectWorkspace(state: RuntimeState, command: RuntimeCommandEnvelope<ReconnectWorkspacePayload>): RuntimeState {
  const eventSeq = state.events.length + 1;
  const event = {
    eventId: `${RUNTIME_EVENT_TYPES.workspaceReconnected}_${eventSeq}`,
    eventSeq,
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    type: RUNTIME_EVENT_TYPES.workspaceReconnected,
    occurredAt: command.issuedAt,
    payload: {
      commandId: command.commandId,
      folderName: typeof command.payload.folder?.name === "string" ? command.payload.folder.name : undefined,
      pathLabel: typeof command.payload.folder?.pathLabel === "string" ? command.payload.folder.pathLabel : undefined,
    },
  };
  return {
    ...state,
    currentWakeReasonId: WAKE_REASON_ID_MAP.workspaceReconnected,
    events: [...state.events, event],
    sessionState: state.sessionState === "workspace_blocked" || state.sessionState === "permission_blocked" ? "planned" : state.sessionState,
  };
}
