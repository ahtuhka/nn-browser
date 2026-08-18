export type WorkspaceArtifactKind =
  | "runtime_session_snapshot"
  | "event_ledger"
  | "response_ledger"
  | "market_ledger"
  | "journal"
  | "acceptance_evidence"
  | "acceptance_report"
  | "results_export_snapshot"
  | "diagnostic_bundle";

export type WorkspaceArtifactIndexRecord = {
  artifactId: string;
  sessionId: string;
  kind: WorkspaceArtifactKind;
  path: string;
  createdAt: string;
  evidenceRefs: string[];
  diagnostics: Record<string, unknown>;
};

export type WorkspaceArtifactIndex = {
  records: WorkspaceArtifactIndexRecord[];
};

export function createWorkspaceArtifactIndex(): WorkspaceArtifactIndex {
  return { records: [] };
}

export function appendWorkspaceArtifactIndexRecord(
  index: WorkspaceArtifactIndex,
  record: WorkspaceArtifactIndexRecord,
): WorkspaceArtifactIndex {
  return { records: [...index.records, record] };
}
