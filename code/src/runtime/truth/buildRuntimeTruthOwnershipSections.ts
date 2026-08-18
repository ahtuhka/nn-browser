import type { RuntimeState } from "../state/RuntimeState";
import type { RuntimeTruthCompanion, RuntimeTruthMarketIntelligence, RuntimeTruthResumeUpkeep } from "./RuntimeTruthProjectionOwnershipSections";

export function buildRuntimeTruthMarketIntelligence(state: RuntimeState): RuntimeTruthMarketIntelligence {
  return {
    status: state.marketIntelligenceState.status,
    marketLedgerRecords: state.marketLedger.records.length,
    fitCapsulesListItems: state.marketIntelligenceState.fitCapsulesList?.items.length ?? 0,
    sameChatUnitStatus: state.marketIntelligenceState.sameChatUnit?.status ?? "missing",
    firstAnswerProviderContextOnly: state.marketIntelligenceState.sameChatUnit?.firstAnswerProviderContextOnly ?? true,
    secondTaggedAnswerAccepted: state.marketIntelligenceState.sameChatUnit?.secondTaggedAnswerAccepted ?? false,
    marketDetailedAnalysisAvailable: Boolean(state.marketIntelligenceState.report?.marketDetailedAnalysis),
    marketShortPreviewAvailable: Boolean(state.marketIntelligenceState.report?.marketShortPreview),
    marketDetailedAnalysis: state.marketIntelligenceState.report?.marketDetailedAnalysis,
    marketReportSections: state.marketIntelligenceState.report?.marketReportSections,
    marketShortPreview: state.marketIntelligenceState.report?.marketShortPreview,
    profileVsMarketRecommendations: state.marketIntelligenceState.report?.profileVsMarketRecommendations?.length ?? 0,
    profileVsMarketRecommendationTexts: state.marketIntelligenceState.report?.profileVsMarketRecommendations,
    failureReason: state.marketIntelligenceState.report?.failureReason,
    steeringCurrentSessionResponses: false,
  };
}

export function buildRuntimeTruthCompanion(state: RuntimeState): RuntimeTruthCompanion {
  return {
    finalSessionReportStatus: state.companionState.finalSessionReport.status,
    deterministicCollectSummaryAvailable: Boolean(state.companionState.deterministicCollectSummary),
    sessionHealthDetailedAvailable: Boolean(state.companionState.finalSessionReport.sessionHealthDetailed),
    sessionHealthShortPreviewAvailable: Boolean(state.companionState.finalSessionReport.sessionHealthShortPreview),
    deterministicCollectSummary: state.companionState.deterministicCollectSummary,
    sessionHealthDetailed: state.companionState.finalSessionReport.sessionHealthDetailed,
    sessionHealthSections: state.companionState.finalSessionReport.sessionHealthSections,
    sessionHealthShortPreview: state.companionState.finalSessionReport.sessionHealthShortPreview,
    failureReason: state.companionState.finalSessionReport.failureReason,
    ownsWorkflowDecisions: false,
    ownsCounters: false,
    ownsBlockerState: false,
    ownsResponseSuccess: false,
    ownsManualQueueMembership: false,
    ownsMarketFacts: false,
  };
}

export function buildRuntimeTruthResumeUpkeep(state: RuntimeState): RuntimeTruthResumeUpkeep {
  return {
    status: state.resumeUpkeepRunState.status,
    raisedCount: state.resumeUpkeepRunState.raisedCount,
    cooldownSkippedCount: state.resumeUpkeepRunState.cooldownSkippedCount,
    diagnosticCount: state.resumeUpkeepRunState.diagnosticCount,
    ledgerRecords: state.resumeUpkeepLedger.records.length,
    lastRunAt: state.resumeUpkeepRunState.lastRunAt,
  };
}
