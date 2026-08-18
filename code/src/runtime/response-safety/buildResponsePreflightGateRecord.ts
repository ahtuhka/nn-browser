import type { RuntimeState } from "../state/RuntimeState";
import type { VirtualMutationPlan } from "./VirtualMutationPlan";
import type { ResponsePreflightGateRecord } from "./ResponsePreflightGateRecord";
import { isResponseSubmitCapabilityReady, responseSubmitCapabilityEvidenceRefs, responseSubmitStartFacts } from "../capability/responseSubmitCapability";
import type { HhPacingEvidence } from "../hh-response-pacing";

export function buildResponsePreflightGateRecord(input: {
  state: RuntimeState;
  checkedAt: string;
  plan?: VirtualMutationPlan;
  pacingEvidence?: HhPacingEvidence;
}): ResponsePreflightGateRecord {
  const { state, checkedAt, plan } = input;
  const routeState = state.stage1?.route === "ROUTE_GOOD" ? "ROUTE_GOOD" : state.stage1?.route === "ROUTE_BAD" ? "ROUTE_BAD" : state.stage1?.route === "ROUTE_MEH" ? state.routeResponsePolicy === "respond_good_and_meh" ? "ROUTE_MEH_ALLOWED" : "ROUTE_MEH_BLOCKED" : "missing_route";
  const finalCoverLetterPresence = typeof state.coverLetterText === "string" && state.coverLetterText.trim().length > 0 ? "present" : "missing";
  const startFacts = responseSubmitStartFacts(state);
  const capabilityEvidenceRefs = responseSubmitCapabilityEvidenceRefs(state);
  const reasonCodes = [
    startFacts.fullResponseMode ? undefined : "mode_not_collect_plus_process_plus_respond",
    startFacts.aiConsentAccepted ? undefined : "external_ai_consent_missing",
    startFacts.finalPreviewAccepted ? undefined : "final_selected_settings_preview_missing",
    isResponseSubmitCapabilityReady(state) ? undefined : "cap_response_submit_not_enabled",
    routeState === "ROUTE_GOOD" || routeState === "ROUTE_MEH_ALLOWED" ? undefined : "route_not_eligible",
    finalCoverLetterPresence === "present" ? undefined : "final_cover_letter_missing",
    state.currentVacancy?.vacancyId ? undefined : "fresh_vacancy_context_missing",
    input.pacingEvidence ? input.pacingEvidence.decision === "park" ? input.pacingEvidence.reasonCode : undefined : "response_pacing_evidence_missing",
    state.sessionState === "workspace_blocked" ? "workspace_blocked" : state.sessionState === "permission_blocked" ? "permission_blocked" : undefined,
  ].filter((reasonCode): reasonCode is string => Boolean(reasonCode));
  return {
    responsePreflightGateRecordId: `response_preflight_gate_${state.sessionId}_${Date.parse(checkedAt) || 0}`,
    sessionId: state.sessionId,
    vacancyId: plan?.vacancyId ?? state.currentVacancy?.vacancyId ?? "unknown_vacancy",
    checkedAt,
    mode: state.mode,
    consent: startFacts.aiConsentAccepted ? "accepted" : "missing",
    capabilityFlag: "cap.response_submit.enabled",
    capabilityFlagState: isResponseSubmitCapabilityReady(state) ? "enabled" : "disabled",
    currentVacancyId: state.currentVacancy?.vacancyId ?? "missing",
    routeState,
    finalCoverLetterPresence,
    scheduleLimitState: input.pacingEvidence?.reasonCode === "schedule_wait" ? "schedule_wait" : input.pacingEvidence?.reasonCode === "session_limit" || input.pacingEvidence?.reasonCode === "rolling_24h_limit" ? "limit_wait" : input.pacingEvidence?.decision === "allow" ? "allowed_now" : "unknown",
    workspacePermissionState: state.sessionState === "workspace_blocked" ? "workspace_blocked" : state.sessionState === "permission_blocked" ? "permission_blocked" : "ready",
    passed: reasonCodes.length === 0,
    reasonCodes,
    evidenceRefs: [...capabilityEvidenceRefs, ...(plan?.supportingEvidenceRefs ?? []), ...(input.pacingEvidence?.evidenceRefs ?? [])],
  };
}
