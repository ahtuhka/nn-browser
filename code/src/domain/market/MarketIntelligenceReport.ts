import type { StructuredReportSection } from "../reports/StructuredReportSection";

export type MarketIntelligenceReport = {
  marketIntelligenceReportId: string;
  sessionId: string;
  status: "not_started" | "queued" | "processing" | "ready" | "failed";
  sameChatUnitId?: string;
  marketDetailedAnalysis?: string;
  marketReportSections?: StructuredReportSection[];
  marketShortPreview?: string;
  profileVsMarketRecommendations?: string[];
  artifactRef?: string;
  failureReason?: string;
  createdAt: string;
  updatedAt: string;
};
