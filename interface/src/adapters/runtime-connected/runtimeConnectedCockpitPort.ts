import type { RuntimeCommandEnvelope } from "../../ports/runtimeCommandEnvelope"
import type { RuntimeTruthProjection } from "../../ports/runtimeTruthProjection"
import type { ReportTextExportKind, ReportTextExportSnapshot, RuntimeDetailsKind } from "../../ports/cockpitController"
import type { RuntimeEvent } from "@journal-surface-v2/model"
import type { ResultsRow } from "../../model/resultsExportSchema"
import type { RuntimeSupportDiagnostics } from "../../../../code/src/desktop/runtimeSupportDiagnostics"

export type ProjectionSubscriptionPort = {
  read(): Promise<RuntimeTruthProjection>
  subscribe(listener: (event: ProjectionSubscriptionEvent) => void): () => void
}

export type ProjectionSubscriptionEvent =
  | { kind: "snapshot"; projection: RuntimeTruthProjection; observedAt: string }
  | { kind: "connection_error"; observedAt: string; consecutiveFailures: number; lastSuccessAt: string | null }

export type SidepanelCommandPort = {
  send(command: RuntimeCommandEnvelope): Promise<RuntimeTruthProjection>
}

export type RuntimeExportPort = {
  reportText(kind: ReportTextExportKind): Promise<ReportTextExportSnapshot | null>
}

export type RuntimeDetailSnapshot = {
  snapshotId: string
  journalEvents?: RuntimeEvent[]
  resultRows?: ResultsRow[]
  supportDiagnostics?: RuntimeSupportDiagnostics
}

export type RuntimeConnectedCockpitPort = {
  projections: ProjectionSubscriptionPort
  commands: SidepanelCommandPort
  details: { read(kind: RuntimeDetailsKind, snapshotId: string): Promise<RuntimeDetailSnapshot> }
  exports: RuntimeExportPort
}
