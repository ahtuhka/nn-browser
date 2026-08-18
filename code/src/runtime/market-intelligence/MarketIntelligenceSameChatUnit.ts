export type MarketIntelligenceSameChatUnit = {
  sameChatUnitId: string;
  sessionId: string;
  status: "not_started" | "queued" | "processing" | "ready" | "failed";
  finalMarketAnalysisTaskId?: string;
  profileVsMarketTaskId?: string;
  firstAnswerProviderContextOnly: boolean;
  secondTaggedAnswerAccepted: boolean;
  createdAt: string;
  updatedAt: string;
  failureReason?: string;
};

export function createMarketIntelligenceSameChatUnit(sessionId: string, createdAt: string): MarketIntelligenceSameChatUnit {
  return {
    sameChatUnitId: `market_same_chat_${sessionId}`,
    sessionId,
    status: "not_started",
    firstAnswerProviderContextOnly: true,
    secondTaggedAnswerAccepted: false,
    createdAt,
    updatedAt: createdAt,
  };
}
