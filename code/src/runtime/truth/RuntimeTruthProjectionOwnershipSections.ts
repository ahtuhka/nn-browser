import type { StructuredReportSection } from "../../domain/reports/StructuredReportSection";

export type RuntimeTruthMarketIntelligence = {
  status: "not_started" | "queued" | "processing" | "ready" | "failed";
  marketLedgerRecords: number;
  fitCapsulesListItems: number;
  sameChatUnitStatus: "not_started" | "queued" | "processing" | "ready" | "failed" | "missing";
  firstAnswerProviderContextOnly: boolean;
  secondTaggedAnswerAccepted: boolean;
  marketDetailedAnalysisAvailable: boolean;
  marketShortPreviewAvailable: boolean;
  marketDetailedAnalysis?: string;
  marketReportSections?: StructuredReportSection[];
  marketShortPreview?: string;
  profileVsMarketRecommendations: number;
  profileVsMarketRecommendationTexts?: string[];
  failureReason?: string;
  steeringCurrentSessionResponses: false;
};

export type RuntimeTruthCompanion = {
  finalSessionReportStatus: "not_started" | "queued" | "ready" | "failed";
  deterministicCollectSummaryAvailable: boolean;
  sessionHealthDetailedAvailable: boolean;
  sessionHealthShortPreviewAvailable: boolean;
  deterministicCollectSummary?: string;
  sessionHealthDetailed?: string;
  sessionHealthSections?: StructuredReportSection[];
  sessionHealthShortPreview?: string;
  failureReason?: string;
  ownsWorkflowDecisions: false;
  ownsCounters: false;
  ownsBlockerState: false;
  ownsResponseSuccess: false;
  ownsManualQueueMembership: false;
  ownsMarketFacts: false;
};

export type RuntimeTruthResumeUpkeep = {
  status: "not_started" | "queued" | "processing" | "ready" | "failed" | "blocked";
  raisedCount: number;
  cooldownSkippedCount: number;
  diagnosticCount: number;
  ledgerRecords: number;
  lastRunAt?: string;
};

export type RuntimeTruthExportReadiness = {
  resultsExportReadiness: "not_ready" | "ready";
  journalExportReadiness: "not_ready" | "ready";
  finalReportExportReadiness: "not_ready" | "ready";
  marketAnalysisExportReadiness: "not_ready" | "ready";
  normalUserSpreadsheetSheetName: "Results";
  textTableDelimiter: "tab";
  commaDelimitedCsvGenerated: false;
};

export type RuntimeTruthCounters = {
  sourcesTotal: number;
  vacanciesQueued: number;
  vacanciesProcessed: number;
  aiAcceptedStages: number;
  responsesPlanned: number;
  responsesSentRolling24h: number;
  manualAttentionCount: number;
  impossibleToSendCount: number;
  durableUnitsTotal: number;
  unresolvedDurableUnits: number;
  workspaceArtifacts: number;
  acceptanceEvidenceRecords: number;
};
