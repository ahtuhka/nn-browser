export type NativeTestGateRecord = {
  nativeTestGateRecordId: string;
  sessionId: string;
  vacancyId: string;
  checkedAt: string;
  scopedFormSnapshotId: string | "missing" | "not_applicable";
  symbolTableCompleteness: "complete" | "incomplete" | "not_applicable";
  parserOutcome: "accepted" | "recognized_refusal" | "unrecognized" | "not_applicable";
  attemptedFields: string[];
  verifiedFields: string[];
  linkedFreeTextHandling: "verified" | "missing" | "not_applicable";
  manualStopSignal?: string;
  passed: boolean;
  reasonCodes: string[];
  evidenceRefs: string[];
};
