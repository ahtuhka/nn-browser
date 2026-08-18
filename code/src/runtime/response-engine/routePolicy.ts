import type { RunMode } from "../../domain/product/runModes";
import type { RouteOutcome } from "../../domain/ai/RouteOutcome";
import type { PolicyGuardDecision } from "../contracts/PolicyGuardDecision";
import { allowGuard, denyGuard } from "../contracts/PolicyGuardDecision";

export type RoutePolicyInput = {
  route: RouteOutcome | undefined;
  mode: RunMode;
  createdAt: string;
};

export function decideRoutePolicy(input: RoutePolicyInput): PolicyGuardDecision {
  if (!input.route) return denyGuard("route_policy", "route_missing", input.createdAt);
  if (input.route === "ROUTE_BAD") return denyGuard("route_policy", "route_bad", input.createdAt);
  if (input.route === "ROUTE_MEH") return denyGuard("route_policy", "route_meh_excluded_by_default", input.createdAt);
  if (input.mode === "collect") return denyGuard("route_policy", "mode_collect_does_not_process_ai_route", input.createdAt);
  return allowGuard("route_policy", input.createdAt);
}
