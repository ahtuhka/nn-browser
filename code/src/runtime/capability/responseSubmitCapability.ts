import type { RuntimeState } from "../state/RuntimeState";
import { isCapabilityEnabled } from "./capabilityFlags";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import type { CandidateProfile } from "../../domain/profile/CandidateProfile";

type SessionStartedFacts = Partial<{
  mode: RuntimeState["mode"];
  externalAiConsentAccepted: boolean;
  candidateProfileContextAccepted: boolean;
  finalSelectedSettingsPreviewAccepted: boolean;
  sessionSnapshot: RuntimeState["sessionSnapshot"];
}>;

export type ResponseSubmitStartFacts = {
  fullResponseMode: boolean;
  aiConsentAccepted: boolean;
  candidateProfileAccepted: boolean;
  finalPreviewAccepted: boolean;
  ready: boolean;
  evidenceRefs: string[];
};

export function isResponseSubmitCapabilityReady(state: RuntimeState): boolean {
  return isCapabilityEnabled(state.capabilityFlags, "cap.response_submit.enabled");
}

export function responseSubmitCapabilityEvidenceRefs(state: RuntimeState): string[] {
  return isCapabilityEnabled(state.capabilityFlags, "cap.response_submit.enabled") ? ["cap.response_submit.enabled"] : [];
}

export function responseSubmitStartFacts(state: RuntimeState): ResponseSubmitStartFacts {
  const startedPayload = latestSessionStartedPayload(state);
  const snapshot = state.sessionSnapshot ?? startedPayload?.sessionSnapshot;
  const fullResponseMode = state.mode === "collect_plus_process_plus_respond"
    || startedPayload?.mode === "collect_plus_process_plus_respond"
    || snapshot?.mode === "collect_plus_process_plus_respond";
  const aiConsentAccepted = state.externalAiConsentAccepted
    || startedPayload?.externalAiConsentAccepted === true
    || snapshot?.aiDataTransferConsentAccepted === true;
  const candidateProfileAccepted = state.candidateProfileContextAccepted
    || startedPayload?.candidateProfileContextAccepted === true
    || candidateProfileComplete(snapshot?.candidateProfile);
  const finalPreviewAccepted = startedPayload?.finalSelectedSettingsPreviewAccepted === true
    || snapshot?.finalSelectedSettingsPreviewAccepted === true;
  const evidenceRefs = [
    fullResponseMode ? "runtime_start_full_response_mode_selected" : "",
    aiConsentAccepted ? "runtime_start_ai_consent_accepted" : "",
    candidateProfileAccepted ? "runtime_start_candidate_profile_context_accepted" : "",
    finalPreviewAccepted ? "runtime_start_final_preview_accepted" : "",
  ].filter(Boolean);
  return {
    fullResponseMode,
    aiConsentAccepted,
    candidateProfileAccepted,
    finalPreviewAccepted,
    ready: fullResponseMode && aiConsentAccepted && candidateProfileAccepted && finalPreviewAccepted,
    evidenceRefs,
  };
}

function latestSessionStartedPayload(state: RuntimeState): SessionStartedFacts | undefined {
  const event = [...state.events].reverse().find((candidate) => candidate.type === RUNTIME_EVENT_TYPES.sessionStarted);
  return event?.payload as SessionStartedFacts | undefined;
}

function candidateProfileComplete(profile: CandidateProfile | undefined): boolean {
  return Boolean(profile && [profile.searchStrategy, profile.marketOffer, profile.desiredPrice, profile.stopFactors, profile.contacts].every((value) => value.trim().length > 0));
}
