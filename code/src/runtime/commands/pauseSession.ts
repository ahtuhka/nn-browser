import type { RuntimeCommandEnvelope } from "../contracts/RuntimeCommandEnvelope";
import type { RuntimeState } from "../state/RuntimeState";
import { WAKE_REASON_ID_MAP } from "../contracts/wakeReasons";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import { reduceRuntime } from "../workflow/reducer";

export type PauseSessionPayload = {
  reason?: string;
};

export function pauseSession(state: RuntimeState, command: RuntimeCommandEnvelope<PauseSessionPayload>): RuntimeState {
  if (!canPause(state.sessionState)) return state;
  const event = {
    eventId: `${RUNTIME_EVENT_TYPES.sessionPaused}_${state.events.length + 1}`,
    eventSeq: state.events.length + 1,
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    type: RUNTIME_EVENT_TYPES.sessionPaused,
    occurredAt: command.issuedAt,
    payload: command.payload,
  };
  const next = reduceRuntime({ ...state, currentWakeReasonId: WAKE_REASON_ID_MAP.userPause, events: [...state.events, event] }, event);
  return { ...next, controlEpoch: state.controlEpoch + 1 };
}

/*
  Остановленную работу тоже можно поставить на паузу — это ровно то, чем она и
  является: ожидание человека. Раньше этого состояния тут не было, и закрытие
  браузера не могло перевести сессию в продолжаемое состояние: поднималась
  только эпоха, а сессия оставалась остановленной и встречала при следующем
  запуске окном «NN не может продолжить».
*/
function canPause(sessionState: RuntimeState["sessionState"]): boolean {
  return sessionState === "failed_with_unresolved_action"
    || sessionState === "checking_resumes"
    || sessionState === "collecting"
    || sessionState === "processing"
    || sessionState === "scheduled_wait"
    || sessionState === "limit_wait"
    || sessionState === "network_wait"
    || sessionState === "provider_unavailable_wait"
    || sessionState === "provider_blocked"
    || sessionState === "hh_blocked"
    || sessionState === "workspace_blocked"
    || sessionState === "permission_blocked"
    || sessionState === "parked_by_blocker";
}
