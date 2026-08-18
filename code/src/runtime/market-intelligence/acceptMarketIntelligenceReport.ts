import type { MarketIntelligenceReport } from "../../domain/market/MarketIntelligenceReport";
import type { StructuredReportSection } from "../../domain/reports/StructuredReportSection";
import type { MarketIntelligenceSameChatUnit } from "./MarketIntelligenceSameChatUnit";

export type ParsedMarketIntelligenceTaggedAnswer = {
  marketDetailedAnalysis?: string;
  marketReportSections?: StructuredReportSection[];
  marketShortPreview?: string;
  profileVsMarketRecommendations?: string[];
};

export function acceptMarketIntelligenceReport(input: {
  sessionId: string;
  sameChatUnitId: string;
  parsedTaggedAnswer: ParsedMarketIntelligenceTaggedAnswer;
  acceptedAt: string;
}): MarketIntelligenceReport {
  const marketDetailedAnalysis = input.parsedTaggedAnswer.marketDetailedAnalysis;
  const marketShortPreview = input.parsedTaggedAnswer.marketShortPreview;

  if (!marketDetailedAnalysis || !marketShortPreview) {
    return {
      marketIntelligenceReportId: `market_report_${input.sessionId}`,
      sessionId: input.sessionId,
      status: "failed",
      sameChatUnitId: input.sameChatUnitId,
      failureReason: "MARKET_DETAILED_ANALYSIS_and_MARKET_SHORT_PREVIEW_required",
      createdAt: input.acceptedAt,
      updatedAt: input.acceptedAt,
    };
  }

  return {
    marketIntelligenceReportId: `market_report_${input.sessionId}`,
    sessionId: input.sessionId,
    status: "ready",
    sameChatUnitId: input.sameChatUnitId,
    marketDetailedAnalysis,
    marketReportSections: input.parsedTaggedAnswer.marketReportSections,
    marketShortPreview,
    profileVsMarketRecommendations: input.parsedTaggedAnswer.profileVsMarketRecommendations ?? [],
    createdAt: input.acceptedAt,
    updatedAt: input.acceptedAt,
  };
}

export function acceptMarketFirstPromptProviderContext(input: {
  unit: MarketIntelligenceSameChatUnit;
  boundStableNonRefusalAnswerObserved: boolean;
  acceptedAt: string;
}): { accepted: true; unit: MarketIntelligenceSameChatUnit } | { accepted: false; unit: MarketIntelligenceSameChatUnit; reason: string } {
  if (!input.boundStableNonRefusalAnswerObserved) {
    return {
      accepted: false,
      reason: "market_first_prompt_requires_bound_stable_non_refusal_answer",
      unit: {
        ...input.unit,
        status: "failed",
        firstAnswerProviderContextOnly: true,
        secondTaggedAnswerAccepted: false,
        failureReason: "market_first_prompt_requires_bound_stable_non_refusal_answer",
        updatedAt: input.acceptedAt,
      },
    };
  }

  return {
    accepted: true,
    unit: {
      ...input.unit,
      status: "processing",
      firstAnswerProviderContextOnly: true,
      secondTaggedAnswerAccepted: false,
      updatedAt: input.acceptedAt,
    },
  };
}

export function acceptMarketSecondPromptTaggedReport(input: {
  unit: MarketIntelligenceSameChatUnit;
  parsedTaggedAnswer: ParsedMarketIntelligenceTaggedAnswer;
  acceptedAt: string;
}): { unit: MarketIntelligenceSameChatUnit; report: MarketIntelligenceReport } {
  const report = acceptMarketIntelligenceReport({
    sessionId: input.unit.sessionId,
    sameChatUnitId: input.unit.sameChatUnitId,
    parsedTaggedAnswer: input.parsedTaggedAnswer,
    acceptedAt: input.acceptedAt,
  });

  return {
    report,
    unit: {
      ...input.unit,
      status: report.status === "ready" ? "ready" : "failed",
      firstAnswerProviderContextOnly: true,
      secondTaggedAnswerAccepted: report.status === "ready",
      failureReason: report.status === "failed" ? report.failureReason : undefined,
      updatedAt: input.acceptedAt,
    },
  };
}
