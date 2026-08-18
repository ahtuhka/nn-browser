import type { ParsedMarketIntelligenceTaggedAnswer } from "./acceptMarketIntelligenceReport";
import { parseFreeformReport } from "../reports/parseFreeformReport";

export const MARKET_REPORT_EMPTY_REASON = "market_detailed_analysis_empty";
export const MARKET_REPORT_PREVIEW_MAX_CHARS = 150;

export type MarketIntelligenceReportParseResult =
  | { accepted: true; parsedTaggedAnswer: ParsedMarketIntelligenceTaggedAnswer }
  | { accepted: false; reason: string };

export function parseMarketProfileVsMarketReport(text: string): MarketIntelligenceReportParseResult {
  const parsed = parseFreeformReport(text, MARKET_REPORT_EMPTY_REASON, MARKET_REPORT_PREVIEW_MAX_CHARS);
  if (!parsed.accepted) return parsed;
  return {
    accepted: true,
    parsedTaggedAnswer: {
      marketDetailedAnalysis: parsed.detailedText,
      marketShortPreview: parsed.shortPreview,
    },
  };
}
