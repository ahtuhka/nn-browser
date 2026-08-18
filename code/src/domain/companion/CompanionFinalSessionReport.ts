import type { StructuredReportSection } from "../reports/StructuredReportSection";

export type CompanionFinalSessionReport = {
  companionFinalSessionReportId: string;
  sessionId: string;
  status: "not_started" | "queued" | "ready" | "failed";
  sessionHealthDetailed?: string;
  sessionHealthSections?: StructuredReportSection[];
  sessionHealthShortPreview?: string;
  artifactRef?: string;
  failureReason?: string;
  createdAt: string;
  updatedAt: string;
};
