import type { ResponseLedgerOutcome, ResponseReasonCode } from "../ledgers/ResponseLedger";

export type ResponseOutcomeLedgerRecord = {
  responseOutcomeLedgerRecordId: string;
  sessionId: string;
  vacancyId: string;
  recordedAt: string;
  terminalOutcome: ResponseLedgerOutcome;
  anomalyClass?: "sent_confirmed_without_letter" | "submit_uncertainty" | "none";
  conservativeLimitAccounting: boolean;
  manualImpossibleReasonCode?: ResponseReasonCode;
  evidenceRefs: string[];
};
