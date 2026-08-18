import type { WakeReasonId } from "../contracts/wakeReasons";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import { decideParkingResume } from "../parking/parkingResumePolicy";
import type { RuntimeState } from "../state/RuntimeState";
import { reduceRuntime } from "../workflow/reducer";

export function runParkingResumeCheck(state: RuntimeState, wakeReasonId: WakeReasonId, checkedAt: string): RuntimeState {
  const decision = decideParkingResume(state, wakeReasonId, checkedAt);
  if (decision.kind === "continue" || decision.kind === "remain_parked") return state;

  if (decision.kind === "resume_from_parking") {
    const event = {
      eventId: `${RUNTIME_EVENT_TYPES.sessionResumed}_${state.events.length + 1}`,
      eventSeq: state.events.length + 1,
      sessionId: state.sessionId,
      correlationId: state.correlationId,
      type: RUNTIME_EVENT_TYPES.sessionResumed,
      occurredAt: checkedAt,
      payload: { parkingResumeRecordId: decision.parkingResumeRecordId, wakeReasonId: decision.wakeReasonId },
    };
    return reduceRuntime({ ...state, currentWakeReasonId: wakeReasonId, events: [...state.events, event] }, event);
  }

  const record = {
    parkingResumeRecordId: `parking_resume_${state.sessionId}_${state.events.length + 1}`,
    sessionId: state.sessionId,
    kind: decision.parkingKind,
    parkedSessionState: state.sessionState,
    queueCursor: state.queueCursor,
    wakeReasonId: decision.wakeReasonId,
    conditionEvidenceRefs: [],
    parkedAt: checkedAt,
    diagnostics: { reasonCode: decision.reasonCode },
  };
  const event = {
    eventId: `${RUNTIME_EVENT_TYPES.sessionParked}_${state.events.length + 1}`,
    eventSeq: state.events.length + 1,
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    type: RUNTIME_EVENT_TYPES.sessionParked,
    occurredAt: checkedAt,
    payload: { record },
  };
  return reduceRuntime({ ...state, currentWakeReasonId: decision.wakeReasonId, events: [...state.events, event] }, event);
}
