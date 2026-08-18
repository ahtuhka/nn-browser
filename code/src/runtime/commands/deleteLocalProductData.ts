import { createAcceptanceEvidenceIndex } from "../artifacts/AcceptanceEvidenceIndex";
import { createWorkspaceArtifactIndex } from "../artifacts/WorkspaceArtifactIndex";
import { createBridgeJobLedger } from "../bridge/BridgeJobLedger";
import type { RuntimeCommandEnvelope } from "../contracts/RuntimeCommandEnvelope";
import { WAKE_REASON_ID_MAP } from "../contracts/wakeReasons";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import { createJournalLedger } from "../ledgers/JournalLedger";
import { createMarketLedger } from "../ledgers/MarketLedger";
import { createResponseLedger } from "../ledgers/ResponseLedger";
import { createManualAttentionQueue } from "../manual-attention/ManualAttentionQueue";
import { createParkingResumeLedger } from "../parking/ParkingResumeLedger";
import { createResponseSafetyLedger } from "../response-safety/ResponseSafetyLedger";
import { createInitialRuntimeState, type RuntimeState } from "../state/RuntimeState";

export type DeleteLocalProductDataScope = "settings" | "session_artifacts" | "all_local_product_data";

export type DeleteLocalProductDataPayload = {
  scope?: DeleteLocalProductDataScope;
};

const scopes = new Set<DeleteLocalProductDataScope>(["settings", "session_artifacts", "all_local_product_data"]);

export function deleteLocalProductData(state: RuntimeState, command: RuntimeCommandEnvelope<DeleteLocalProductDataPayload>): RuntimeState {
  const scope = command.payload.scope;
  if (!scope || !scopes.has(scope)) return blockInvalidScope(state, command);

  const eventSeq = state.events.length + 1;
  const event = {
    eventId: `${RUNTIME_EVENT_TYPES.localProductDataDeleted}_${eventSeq}`,
    eventSeq,
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    type: RUNTIME_EVENT_TYPES.localProductDataDeleted,
    occurredAt: command.issuedAt,
    payload: { commandId: command.commandId, scope, physicalFileDeletion: false },
  };

  if (scope === "settings") return { ...state, currentWakeReasonId: WAKE_REASON_ID_MAP.settingsDeleted, events: [...state.events, event] };

  if (scope === "all_local_product_data") {
    return {
      ...createInitialRuntimeState(state.sessionId, command.issuedAt),
      currentWakeReasonId: WAKE_REASON_ID_MAP.localProductDataDeleted,
      events: [event],
    };
  }

  return {
    ...state,
    activeVacancyUnit: undefined,
    acceptanceEvidenceIndex: createAcceptanceEvidenceIndex(),
    bridgeJobLedger: createBridgeJobLedger(),
    currentVacancy: undefined,
    currentCompanyContext: undefined,
    currentWakeReasonId: WAKE_REASON_ID_MAP.sessionArtifactsDeleted,
    events: [...state.events, event],
    hhConveyorViolation: undefined,
    hhQueueCandidates: undefined,
    hhSourceCollection: undefined,
    queue: [],
    queueCursor: 0,
    queueFreeze: undefined,
    journalLedger: createJournalLedger(state.sessionId),
    manualAttentionQueue: createManualAttentionQueue(),
    marketLedger: createMarketLedger(state.sessionId),
    parkingResumeLedger: createParkingResumeLedger(),
    plannedActions: [],
    responseLedger: createResponseLedger(state.sessionId),
    responseSafetyLedger: createResponseSafetyLedger(),
    sessionState: "planned",
    sourceBatch: undefined,
    workspaceArtifactIndex: createWorkspaceArtifactIndex(),
  };
}

function blockInvalidScope(state: RuntimeState, command: RuntimeCommandEnvelope<DeleteLocalProductDataPayload>): RuntimeState {
  const eventSeq = state.events.length + 1;
  return {
    ...state,
    events: [...state.events, {
      eventId: `${RUNTIME_EVENT_TYPES.runtimeBlocked}_${eventSeq}`,
      eventSeq,
      sessionId: state.sessionId,
      correlationId: state.correlationId,
      type: RUNTIME_EVENT_TYPES.runtimeBlocked,
      occurredAt: command.issuedAt,
      payload: { commandId: command.commandId, reason: "delete_scope_missing_or_invalid", scope: command.payload.scope ?? null },
    }],
    sessionState: "failed_with_unresolved_action",
  };
}
