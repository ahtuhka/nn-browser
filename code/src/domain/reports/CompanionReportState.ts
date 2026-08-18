export type CompanionReportState = {
  finalSessionReportStatus: "not_started" | "queued" | "ready" | "failed";
  lastSuccessfulCompanionText?: string;
};
