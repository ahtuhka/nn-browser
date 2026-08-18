export type MarketReportState = {
  status: "not_started" | "queued" | "processing" | "ready" | "failed";
  artifactRef?: string;
  failureReason?: string;
};
