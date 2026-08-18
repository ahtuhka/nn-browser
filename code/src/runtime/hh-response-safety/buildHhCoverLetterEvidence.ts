import type { HhCoverLetterFillObservation } from "../../adapters/hh/page-recognition/response-fill/fillHhCoverLetter";
import type { CoverLetterGateRecord } from "../response-safety/CoverLetterGateRecord";

export function buildHhCoverLetterEvidence(input: {
  sessionId: string;
  vacancyId: string;
  checkedAt: string;
  expectedFinalLetter: string;
  observation?: HhCoverLetterFillObservation;
  followupAttachmentVerified?: boolean;
  followupAttachmentReasonCode?: string;
}): CoverLetterGateRecord {
  const observation = input.observation;
  const exactInserted = Boolean(input.expectedFinalLetter.trim() && observation?.generatedFinalLetterId && observation.status === "verified" && observation.exactMatch && observation.actualText === input.expectedFinalLetter && observation.target !== "missing");
  const passed = Boolean(exactInserted && (observation?.target !== "followup" || input.followupAttachmentVerified === true));
  const followupAttachmentResult = observation?.target === "followup"
    ? input.followupAttachmentVerified === true ? "attached" : input.followupAttachmentVerified === false ? "terminal_failure" : exactInserted ? "retryable_failure" : "terminal_failure"
    : "not_applicable";
  return {
    coverLetterGateRecordId: `hh_cover_letter_gate_${input.sessionId}_${input.vacancyId}_${Date.parse(input.checkedAt) || 0}`,
    sessionId: input.sessionId, vacancyId: input.vacancyId, checkedAt: input.checkedAt,
    generatedFinalLetterId: observation?.generatedFinalLetterId || "missing",
    insertionTarget: observation?.target ?? "missing",
    exactInsertedValue: observation?.actualText ?? "missing",
    verificationResult: !observation ? "missing" : passed ? "exact_match" : "mismatch",
    followupAttachmentResult,
    passed,
    reasonCodes: passed ? [] : [input.followupAttachmentReasonCode ?? (observation ? observation.diagnostics[0] ?? "letter_insertion_not_verified" : "cover_letter_evidence_missing")],
    evidenceRefs: observation?.evidenceRefs ?? [],
  };
}
