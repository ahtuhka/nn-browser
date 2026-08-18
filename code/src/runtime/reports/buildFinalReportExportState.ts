import type { RuntimeTruthProjection } from "../truth/RuntimeTruthProjection";

export type FinalReportExportState = {
  finalReportStatus: "not_started" | "queued" | "ready" | "failed";
  fullSessionHealthAnalysisAvailable: boolean;
  marketAnalysisExportAvailable: boolean;
  journalExportAvailable: boolean;
  resultsExportAvailable: boolean;
  reportExportReadiness: "not_ready" | "ready";
};

export function buildFinalReportExportState(truth: RuntimeTruthProjection): FinalReportExportState {
  const finalReportExportReady = truth.exportReadiness.finalReportExportReadiness === "ready";
  const marketAnalysisExportReady = truth.exportReadiness.marketAnalysisExportReadiness === "ready";
  return {
    finalReportStatus: truth.reportCompanion.finalCompanionReportStatus,
    fullSessionHealthAnalysisAvailable: finalReportExportReady,
    marketAnalysisExportAvailable: marketAnalysisExportReady,
    journalExportAvailable: truth.journalEvents.length > 0,
    resultsExportAvailable: truth.resultRows.length > 0,
    reportExportReadiness: finalReportExportReady ? "ready" : "not_ready",
  };
}
