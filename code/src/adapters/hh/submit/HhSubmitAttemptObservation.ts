import type { HhDiagnosticCode } from "../contracts/HhDiagnosticCode";

export type HhSubmitClickConfidence = "none" | "likely" | "known";

export type HhSubmitAttemptObservation = {
  attemptId: string;
  vacancyId: string;
  canonicalUrl: string;
  attemptNumber: number;
  responseGateRecordId: string;
  responseSafetyAllowed: boolean;
  clickStatus: "not_attempted" | "planned" | "issued" | "acknowledged" | "failed_before_click";
  clickConfidence: HhSubmitClickConfidence;
  beforeSubmitSnapshotRef?: string;
  clickTimestamp?: string;
  diagnostics: HhDiagnosticCode[];
  evidenceRefs: string[];
};
