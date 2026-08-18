import type { RuntimeState } from "../state/RuntimeState";
import type { AcceptanceReport } from "../acceptance/AcceptanceReport";
import type { RuntimeTruthExportReadiness } from "./RuntimeTruthProjectionOwnershipSections";
import type { RuntimeTruthReadiness } from "./RuntimeTruthProjectionSections";
import { buildIntegrationReadinessReport } from "../integration-readiness/buildIntegrationReadinessReport";
import { hasResultsProjectionRows } from "../results/buildResultsProjection";
import { isAcceptedCompanionFinalReportReady } from "./finalReportReadiness";

export function buildRuntimeTruthReadiness(state: RuntimeState, acceptanceReport: AcceptanceReport): RuntimeTruthReadiness {
  return {
    capabilityFlags: state.capabilityFlags,
    releaseVerdict: acceptanceReport.releaseVerdict,
    disabledCapabilityReasons: Object.fromEntries(
      state.capabilityFlags.filter((flag) => !flag.enabled).map((flag) => [flag.name, flag.disabledReason ?? "disabled"]),
    ),
    integrationReadiness: buildIntegrationReadinessReport(state),
  };
}

export function buildRuntimeTruthExportReadiness(state: RuntimeState): RuntimeTruthExportReadiness {
  const finalCompanionReportReady = isAcceptedCompanionFinalReportReady(state);
  return {
    resultsExportReadiness: hasResultsProjectionRows(state) ? "ready" : "not_ready",
    journalExportReadiness: state.journalLedger.records.length > 0 || state.events.length > 0 ? "ready" : "not_ready",
    finalReportExportReadiness: finalCompanionReportReady ? "ready" : "not_ready",
    marketAnalysisExportReadiness: state.marketIntelligenceState.report?.status === "ready" ? "ready" : "not_ready",
    normalUserSpreadsheetSheetName: "Results",
    textTableDelimiter: "tab",
    commaDelimitedCsvGenerated: false,
  };
}
