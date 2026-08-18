import type { MarketIntelligenceReport } from "../../domain/market/MarketIntelligenceReport";
import type { FitCapsulesList } from "../../domain/market/FitCapsulesList";
import type { MarketIntelligenceSameChatUnit } from "./MarketIntelligenceSameChatUnit";

export type MarketIntelligenceState = {
  status: "not_started" | "queued" | "processing" | "ready" | "failed";
  fitCapsulesList?: FitCapsulesList;
  sameChatUnit?: MarketIntelligenceSameChatUnit;
  report?: MarketIntelligenceReport;
  terminalProcessingRequested: boolean;
  steeringCurrentSessionResponses: false;
  failureReason?: string;
};

export function createMarketIntelligenceState(): MarketIntelligenceState {
  return {
    status: "not_started",
    terminalProcessingRequested: false,
    steeringCurrentSessionResponses: false,
  };
}
