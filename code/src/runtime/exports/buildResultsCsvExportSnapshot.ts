import type { ExportSnapshot } from "./ExportSnapshot";
import type { ResultsExportSnapshot } from "../results/buildResultsExportSnapshot";
import { buildTabDelimitedCsv } from "./buildTabDelimitedCsv";

export function buildResultsCsvExportSnapshot(input: {
  sessionId: string;
  sourceSnapshotId: string;
  resultsExportSnapshot: ResultsExportSnapshot;
}): ExportSnapshot {
  return {
    exportKind: "Results",
    sessionId: input.sessionId,
    generatedAt: input.resultsExportSnapshot.generatedAt,
    fileName: `NN_results_${safeToken(input.sessionId)}_${timestampToken(input.resultsExportSnapshot.generatedAt)}.csv`,
    format: "tab_delimited_csv",
    content: buildTabDelimitedCsv(input.resultsExportSnapshot.columns, input.resultsExportSnapshot.rows),
  };
}

function timestampToken(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "unknown-time";
  return `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}-${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}`;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function safeToken(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "unknown-session";
}
