export const HH_RESPONSE_SURFACE_PHASES = [
  "pre_submit_modal",
  "required_letter_pre_submit",
  "optional_collapsed_letter",
  "post_submit_followup_letter",
  "resume_selector_open",
  "no_usable_resume",
  "zero_resume_wizard",
  "direct_submit_confirmation",
  "explicit_submit_error",
  "standard_relocation_warning",
  "unknown",
] as const;

export type HhResponseSurfacePhase = (typeof HH_RESPONSE_SURFACE_PHASES)[number];
