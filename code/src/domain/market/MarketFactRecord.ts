export type MarketFactSignalType = "skill" | "role" | "salary" | "market_gap" | "source_noise" | "unknown";

export type MarketFactRecord = {
  marketFactRecordId: string;
  sessionId: string;
  vacancyId?: string;
  signalType: MarketFactSignalType;
  signalText: string;
  acceptedAt: string;
  evidenceRefs: string[];
};
