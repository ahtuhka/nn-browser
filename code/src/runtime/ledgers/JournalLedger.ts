export type JournalRecord = {
  journalId: string;
  sessionId: string;
  eventSeq: number;
  level: "info" | "warning" | "error";
  title: string;
  message: string;
  createdAt: string;
  evidenceRefs: string[];
};

export type JournalLedger = {
  sessionId: string;
  records: JournalRecord[];
};

export function createJournalLedger(sessionId: string): JournalLedger {
  return { sessionId, records: [] };
}
