export type WorkspaceStatus = {
  status: "not_selected" | "connected" | "reconnect_required" | "permission_blocked" | "write_failed";
  lastSuccessfulWriteAt?: string;
  blockerReason?: string;
};
