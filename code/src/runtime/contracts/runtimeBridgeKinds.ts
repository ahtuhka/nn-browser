export const RUNTIME_BRIDGE_KINDS = {
  runtimeCommand: "runtime.command",
  runtimeProjection: "runtime.projection",
  runtimeProjectionHead: "runtime.projection_head",
  runtimeJournalPage: "runtime.journal_page",
  runtimeResultsPage: "runtime.results_page",
  runtimeDiagnostics: "runtime.diagnostics",
  journalExport: "journal.export",
  reportExport: "report.export",
} as const;

export type RuntimeBridgeKind = (typeof RUNTIME_BRIDGE_KINDS)[keyof typeof RUNTIME_BRIDGE_KINDS];

export const RUNTIME_BRIDGE_ERROR_CODES = {
  runtimeBridgeError: "runtime_bridge_error",
} as const;
