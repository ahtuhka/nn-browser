import type { BridgeJobEnvelope } from "../contracts/BridgeJobEnvelope";
import type { BridgeJobResultRecord } from "../contracts/BridgeJobResultRecord";

export type BridgeJobLedger = {
  envelopes: BridgeJobEnvelope[];
  records: BridgeJobResultRecord[];
};

export function createBridgeJobLedger(): BridgeJobLedger {
  return { envelopes: [], records: [] };
}

export function appendBridgeJobEnvelope(ledger: BridgeJobLedger, envelope: BridgeJobEnvelope): BridgeJobLedger {
  return { ...ledger, envelopes: [...ledger.envelopes, envelope] };
}

export function appendBridgeJobResult(ledger: BridgeJobLedger, record: BridgeJobResultRecord): BridgeJobLedger {
  return { ...ledger, records: [...ledger.records, record] };
}
