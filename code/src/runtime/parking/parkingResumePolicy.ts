import type { RuntimeState } from "../state/RuntimeState";
import type { ParkingResumeKind, ParkingResumeRecord } from "./ParkingResumeRecord";
import { WAKE_REASON_ID_MAP, type WakeReasonId } from "../contracts/wakeReasons";
import { isAutoResumableParkingRecord } from "../recovery/runtimeRecoveryPolicy";

export type ParkingResumeDecision =
  | { kind: "continue" }
  | { kind: "park"; parkingKind: ParkingResumeKind; wakeReasonId: WakeReasonId; reasonCode: string }
  | { kind: "resume_from_parking"; parkingResumeRecordId: string; wakeReasonId: WakeReasonId }
  | { kind: "remain_parked"; parkingResumeRecordId: string; reasonCode: string };

/*
  Остановка — не приговор, а повод попробовать ещё раз. Капча, экран входа или
  потерянное разрешение раньше держали сессию до тех пор, пока человек не нажмёт
  проверку, — даже если препятствие исчезло через минуту само.

  Теперь такая остановка через паузу пробуется заново: попытка сама и есть
  проверка, потому что она открывает свежую рабочую вкладку и делает обычную
  работу. Если препятствие на месте, работа паркуется снова и следующая попытка
  ждёт дольше. Исчерпав их, сессия остаётся стоять и ждёт человека — как раньше.
*/
const SELF_RETRY_FIRST_DELAY_MS = 30_000;
const SELF_RETRY_LIMIT = 4;
const SELF_RETRY_EPISODE_WINDOW_MS = 30 * 60_000;

export function selfRetryDelayMs(attempt: number): number {
  return SELF_RETRY_FIRST_DELAY_MS * 2 ** Math.min(Math.max(attempt, 0), 2);
}

export function countRecentSelfRetries(state: RuntimeState, kind: ParkingResumeKind, nowIso: string): number {
  const now = Date.parse(nowIso);
  return state.parkingResumeLedger.records.filter((record) => record.kind === kind
    && record.resumedAt !== undefined
    && record.verifiedClearAt === undefined
    && now - Date.parse(record.parkedAt) <= SELF_RETRY_EPISODE_WINDOW_MS).length;
}

export function shouldSelfRetryParking(state: RuntimeState, record: ParkingResumeRecord, nowIso: string): boolean {
  const now = Date.parse(nowIso);
  if (!Number.isFinite(now)) return false;
  if (record.resumeAfter && Date.parse(record.resumeAfter) > now) return false;
  const attempt = countRecentSelfRetries(state, record.kind, nowIso);
  if (attempt >= SELF_RETRY_LIMIT) return false;
  return now - Date.parse(record.parkedAt) >= selfRetryDelayMs(attempt);
}

export function decideParkingResume(state: RuntimeState, wakeReasonId: WakeReasonId, nowIso = new Date().toISOString()): ParkingResumeDecision {
  const openParking = state.parkingResumeLedger.records.find((record) => !record.resumedAt);
  if (openParking && openParking.verifiedClearAt) {
    return { kind: "resume_from_parking", parkingResumeRecordId: openParking.parkingResumeRecordId, wakeReasonId };
  }
  if (openParking && isAutoResumableParkingRecord(openParking, nowIso)) {
    return { kind: "resume_from_parking", parkingResumeRecordId: openParking.parkingResumeRecordId, wakeReasonId };
  }
  if (openParking && shouldSelfRetryParking(state, openParking, nowIso)) {
    return { kind: "resume_from_parking", parkingResumeRecordId: openParking.parkingResumeRecordId, wakeReasonId };
  }
  if (openParking) {
    return { kind: "remain_parked", parkingResumeRecordId: openParking.parkingResumeRecordId, reasonCode: openParking.kind };
  }
  if (state.sessionState === "scheduled_wait") return { kind: "park", parkingKind: "scheduled_wait", wakeReasonId: WAKE_REASON_ID_MAP.scheduleWindowOpen, reasonCode: "schedule_wait" };
  if (state.sessionState === "limit_wait") return { kind: "park", parkingKind: "limit_wait", wakeReasonId: WAKE_REASON_ID_MAP.limitWindowClear, reasonCode: "limit_wait" };
  if (state.sessionState === "provider_unavailable_wait") return { kind: "park", parkingKind: "provider_unavailable_wait", wakeReasonId: WAKE_REASON_ID_MAP.providerWaitContinue, reasonCode: "deepseek_blocked" };
  if (state.sessionState === "provider_blocked") return { kind: "park", parkingKind: "provider_blocked", wakeReasonId: WAKE_REASON_ID_MAP.providerWaitContinue, reasonCode: "deepseek_blocked" };
  if (state.sessionState === "hh_blocked") return { kind: "park", parkingKind: "hh_blocked", wakeReasonId: WAKE_REASON_ID_MAP.adapterRetryDelay, reasonCode: "hh_access_blocked" };
  if (state.sessionState === "workspace_blocked") return { kind: "park", parkingKind: "workspace_blocked", wakeReasonId: WAKE_REASON_ID_MAP.sidepanelReconnect, reasonCode: "workspace_reconnect_required" };
  if (state.sessionState === "permission_blocked") return { kind: "park", parkingKind: "permission_blocked", wakeReasonId: WAKE_REASON_ID_MAP.sidepanelReconnect, reasonCode: "permission_required" };
  if (state.sessionState === "network_wait") return { kind: "park", parkingKind: "network_wait", wakeReasonId: WAKE_REASON_ID_MAP.adapterRetryDelay, reasonCode: "network_wait" };
  return { kind: "continue" };
}
