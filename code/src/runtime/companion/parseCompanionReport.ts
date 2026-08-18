import type { ParsedCompanionFinalSessionReport } from "./acceptCompanionFinalSessionReport";
import { parseFreeformReport } from "../reports/parseFreeformReport";

export const COMPANION_REPORT_EMPTY_REASON = "session_health_detailed_empty";
export const COMPANION_REPORT_PREVIEW_MAX_CHARS = 150;

export type CompanionFinalSessionReportParseResult =
  | { accepted: true; parsedReport: ParsedCompanionFinalSessionReport }
  | { accepted: false; reason: string };

export function parseCompanionFinalSessionReport(text: string): CompanionFinalSessionReportParseResult {
  const parsed = parseFreeformReport(text, COMPANION_REPORT_EMPTY_REASON, COMPANION_REPORT_PREVIEW_MAX_CHARS);
  if (!parsed.accepted) return parsed;
  return {
    accepted: true,
    parsedReport: {
      sessionHealthDetailed: parsed.detailedText,
      sessionHealthShortPreview: parsed.shortPreview,
    },
  };
}
