export type SubmitControlGateRecord = {
  submitControlGateRecordId: string;
  sessionId: string;
  vacancyId: string;
  checkedAt: string;
  scopedControlId: string | "missing";
  responseFormSnapshotRef?: string;
  controlEvidenceRefs: string[];
  visible: boolean;
  enabled: boolean;
  finalTarget: boolean;
  currentVacancyBinding: boolean;
  standardWarningHandling: "auto_confirmed" | "absent" | "blocked" | "unknown";
  passed: boolean;
  reasonCodes: string[];
};
