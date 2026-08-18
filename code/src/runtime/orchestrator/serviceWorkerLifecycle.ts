import type { WakeReasonId } from "../contracts/wakeReasons";

export type ServiceWorkerLifecycleRecord = {
  serviceWorkerLifecycleRecordId: string;
  wakeReasonId: WakeReasonId;
  observedAt: string;
  diagnostics: Record<string, unknown>;
};

export function createServiceWorkerLifecycleRecord(
  wakeReasonId: WakeReasonId,
  observedAt: string,
  diagnostics: Record<string, unknown> = {},
): ServiceWorkerLifecycleRecord {
  return {
    serviceWorkerLifecycleRecordId: `service_worker_lifecycle_${wakeReasonId}_${observedAt}`,
    wakeReasonId,
    observedAt,
    diagnostics,
  };
}
