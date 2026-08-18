import { allowGuard, denyGuard, type PolicyGuardDecision } from "../contracts/PolicyGuardDecision";
import type { RuntimeState } from "../state/RuntimeState";
import { buildVacancyAiInput } from "./buildVacancyAiInput";

export function assertAiAllowedForHhVacancy(state: RuntimeState, checkedAt = new Date().toISOString()): PolicyGuardDecision {
  const denied = (reasonCode: string): PolicyGuardDecision => denyGuard("hh_ai_handoff_gate", reasonCode, checkedAt);
  const vacancyId = state.currentVacancy?.vacancyId;
  const hasEvent = (type: string, matchesVacancy = false) => state.events.some((event) =>
    event.type === type && (!matchesVacancy || event.payload.vacancyId === vacancyId || (event.payload.vacancy as { vacancyId?: string } | undefined)?.vacancyId === vacancyId));
  if (!state.queueFreeze || !hasEvent("QUEUE_FREEZE_COMPLETED")) return denied("queue_freeze_not_completed");
  if (!state.currentVacancy || state.vacancyUnitState !== "queued_for_ai") return denied("vacancy_observation_not_ready");
  if (state.activeVacancyUnit?.vacancyId !== vacancyId || !hasEvent("VACANCY_UNIT_STARTED", true) || !hasEvent("VACANCY_OBSERVATION_READY", true)) return denied("vacancy_chronology_unproven");
  if (state.mode === "collect") return denied("mode_collect_blocks_ai");
  if (!state.externalAiConsentAccepted) return denied("external_ai_consent_missing");
  if (!state.candidateProfileContextAccepted) return denied("candidate_profile_context_missing");
  return buildVacancyAiInput(state) ? allowGuard("hh_ai_handoff_gate", checkedAt, ["QUEUE_FREEZE_COMPLETED", "VACANCY_OBSERVATION_READY"]) : denied("vacancy_ai_input_missing");
}
