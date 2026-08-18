export type FinalReportState = {
  status: "not_started" | "building" | "ready" | "failed";
  artifactRef?: string;
  failureReason?: string;
};
