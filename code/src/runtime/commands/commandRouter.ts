import type { RuntimeCommandEnvelope } from "../contracts/RuntimeCommandEnvelope";
import type { RuntimeState } from "../state/RuntimeState";
import { RUNTIME_COMMAND_ID_MAP } from "./runtimeCommandIds";
import { startOrResume } from "./startOrResume";
import { pauseSession } from "./pauseSession";
import { restartSession } from "./restartSession";
import { verifyBlockerResolution } from "./verifyBlockerResolution";
import { reconnectWorkspace } from "./reconnectWorkspace";
import { deleteLocalProductData } from "./deleteLocalProductData";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";

export function routeRuntimeCommand(state: RuntimeState, command: RuntimeCommandEnvelope): RuntimeState {
  switch (command.commandId) {
    case RUNTIME_COMMAND_ID_MAP.startOrResume:
      return startOrResume(state, command as RuntimeCommandEnvelope<import("../contracts/RuntimeCommandEnvelope").StartOrResumePayload>);
    case RUNTIME_COMMAND_ID_MAP.pauseSession:
      return pauseSession(state, command as RuntimeCommandEnvelope<import("./pauseSession").PauseSessionPayload>);
    case RUNTIME_COMMAND_ID_MAP.restartSession:
      return restartSession(state, command as RuntimeCommandEnvelope<import("./restartSession").RestartSessionPayload>);
    case RUNTIME_COMMAND_ID_MAP.verifyBlockerResolution:
      return verifyBlockerResolution(state, command as RuntimeCommandEnvelope<import("./verifyBlockerResolution").VerifyBlockerResolutionPayload>);
    case RUNTIME_COMMAND_ID_MAP.reconnectWorkspace:
      return reconnectWorkspace(state, command as RuntimeCommandEnvelope<import("./reconnectWorkspace").ReconnectWorkspacePayload>);
    case RUNTIME_COMMAND_ID_MAP.deleteLocalProductData:
      return deleteLocalProductData(state, command as RuntimeCommandEnvelope<import("./deleteLocalProductData").DeleteLocalProductDataPayload>);
    default:
      return acknowledge(state, command);
  }
}

function acknowledge(state: RuntimeState, command: RuntimeCommandEnvelope): RuntimeState {
  const eventSeq = state.events.length + 1;
  return { ...state, events: [...state.events, { eventId: `${RUNTIME_EVENT_TYPES.runtimeCommandAcknowledged}_${eventSeq}`, eventSeq, sessionId: state.sessionId, correlationId: state.correlationId, type: RUNTIME_EVENT_TYPES.runtimeCommandAcknowledged, occurredAt: command.issuedAt, payload: { commandId: command.commandId } }] };
}
