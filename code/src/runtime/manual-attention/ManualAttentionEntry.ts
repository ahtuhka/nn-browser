export type ManualAttentionKind =
  | "manual_response"
  | "manually_sendable"
  | "blocker_action_required"
  | "workspace_reconnect_required"
  | "permission_required";

export type ManualAttentionEntry = {
  manualAttentionEntryId: string;
  sessionId: string;
  vacancyId?: string;
  kind: ManualAttentionKind;
  reasonCode: string;
  manualResponseContext?: string;
  evidenceRefs: string[];
  createdAt: string;
  resolvedAt?: string;
  resolution?: "resolved_by_user" | "superseded_by_runtime" | "abandoned_by_restart";
};
