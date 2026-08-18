import type { JournalRecord } from "../ledgers/JournalLedger";

export type JournalProjectionRecord = {
  journalId: string;
  sessionId: string;
  eventSeq: number;
  level: JournalRecord["level"];
  kind?: string;
  scope?: "session" | "source" | "vacancy" | "export";
  title: string;
  message: string;
  createdAt: string;
  evidenceRefs: string[];
  params?: Record<string, unknown>;
  vacancyId?: string;
  vacancyTitle?: string;
  company?: string;
  url?: string;
  route?: string;
  stage?: "S0" | "S1" | "S2" | "S3";
  outcome?: string;
  reasonCode?: string;
  terminalKind?: string;
};

export type JournalTextExportSnapshot = {
  exportKind: "Journal";
  sessionId: string;
  generatedAt: string;
  fileExtension: ".txt";
  content: string;
};
