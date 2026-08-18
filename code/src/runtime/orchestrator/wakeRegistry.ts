import type { WakeReasonId } from "../contracts/wakeReasons";

export type WakeRegistryRecord = {
  wakeReasonId: WakeReasonId;
  receivedAt: string;
  sessionId?: string;
  diagnostics?: Record<string, unknown>;
};

export function createWakeRegistryRecord(wakeReasonId: WakeReasonId, receivedAt: string, sessionId?: string): WakeRegistryRecord {
  return { wakeReasonId, receivedAt, sessionId };
}
