import type { Stage1RouteFitCapsule } from "../../domain/ai/RouteOutcome";
import type { RuntimeState } from "../state/RuntimeState";
import { classifyAiRouteTerminalOutcome, type HhAiRouteOutcomeDecision } from "./classifyAiRouteTerminalOutcome";

export function acceptAiRouteForHhVacancy(state: RuntimeState, stage1: Stage1RouteFitCapsule): HhAiRouteOutcomeDecision {
  return classifyAiRouteTerminalOutcome(stage1, state.routeResponsePolicy);
}
