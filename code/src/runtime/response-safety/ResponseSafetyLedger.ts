import type { ResponseGateRecord } from "./ResponseGateRecord";
import type { SubmitEvidenceRecord } from "./SubmitEvidenceRecord";
import type { ResponseOutcomeLedgerRecord } from "./ResponseOutcomeLedgerRecord";
import type { ImmediateSendEvidenceRecord } from "./ImmediateSendEvidenceRecord";

export type ResponseSafetyLedger = {
  responseGateRecords: ResponseGateRecord[];
  submitEvidenceRecords: SubmitEvidenceRecord[];
  responseOutcomeLedgerRecords: ResponseOutcomeLedgerRecord[];
  immediateSendEvidenceRecords: ImmediateSendEvidenceRecord[];
};

export function createResponseSafetyLedger(): ResponseSafetyLedger {
  return {
    responseGateRecords: [],
    submitEvidenceRecords: [],
    responseOutcomeLedgerRecords: [],
    immediateSendEvidenceRecords: [],
  };
}

export function appendResponseGateRecord(ledger: ResponseSafetyLedger, record: ResponseGateRecord): ResponseSafetyLedger {
  return { ...ledger, responseGateRecords: [...ledger.responseGateRecords, record] };
}

export function appendSubmitEvidenceRecord(ledger: ResponseSafetyLedger, record: SubmitEvidenceRecord): ResponseSafetyLedger {
  return { ...ledger, submitEvidenceRecords: [...ledger.submitEvidenceRecords, record] };
}

export function appendResponseOutcomeLedgerRecord(ledger: ResponseSafetyLedger, record: ResponseOutcomeLedgerRecord): ResponseSafetyLedger {
  return { ...ledger, responseOutcomeLedgerRecords: [...ledger.responseOutcomeLedgerRecords, record] };
}

export function appendImmediateSendEvidenceRecord(ledger: ResponseSafetyLedger, record: ImmediateSendEvidenceRecord): ResponseSafetyLedger {
  return { ...ledger, immediateSendEvidenceRecords: [...ledger.immediateSendEvidenceRecords, record] };
}
