import type { CompanionFinalSessionReport } from "../../domain/companion/CompanionFinalSessionReport";
import type { StructuredReportSection } from "../../domain/reports/StructuredReportSection";

export type ParsedCompanionFinalSessionReport = {
  sessionHealthDetailed?: string;
  sessionHealthSections?: StructuredReportSection[];
  sessionHealthShortPreview?: string;
};

export function acceptCompanionFinalSessionReport(input: {
  sessionId: string;
  parsedReport: ParsedCompanionFinalSessionReport;
  acceptedAt: string;
}): CompanionFinalSessionReport {
  if (!input.parsedReport.sessionHealthDetailed || !input.parsedReport.sessionHealthShortPreview) {
    return {
      companionFinalSessionReportId: `companion_final_session_report_${input.sessionId}`,
      sessionId: input.sessionId,
      status: "failed",
      failureReason: "SESSION_HEALTH_DETAILED_and_SESSION_HEALTH_SHORT_PREVIEW_required",
      createdAt: input.acceptedAt,
      updatedAt: input.acceptedAt,
    };
  }

  return {
    companionFinalSessionReportId: `companion_final_session_report_${input.sessionId}`,
    sessionId: input.sessionId,
    status: "ready",
    sessionHealthDetailed: input.parsedReport.sessionHealthDetailed,
    sessionHealthSections: input.parsedReport.sessionHealthSections,
    sessionHealthShortPreview: input.parsedReport.sessionHealthShortPreview,
    createdAt: input.acceptedAt,
    updatedAt: input.acceptedAt,
  };
}
