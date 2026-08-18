import type { AcceptanceReport } from "./AcceptanceReport";
import { ACCEPTANCE_REPORT_JSON_PATH, ACCEPTANCE_REPORT_MARKDOWN_PATH } from "./acceptancePaths";
import { renderAcceptanceReportMarkdown } from "./renderAcceptanceReportMarkdown";

export type AcceptanceReportArtifact = {
  path: typeof ACCEPTANCE_REPORT_JSON_PATH | typeof ACCEPTANCE_REPORT_MARKDOWN_PATH;
  format: "json" | "md";
  content: string;
};

export function buildAcceptanceReportArtifacts(report: AcceptanceReport): AcceptanceReportArtifact[] {
  return [
    { path: ACCEPTANCE_REPORT_JSON_PATH, format: "json", content: JSON.stringify(report, null, 2) },
    { path: ACCEPTANCE_REPORT_MARKDOWN_PATH, format: "md", content: renderAcceptanceReportMarkdown(report, { variant: "artifact" }) },
  ];
}
