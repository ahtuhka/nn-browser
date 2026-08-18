export const RUNTIME_BRIDGE_KIND_MAP = {
  runtimeProjection: "runtime.projection",
  runtimeProjectionHead: "runtime.projection_head",
  runtimeJournalPage: "runtime.journal_page",
  runtimeResultsPage: "runtime.results_page",
  runtimeDiagnostics: "runtime.diagnostics",
  runtimeCommand: "runtime.command",
  journalExport: "journal.export",
  reportExport: "report.export",
  hhInspectCurrentContext: "hh.inspect_current_context",
  hhScanResumes: "hh.scan_resumes",
  hhRaiseResume: "hh.raise_resume",
} as const

export type RuntimeBridgeKind = (typeof RUNTIME_BRIDGE_KIND_MAP)[keyof typeof RUNTIME_BRIDGE_KIND_MAP]
