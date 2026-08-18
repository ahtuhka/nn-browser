import type { CockpitUiCommand, CockpitUiState } from "../model/cockpitUiState"
import type { CockpitRuntimeViewProjection } from "../model/cockpitRuntimeViewProjection"
import type { FinalReportState } from "../model/finalReportState"

export type ReportTextExportKind = "final_companion_report" | "market_report"
export type RuntimeDetailsKind = "journal" | "results" | "all"

export type ReportTextExportSnapshot = {
  exportArtifactId: string
  sourceSnapshotId: string
  sourceReportId: string
  sourceReportUpdatedAt: string
  contentSha256: string
  explicitUserExport: true
  exportKind: "Final Companion Report" | "Market Intelligence Report"
  sessionId: string
  generatedAt: string
  fileName: string
  format: "txt"
  content: string
}

type UiResponseRecord = { status: "sent_confirmed" | "already_applied" | "uncertain" | "failed_validation" | "provider_error" }
type UiVacancy = {
  employerName?: string
  id: string
  manualResponseReason?: string
  route: "ROUTE_GOOD" | "ROUTE_MEH" | "ROUTE_BAD" | null
  status: "manually_sendable" | "letter_ready" | "sent_confirmed" | "already_applied" | "discovered"
  title: string
}

export type CockpitControllerStore = CockpitUiState & {
  activeSessionId: string | null
  finalReportState: FinalReportState
  responseDrafts: Record<string, { text: string }>
  responseRecords: Record<string, UiResponseRecord>
  runtimeEventLedger: Array<{ kind: string; payload?: Record<string, unknown> }>
  vacancies: Record<string, UiVacancy>
}

export type CockpitController = {
  cockpitState: CockpitUiState
  dispatchCockpitCommand(command: CockpitUiCommand): Promise<CockpitControllerStore>
  processTick(): Promise<CockpitControllerStore>
  selectDashboardSettings(): ReturnType<typeof import("../model/cockpitUiState").selectDashboardSettings>
  selectHelloGate(): ReturnType<typeof import("../model/cockpitUiState").selectHelloGate>
  selectCockpitRuntimeViewProjection(): CockpitRuntimeViewProjection
  loadRuntimeDetails(kind: RuntimeDetailsKind): Promise<CockpitRuntimeViewProjection>
  exportReportText(kind: ReportTextExportKind): Promise<ReportTextExportSnapshot | null>
  store: CockpitControllerStore
}
