export const CAPABILITY_FLAG_NAMES = [
  "cap.collect.enabled",
  "cap.ai_processing.enabled",
  "cap.response_submit.enabled",
  "cap.native_test_answering.enabled",
  "cap.followup_letter_attachment.enabled",
  "cap.resume_upkeep.enabled",
  "cap.companion_ai.enabled",
  "cap.market_intelligence.enabled",
  "cap.live_smoke.enabled",
] as const;

export type CapabilityFlagName = (typeof CAPABILITY_FLAG_NAMES)[number];
