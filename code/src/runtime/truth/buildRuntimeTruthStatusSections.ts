import type { RuntimeState } from "../state/RuntimeState";
import type { RuntimeTruthReportCompanion, RuntimeTruthStatus, RuntimeTruthWaitProblemCategory } from "./RuntimeTruthProjectionSections";
import { findUnresolvedDurableUnit } from "../units/durableUnitRecovery";
import { isDeepSeekProviderRateLimitReason } from "../../adapters/deepseek/contracts/deepSeekProviderInterruptionPolicy";
import { isAcceptedCompanionFinalReportReady } from "./finalReportReadiness";

export function buildRuntimeTruthStatus(state: RuntimeState): RuntimeTruthStatus {
  const unresolvedDurableUnit = findUnresolvedDurableUnit(state);
  const openParking = currentParkingRecord(state);
  const blockerReason = currentParkingReason(state) ?? lastRuntimeBlockerReason(state);
  const externalEffectInFlight = unresolvedDurableUnit?.status === "persisted_before_effect" || unresolvedDurableUnit?.status === "effect_in_flight";
  const waitingForWake = state.sessionState.includes("wait") || state.sessionState === "paused_by_user" || Boolean(openParking);
  return {
    mascotState: state.sessionState === "done" ? "done" : externalEffectInFlight ? "working" : unresolvedDurableUnit ? "blocked" : state.sessionState.includes("wait") ? "waiting" : state.sessionState === "processing" || state.sessionState === "collecting" ? "working" : "idle",
    stateLabel: state.sessionState,
    stageLabel: externalEffectInFlight ? stageLabelForDurableUnit(unresolvedDurableUnit) : state.responseAttemptState ?? state.vacancyUnitState ?? state.sessionState,
    waitProblemCategory: waitProblemCategoryFor(state, blockerReason),
    waitProblemCause: state.sessionState.includes("blocked") || state.sessionState.includes("wait") || state.sessionState === "failed_with_unresolved_action" ? blockerReason ?? state.sessionState : undefined,
    currentDurableUnitId: unresolvedDurableUnit?.durableUnitId,
    nextWakeReasonId: waitingForWake ? openParking?.wakeReasonId ?? state.currentWakeReasonId : undefined,
    providerHealth: state.sessionState === "provider_blocked" ? "blocked" : "unknown",
    hhHealth: state.sessionState === "hh_blocked" ? "blocked" : "unknown",
    workspaceHealth: state.sessionState === "workspace_blocked" ? "blocked" : "unknown",
    permissionHealth: state.sessionState === "permission_blocked" ? "blocked" : "unknown",
  };
}

function waitProblemCategoryFor(state: RuntimeState, reason: string | undefined): RuntimeTruthWaitProblemCategory | undefined {
  if (!(state.sessionState.includes("blocked") || state.sessionState.includes("wait") || state.sessionState === "failed_with_unresolved_action")) return undefined;
  if (reason && isDeepSeekProviderRateLimitReason(reason)) return "deepseek_rate_limit";
  switch (state.sessionState) {
    case "provider_blocked": return "provider_blocker";
    case "provider_unavailable_wait": return "provider_unavailable";
    case "hh_blocked": return "hh_blocker";
    case "workspace_blocked": return "workspace_blocker";
    case "permission_blocked": return "permission_blocker";
    case "network_wait": return "network_wait";
    case "scheduled_wait": return "schedule_wait";
    case "limit_wait": return "limit_wait";
    case "parked_by_blocker":
    case "start_blocked":
    case "failed_with_unresolved_action":
      return "unknown_blocker";
    default:
      return undefined;
  }
}

function stageLabelForDurableUnit(unit: ReturnType<typeof findUnresolvedDurableUnit>): string {
  switch (unit?.effect.type) {
    case "DEEPSEEK_STAGE0_PROMPT_INJECTION_SANITIZE": return "deepseek_stage0";
    case "DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE": return "deepseek_stage1";
    case "DEEPSEEK_STAGE2_RESPONSE_PLAN_FIXED_RESUME": return "deepseek_stage2";
    case "DEEPSEEK_STAGE3_COVER_LETTER": return "deepseek_stage3";
    case "HH_COLLECT_CURRENT_SOURCE": return "collecting";
    case "HH_SCRAPE_VACANCY": return "processing";
    default: return "processing";
  }
}

function lastRuntimeBlockerReason(state: RuntimeState): string | undefined {
  const event = [...state.events].reverse().find((item) => item.type === "RUNTIME_BLOCKED");
  const reason = event?.payload && typeof event.payload === "object" ? (event.payload as { reason?: unknown }).reason : undefined;
  return typeof reason === "string" && reason.length > 0 ? reason : undefined;
}

function currentParkingReason(state: RuntimeState): string | undefined {
  const record = currentParkingRecord(state);
  const reason = record?.diagnostics.reason;
  return typeof reason === "string" && reason.length > 0 ? reason : undefined;
}

function currentParkingRecord(state: RuntimeState) {
  return [...state.parkingResumeLedger.records].reverse().find((item) => !item.resumedAt);
}

export function buildRuntimeTruthReportCompanion(state: RuntimeState): RuntimeTruthReportCompanion {
  const finalCompanionReportReady = isAcceptedCompanionFinalReportReady(state);
  return {
    finalCompanionReportStatus: state.companionState.finalSessionReport.status,
    marketIntelligenceStatus: state.marketIntelligenceState.status,
    reportExportReadiness: finalCompanionReportReady ? "ready" : "not_ready",
    lastSuccessfulCompanionText: state.companionState.finalSessionReport.sessionHealthShortPreview ?? state.companionState.deterministicCollectSummary,
    finalReportFailureFlag: state.finalReportState.status === "failed" || state.companionState.finalSessionReport.status === "failed",
  };
}
