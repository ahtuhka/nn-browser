import type { RuntimeState } from "../state/RuntimeState";

export function isAcceptedCompanionFinalReportReady(state: RuntimeState): boolean {
  return state.companionState.finalSessionReport.status === "ready"
    && Boolean(state.companionState.finalSessionReport.sessionHealthDetailed?.trim());
}
