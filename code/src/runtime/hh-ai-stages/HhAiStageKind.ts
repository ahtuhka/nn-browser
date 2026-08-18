export const HH_AI_STAGE_KINDS = ["prompt_injection_sanitize", "route", "resume_choice_and_letter_draft", "final_letter_validation", "native_test_answer"] as const;
export type HhAiStageKind = (typeof HH_AI_STAGE_KINDS)[number];
