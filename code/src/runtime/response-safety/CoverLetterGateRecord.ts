export type CoverLetterGateRecord = {
  coverLetterGateRecordId: string;
  sessionId: string;
  vacancyId: string;
  checkedAt: string;
  generatedFinalLetterId: string | "missing";
  insertionTarget: string | "missing" | "not_applicable";
  exactInsertedValue: string | "missing";
  verificationResult: "exact_match" | "missing" | "mismatch" | "not_applicable";
  followupAttachmentResult?: "attached" | "retryable_failure" | "terminal_failure" | "missing_surface" | "not_applicable";
  passed: boolean;
  reasonCodes: string[];
  evidenceRefs: string[];
};
