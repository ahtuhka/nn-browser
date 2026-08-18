import { HH_COMMAND_IDS } from "../adapters/hh/contracts/hhCommandIds";
import type { RuntimeCommandEnvelope } from "../runtime/contracts/RuntimeCommandEnvelope";
import { RUNTIME_BRIDGE_KINDS } from "../runtime/contracts/runtimeBridgeKinds";
import type { RuntimeTruthProjection } from "../runtime/truth/RuntimeTruthProjection";
import type { ReportTextExportSnapshot } from "../runtime/reports/buildReportTextExportSnapshots";
import type { JournalProjectionRecord } from "../runtime/journal/JournalProjectionRecord";
import type { ResultsProjectionRecord } from "../runtime/results/ResultsProjectionRecord";

export { RUNTIME_BRIDGE_ERROR_CODES, RUNTIME_BRIDGE_KINDS } from "../runtime/contracts/runtimeBridgeKinds";

export type HhScanResumesBridgeRequest = {
  kind: typeof HH_COMMAND_IDS.scanResumes;
  sessionId?: string;
  correlationId?: string;
};

export type HhRaiseResumeBridgeRequest = {
  kind: typeof HH_COMMAND_IDS.raiseResume;
  hhSpaceId?: string;
  sessionId?: string;
  correlationId?: string;
  /** Desktop main ignores renderer authority fields and reads main-owned settings. */
  settingsEnabled?: boolean;
  maxClicksPerRun?: number;
};

export type HhInspectCurrentContextBridgeRequest = {
  kind: typeof HH_COMMAND_IDS.inspectCurrentContext;
  sessionId?: string;
  correlationId?: string;
};

export type RuntimeBridgeRequest =
  | { kind: typeof RUNTIME_BRIDGE_KINDS.runtimeCommand; command: RuntimeCommandEnvelope }
  | { kind: typeof RUNTIME_BRIDGE_KINDS.runtimeProjection }
  | { kind: typeof RUNTIME_BRIDGE_KINDS.runtimeProjectionHead }
  | { kind: typeof RUNTIME_BRIDGE_KINDS.runtimeJournalPage; snapshotId: string; afterSeq?: number; limit?: number }
  | { kind: typeof RUNTIME_BRIDGE_KINDS.runtimeResultsPage; snapshotId: string; offset?: number; limit?: number }
  | { kind: typeof RUNTIME_BRIDGE_KINDS.journalExport }
  | { kind: typeof RUNTIME_BRIDGE_KINDS.reportExport; reportKind: "final_companion_report" | "market_report" }
  | HhScanResumesBridgeRequest
  | HhRaiseResumeBridgeRequest
  | HhInspectCurrentContextBridgeRequest;

export type RuntimeBridgeResponse =
  | { ok: true; projection: RuntimeTruthProjection; journalText?: string; reportTextExport?: ReportTextExportSnapshot }
  | { ok: false; errorCode: string; message: string };

export type RuntimeJournalPageResponse =
  | { ok: true; journalPage: RuntimeJournalPage }
  | { ok: false; errorCode: string; message: string };

export type RuntimeResultsPageResponse =
  | { ok: true; resultsPage: RuntimeResultsPage }
  | { ok: false; errorCode: string; message: string };

export type RuntimeDetailResponse = RuntimeJournalPageResponse | RuntimeResultsPageResponse;

export type RuntimeJournalPage = {
  snapshotId: string;
  items: JournalProjectionRecord[];
  total: number;
  nextAfterSeq: number | null;
};

export type RuntimeResultsPage = {
  snapshotId: string;
  items: ResultsProjectionRecord[];
  total: number;
  nextOffset: number | null;
};

export type RuntimeProjectionHeadResponse =
  | { ok: true; projectionHead: RuntimeProjectionHead }
  | { ok: false; errorCode: string; message: string };

export type RuntimeProjectionHead = {
  sessionId: string;
  snapshotId: string;
  lastEventSeq: number;
  sessionState: string;
  controlEpoch: number;
};
