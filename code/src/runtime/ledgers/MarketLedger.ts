export type MarketLedgerRecord = {
  marketLedgerRecordId: string;
  sessionId: string;
  vacancyId?: string;
  signalType: "skill" | "role" | "salary" | "market_gap" | "source_noise" | "unknown";
  signalText: string;
  acceptedAt: string;
  evidenceRefs: string[];
};

export type MarketLedger = {
  sessionId: string;
  records: MarketLedgerRecord[];
};

export function createMarketLedger(sessionId: string): MarketLedger {
  return { sessionId, records: [] };
}
