import type { RuntimeState } from "./RuntimeState";

export function selectActiveTurboLaneRuntimes(state: RuntimeState): RuntimeState[] {
  return state.turboRuntime?.lanes.flatMap((lane) => lane.status === "running" && lane.runtime ? [lane.runtime] : []) ?? [];
}
