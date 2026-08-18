import type { SessionState } from "../../domain/session/SessionState";
import type { WakeReasonId } from "../contracts/wakeReasons";

export type ParkingResumeKind =
  | "scheduled_wait"
  | "limit_wait"
  | "provider_unavailable_wait"
  | "provider_blocked"
  | "hh_blocked"
  | "workspace_blocked"
  | "permission_blocked"
  | "network_wait"
  | "adapter_retry_delay";

export type ParkingResumeRecord = {
  parkingResumeRecordId: string;
  sessionId: string;
  kind: ParkingResumeKind;
  parkedSessionState: SessionState;
  queueCursor: number;
  wakeReasonId: WakeReasonId;
  conditionEvidenceRefs: string[];
  parkedAt: string;
  resumeAfter?: string;
  verifiedClearAt?: string;
  resumedAt?: string;
  diagnostics: Record<string, unknown>;
};
