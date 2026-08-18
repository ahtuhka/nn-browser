import type { WorkspaceArtifactKind } from "../artifacts/WorkspaceArtifactIndex";

export type WorkspaceArtifactPlan = {
  workspaceArtifactPlanId: string;
  sessionId: string;
  kind: WorkspaceArtifactKind;
  relativePath: string;
  requiredWorkspaceStatus: "connected";
  contentKind: "json" | "markdown" | "text" | "tab_delimited_csv";
  evidenceRefs: string[];
};
