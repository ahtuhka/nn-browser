export type { DisplayReasonCode, InternalResponseReasonCode, ResponseReasonCode } from "./DisplayReasonCode";
export type { ResponseLedgerOutcome } from "./ResponseLedgerOutcome";
export type { ResponseLedger, ResponseLedgerRecord } from "./ResponseLedgerRecord";
export {
  buildAmbiguousAfterClickResponseLedgerRecord,
  buildImpossibleToSendResponseLedgerRecord,
  buildManualResponseLedgerRecord,
  buildResponseLedgerRecordFromOutcomeLedgerRecord,
  buildSentConfirmedResponseLedgerRecord,
} from "./responseLedgerRecords";

import type { ResponseLedger, ResponseLedgerRecord } from "./ResponseLedgerRecord";

export function createResponseLedger(sessionId: string): ResponseLedger {
  return { sessionId, records: [] };
}

export function countRolling24hResponses(ledger: ResponseLedger): number {
  return ledger.records.filter((record) => record.countsTowardRolling24h || record.conservativeAmbiguityCount).length;
}

export function appendResponseLedgerRecord(ledger: ResponseLedger, record: ResponseLedgerRecord): ResponseLedger {
  return { ...ledger, records: [...ledger.records, record] };
}
