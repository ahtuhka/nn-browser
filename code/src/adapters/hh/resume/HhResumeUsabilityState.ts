export const HH_RESUME_USABILITY_STATES = ["usable_for_response", "blocked_by_moderator", "incomplete", "unusable", "unknown"] as const;
export type HhResumeUsabilityState = (typeof HH_RESUME_USABILITY_STATES)[number];
