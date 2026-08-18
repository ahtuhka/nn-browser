import type { ResumeUpkeepRecord } from "../../domain/resume-upkeep/ResumeUpkeepRecord";

export type ResumeUpkeepLedger = {
  sessionId: string;
  records: ResumeUpkeepRecord[];
};

export function createResumeUpkeepLedger(sessionId: string): ResumeUpkeepLedger {
  return { sessionId, records: [] };
}

export function appendResumeUpkeepRecord(ledger: ResumeUpkeepLedger, record: ResumeUpkeepRecord): ResumeUpkeepLedger {
  return { ...ledger, records: [...ledger.records, record] };
}
