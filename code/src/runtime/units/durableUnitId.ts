import type { RuntimeState } from "../state/RuntimeState";
import type { WorkflowEffect } from "../workflow/effectTypes";

export function createDurableUnitId(state: RuntimeState, effect: WorkflowEffect): string {
  const ordinal = state.durableUnits.length + 1;
  return `du_${runtimeIdentityScope(state)}_${ordinal}_${effect.type.toLowerCase()}`;
}

function runtimeIdentityScope(state: Pick<RuntimeState, "sessionId" | "correlationId">): string {
  return state.correlationId === `corr_${state.sessionId}`
    ? state.sessionId
    : `${state.sessionId}_${state.correlationId.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
}
