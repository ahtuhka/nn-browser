import type { ResponseReasonCode } from "./DisplayReasonCode";
import type { ResponseLedgerOutcome } from "./ResponseLedgerOutcome";

export type ResponseLedgerRecord = {
  responseLedgerRecordId: string;
  sessionId: string;
  vacancyId: string;
  outcome: ResponseLedgerOutcome;
  submittedAt?: string;
  recordedAt: string;
  countsTowardRolling24h: boolean;
  conservativeAmbiguityCount: boolean;
  evidenceRefs: string[];
  reasonCode: ResponseReasonCode;
  manualResponseContext?: string;
  responseAttemptSummary?: string;
  responseGateRecordId?: string;
  responseOutcomeLedgerRecordId?: string;
  submitEvidenceRecordId?: string;
  anomalyClass?: "sent_confirmed_without_letter" | "submit_uncertainty" | "none";
};

export type ResponseLedger = {
  sessionId: string;
  records: ResponseLedgerRecord[];
};
