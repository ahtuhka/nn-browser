import type { WorkspaceStatus } from "../../domain/workspace/WorkspaceStatus";
import type { PolicyGuardDecision } from "../contracts/PolicyGuardDecision";

export function evaluateWorkspaceArtifactWritePolicy(input: {
  workspaceStatus: WorkspaceStatus;
  operation: "service_artifact_write" | "explicit_export_download";
  now: string;
}): PolicyGuardDecision {
  if (input.operation === "explicit_export_download") {
    return {
      guardName: "workspace_artifact_policy",
      decision: "allow",
      reasonCode: "explicit_export_download_uses_browser_download_flow",
      evidenceRefs: [],
      createdAt: input.now,
    };
  }

  if (input.workspaceStatus.status === "connected") {
    return {
      guardName: "workspace_artifact_policy",
      decision: "allow",
      reasonCode: "workspace_connected",
      evidenceRefs: [],
      createdAt: input.now,
    };
  }

  return {
    guardName: "workspace_artifact_policy",
    decision: "deny",
    reasonCode: "workspace_blocked",
    evidenceRefs: [],
    createdAt: input.now,
  };
}
