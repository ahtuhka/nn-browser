import type { JournalProjectionRecord, JournalTextExportSnapshot } from "./JournalProjectionRecord";

export function buildJournalTextExportSnapshot(input: {
  sessionId: string;
  generatedAt: string;
  journal: JournalProjectionRecord[];
}): JournalTextExportSnapshot {
  const columns = [
    "createdAt",
    "level",
    "eventSeq",
    "scope",
    "kind",
    "vacancyId",
    "url",
    "route",
    "stage",
    "outcome",
    "reasonCode",
    "terminalKind",
    "title",
    "message",
    "evidenceRefs",
    "params",
  ];
  const lines = [
    `Journal`,
    `sessionId\t${input.sessionId}`,
    `generatedAt\t${input.generatedAt}`,
    "",
    columns.join("\t"),
    ...input.journal.map((record) => columns.map((column) => cell(valueForColumn(record, column))).join("\t")),
  ];

  return {
    exportKind: "Journal",
    sessionId: input.sessionId,
    generatedAt: input.generatedAt,
    fileExtension: ".txt",
    content: lines.join("\n"),
  };
}

function valueForColumn(record: JournalProjectionRecord, column: string): unknown {
  if (column === "evidenceRefs") return record.evidenceRefs.join(",");
  if (column === "params") return compactJson(record.params);
  return record[column as keyof JournalProjectionRecord];
}

function compactJson(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right));
  return entries.length ? JSON.stringify(Object.fromEntries(entries)) : "";
}

function cell(value: unknown): string {
  if (value === undefined || value === null) return "";
  return String(value).replace(/\t/g, " ").replace(/\r?\n/g, " ");
}
