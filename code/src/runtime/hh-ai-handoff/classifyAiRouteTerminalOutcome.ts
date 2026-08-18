import type { Stage1RouteFitCapsule } from "../../domain/ai/RouteOutcome";
import type { RouteResponsePolicy } from "../../domain/session/SessionSnapshot";
import type { HhVacancyTerminalKind } from "../hh-vacancy-processing/markHhVacancyTerminal";

export type HhAiRouteOutcomeDecision = { action: "continue_to_letter" } | { action: "terminal"; terminalKind: HhVacancyTerminalKind; reasonCode: string };

export function classifyAiRouteTerminalOutcome(stage1: Stage1RouteFitCapsule, policy: RouteResponsePolicy): HhAiRouteOutcomeDecision {
  if (stage1.route === "ROUTE_GOOD" || (stage1.route === "ROUTE_MEH" && policy === "respond_good_and_meh")) return { action: "continue_to_letter" };
  if (stage1.route === "ROUTE_MEH") return { action: "terminal", terminalKind: "route_meh_excluded", reasonCode: "route_meh_excluded" };
  return { action: "terminal", terminalKind: "route_bad", reasonCode: "route_bad" };
}
