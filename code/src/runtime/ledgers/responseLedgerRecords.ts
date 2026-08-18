import type { ResponseReasonCode } from "./DisplayReasonCode";
import type { ResponseLedgerOutcome } from "./ResponseLedgerOutcome";
import type { ResponseLedgerRecord } from "./ResponseLedgerRecord";

function responseLedgerRecordId(sessionId: string, vacancyId: string, recordedAt: string): string {
  return `response_ledger_${sessionId}_${vacancyId}_${recordedAt}`;
}

export function buildSentConfirmedResponseLedgerRecord(input: {
  sessionId: string;
  vacancyId: string;
  recordedAt: string;
  evidenceRefs: string[];
  sentWithoutLetter?: boolean;
}): ResponseLedgerRecord {
  return {
    responseLedgerRecordId: responseLedgerRecordId(input.sessionId, input.vacancyId, input.recordedAt),
    sessionId: input.sessionId,
    vacancyId: input.vacancyId,
    outcome: input.sentWithoutLetter ? "sent_confirmed_without_letter" : "sent_confirmed",
    submittedAt: input.recordedAt,
    recordedAt: input.recordedAt,
    countsTowardRolling24h: true,
    conservativeAmbiguityCount: false,
    evidenceRefs: input.evidenceRefs,
    reasonCode: input.sentWithoutLetter ? "sent_confirmed_without_letter" : "sent_clean",
  };
}

export function buildAmbiguousAfterClickResponseLedgerRecord(input: {
  sessionId: string;
  vacancyId: string;
  recordedAt: string;
  evidenceRefs: string[];
  responseAttemptSummary?: string;
}): ResponseLedgerRecord {
  return {
    responseLedgerRecordId: responseLedgerRecordId(input.sessionId, input.vacancyId, input.recordedAt),
    sessionId: input.sessionId,
    vacancyId: input.vacancyId,
    outcome: "ambiguous_after_click",
    recordedAt: input.recordedAt,
    countsTowardRolling24h: false,
    conservativeAmbiguityCount: true,
    evidenceRefs: input.evidenceRefs,
    reasonCode: "submit_uncertain",
    responseAttemptSummary: input.responseAttemptSummary,
  };
}

export function buildManualResponseLedgerRecord(input: {
  sessionId: string;
  vacancyId: string;
  recordedAt: string;
  reasonCode: ResponseReasonCode;
  evidenceRefs: string[];
  manualResponseContext?: string;
}): ResponseLedgerRecord {
  return {
    responseLedgerRecordId: responseLedgerRecordId(input.sessionId, input.vacancyId, input.recordedAt),
    sessionId: input.sessionId,
    vacancyId: input.vacancyId,
    outcome: "manual_response",
    recordedAt: input.recordedAt,
    countsTowardRolling24h: false,
    conservativeAmbiguityCount: false,
    evidenceRefs: input.evidenceRefs,
    reasonCode: input.reasonCode,
    manualResponseContext: input.manualResponseContext,
  };
}

export function buildImpossibleToSendResponseLedgerRecord(input: {
  sessionId: string;
  vacancyId: string;
  recordedAt: string;
  reasonCode: ResponseReasonCode;
  evidenceRefs: string[];
}): ResponseLedgerRecord {
  return {
    responseLedgerRecordId: responseLedgerRecordId(input.sessionId, input.vacancyId, input.recordedAt),
    sessionId: input.sessionId,
    vacancyId: input.vacancyId,
    outcome: "impossible_to_send",
    recordedAt: input.recordedAt,
    countsTowardRolling24h: false,
    conservativeAmbiguityCount: false,
    evidenceRefs: input.evidenceRefs,
    reasonCode: input.reasonCode,
  };
}

export function buildResponseLedgerRecordFromOutcomeLedgerRecord(input: {
  sessionId: string;
  vacancyId: string;
  recordedAt: string;
  outcome: ResponseLedgerOutcome;
  reasonCode: ResponseReasonCode;
  evidenceRefs: string[];
  responseGateRecordId?: string;
  responseOutcomeLedgerRecordId?: string;
  submitEvidenceRecordId?: string;
  anomalyClass?: "sent_confirmed_without_letter" | "submit_uncertainty" | "none";
  conservativeLimitAccounting?: boolean;
}): ResponseLedgerRecord {
  const sent = input.outcome === "sent_confirmed" || input.outcome === "sent_confirmed_without_letter";
  const conservative = Boolean(input.conservativeLimitAccounting || input.outcome === "ambiguous_after_click" || input.outcome === "local_error_after_submit");
  return {
    responseLedgerRecordId: responseLedgerRecordId(input.sessionId, input.vacancyId, input.recordedAt),
    sessionId: input.sessionId,
    vacancyId: input.vacancyId,
    outcome: input.outcome,
    submittedAt: sent ? input.recordedAt : undefined,
    recordedAt: input.recordedAt,
    countsTowardRolling24h: sent,
    conservativeAmbiguityCount: conservative,
    evidenceRefs: input.evidenceRefs,
    reasonCode: input.reasonCode,
    responseGateRecordId: input.responseGateRecordId,
    responseOutcomeLedgerRecordId: input.responseOutcomeLedgerRecordId,
    submitEvidenceRecordId: input.submitEvidenceRecordId,
    anomalyClass: input.anomalyClass,
  };
}
