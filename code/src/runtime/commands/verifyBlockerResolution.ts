import type { RuntimeCommandEnvelope } from "../contracts/RuntimeCommandEnvelope";
import type { RuntimeState } from "../state/RuntimeState";
import { findOpenParkingResumeRecord, markParkingConditionVerifiedClear } from "../parking/ParkingResumeLedger";
import { sessionUnfinished } from "../session/sessionUnfinished";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import { reduceRuntime } from "../workflow/reducer";

export type VerifyBlockerResolutionPayload = {
  parkingResumeRecordId?: string;
  evidenceRefs?: string[];
};

export function verifyBlockerResolution(
  state: RuntimeState,
  command: RuntimeCommandEnvelope<VerifyBlockerResolutionPayload>,
): RuntimeState {
  const parkingResumeRecordId = command.payload.parkingResumeRecordId ?? findOpenParkingResumeRecord(state.parkingResumeLedger)?.parkingResumeRecordId;
  if (!parkingResumeRecordId) return resumeStoppedWork(state, command);
  return {
    ...state,
    parkingResumeLedger: markParkingConditionVerifiedClear(
      state.parkingResumeLedger,
      parkingResumeRecordId,
      command.issuedAt,
    ),
  };
}

/*
  Остановка без записи парковки: снимать было нечего. Проверка искала запись,
  не находила и молча возвращала то же состояние — и надпись «проверяем» висела
  бесконечно, сколько бы раз ее ни повторяли, вручную или сами.

  Если работа не доделана, проверка возвращает сессию в работу: попытка и есть
  проверка. Не получится — работа остановится снова и скажет почему, но это
  будет свежий ответ, а не бесконечное ожидание.
*/
function resumeStoppedWork(state: RuntimeState, command: RuntimeCommandEnvelope<VerifyBlockerResolutionPayload>): RuntimeState {
  if (!sessionUnfinished(state)) return state;
  const event = {
    eventId: `${RUNTIME_EVENT_TYPES.sessionResumed}_${state.events.length + 1}`,
    eventSeq: state.events.length + 1,
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    type: RUNTIME_EVENT_TYPES.sessionResumed,
    occurredAt: command.issuedAt,
    payload: { reason: "blocker_verification_resume" },
  };
  const next = reduceRuntime({ ...state, events: [...state.events, event] }, event);
  return { ...next, controlEpoch: state.controlEpoch + 1 };
}
