import type { AcceptanceReport } from "../acceptance/AcceptanceReport";
import { renderAcceptanceReportMarkdown } from "../acceptance/renderAcceptanceReportMarkdown";
import type { ExportSnapshot } from "./ExportSnapshot";

export function buildAcceptanceReportJsonExportSnapshot(input: {
  sessionId: string;
  generatedAt: string;
  acceptanceReport: AcceptanceReport;
}): ExportSnapshot {
  return {
    exportKind: "Acceptance Report",
    sessionId: input.sessionId,
    generatedAt: input.generatedAt,
    fileName: "acceptance-report.json",
    format: "json",
    content: JSON.stringify(input.acceptanceReport, null, 2),
  };
}

export function buildAcceptanceReportMarkdownExportSnapshot(input: {
  sessionId: string;
  generatedAt: string;
  acceptanceReport: AcceptanceReport;
}): ExportSnapshot {
  return {
    exportKind: "Acceptance Report",
    sessionId: input.sessionId,
    generatedAt: input.generatedAt,
    fileName: "acceptance-report.md",
    format: "md",
    content: renderAcceptanceReportMarkdown(input.acceptanceReport, {
      variant: "export",
      sessionId: input.sessionId,
      generatedAt: input.generatedAt,
    }),
  };
}
