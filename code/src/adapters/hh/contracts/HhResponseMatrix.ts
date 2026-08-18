import type { HhResponseSurfaceObservation } from "./HhResponseSurfaceObservation";

export type HhResponseMatrix = {
  observation: HhResponseSurfaceObservation;
  capabilities: {
    preSubmitForm: boolean;
    requiredLetter: boolean;
    optionalLetterCollapsed: boolean;
    postSubmitFollowup: boolean;
    resumeSelectionVisible: boolean;
    usableResumeAvailable: boolean;
    nativeTestVisible: boolean;
    finalSubmitVisible: boolean;
    followupSubmitVisible: boolean;
  };
  dispositionHint: "readable" | "already_mutated_followup" | "confirmed" | "manual_attention" | "impossible_to_send" | "unknown_blocked";
  mutationAllowed: false;
};

export function buildHhResponseMatrix(observation: HhResponseSurfaceObservation): HhResponseMatrix {
  const phase = observation.phase;
  return {
    observation,
    capabilities: {
      preSubmitForm: ["pre_submit_modal", "required_letter_pre_submit", "optional_collapsed_letter", "resume_selector_open"].includes(phase),
      requiredLetter: phase === "required_letter_pre_submit",
      optionalLetterCollapsed: phase === "optional_collapsed_letter",
      postSubmitFollowup: phase === "post_submit_followup_letter",
      resumeSelectionVisible: observation.resumeSelectorOpen,
      usableResumeAvailable: observation.usableResumeOptionCount > 0,
      nativeTestVisible: observation.nativeTestPresent,
      finalSubmitVisible: observation.finalSubmitControl.present,
      followupSubmitVisible: observation.followupSubmitControl.present,
    },
    dispositionHint: disposition(phase),
    mutationAllowed: false,
  };
}

function disposition(phase: HhResponseSurfaceObservation["phase"]): HhResponseMatrix["dispositionHint"] {
  if (phase === "post_submit_followup_letter") return "already_mutated_followup";
  if (phase === "direct_submit_confirmation") return "confirmed";
  if (phase === "no_usable_resume" || phase === "zero_resume_wizard") return "impossible_to_send";
  if (phase === "explicit_submit_error") return "manual_attention";
  if (phase === "unknown") return "unknown_blocked";
  return "readable";
}
