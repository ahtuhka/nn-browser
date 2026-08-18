import type { CompanionFinalSessionReport } from "../../domain/companion/CompanionFinalSessionReport";

export type CompanionState = {
  finalSessionReport: CompanionFinalSessionReport;
  deterministicCollectSummary?: string;
  ownsWorkflowDecisions: false;
  ownsCounters: false;
  ownsBlockerState: false;
  ownsResponseSuccess: false;
  ownsManualQueueMembership: false;
  ownsMarketFacts: false;
};

export function createCompanionState(sessionId: string, createdAt: string): CompanionState {
  return {
    finalSessionReport: {
      companionFinalSessionReportId: `companion_final_session_report_${sessionId}`,
      sessionId,
      status: "not_started",
      createdAt,
      updatedAt: createdAt,
    },
    ownsWorkflowDecisions: false,
    ownsCounters: false,
    ownsBlockerState: false,
    ownsResponseSuccess: false,
    ownsManualQueueMembership: false,
    ownsMarketFacts: false,
  };
}
