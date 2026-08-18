import type { WorkspaceArtifactIndex, WorkspaceArtifactIndexRecord } from "../artifacts/WorkspaceArtifactIndex";
import { appendWorkspaceArtifactIndexRecord } from "../artifacts/WorkspaceArtifactIndex";
import type { WorkspaceArtifactPlan } from "./WorkspaceArtifactPlan";

export type WorkspaceArtifactWriteResult = {
  workspaceArtifactIndex: WorkspaceArtifactIndex;
  workspaceArtifactRecord: WorkspaceArtifactIndexRecord;
};

export function recordWorkspaceArtifactWrite(input: {
  workspaceArtifactIndex: WorkspaceArtifactIndex;
  plan: WorkspaceArtifactPlan;
  createdAt: string;
  diagnostics?: Record<string, unknown>;
}): WorkspaceArtifactWriteResult {
  const record: WorkspaceArtifactIndexRecord = {
    artifactId: input.plan.workspaceArtifactPlanId.replace("plan", "artifact"),
    sessionId: input.plan.sessionId,
    kind: input.plan.kind,
    path: input.plan.relativePath,
    createdAt: input.createdAt,
    evidenceRefs: input.plan.evidenceRefs,
    diagnostics: input.diagnostics ?? {},
  };

  return {
    workspaceArtifactIndex: appendWorkspaceArtifactIndexRecord(input.workspaceArtifactIndex, record),
    workspaceArtifactRecord: record,
  };
}
