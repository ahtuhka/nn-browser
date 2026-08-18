import type { WorkspaceArtifactKind } from "../artifacts/WorkspaceArtifactIndex";

export function buildWorkspaceArtifactRelativePath(input: {
  sessionId: string;
  kind: WorkspaceArtifactKind;
  createdAt: string;
}): string {
  const stamp = input.createdAt.replace(/[-:]/g, "").slice(0, 13);
  switch (input.kind) {
    case "runtime_session_snapshot":
      return `sessions/${input.sessionId}/runtime-session-snapshot-${stamp}.json`;
    case "event_ledger":
      return `sessions/${input.sessionId}/event-ledger-${stamp}.json`;
    case "response_ledger":
      return `sessions/${input.sessionId}/response-ledger-${stamp}.json`;
    case "market_ledger":
      return `sessions/${input.sessionId}/market-ledger-${stamp}.json`;
    case "journal":
      return `sessions/${input.sessionId}/journal-${stamp}.txt`;
    case "acceptance_evidence":
      return `evidence/${input.sessionId}/acceptance-evidence-${stamp}.json`;
    case "acceptance_report":
      return `acceptance/acceptance-report-${stamp}.json`;
    case "results_export_snapshot":
      return `sessions/${input.sessionId}/results-${stamp}.csv`;
    case "diagnostic_bundle":
      return `sessions/${input.sessionId}/diagnostic-bundle-${stamp}.json`;
  }
}
