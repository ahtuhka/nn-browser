export const AI_STAGES = [
  "stage0_prompt_injection_sanitize",
  "stage1_route_fit_capsule",
  "stage2_response_plan",
  "stage3_cover_letter",
  "contract_compile_from_profile",
  "native_test_answer",
  "companion_checkpoint_health",
  "companion_final_session_report",
  "market_final_market_analysis",
  "market_profile_vs_market",
  "candidate_crm_questionnaire_autopilot",
  "candidate_crm_chat_reply",
  "candidate_crm_daily_digest",
  "candidate_crm_situation_analysis",
  "candidate_crm_company_research",
] as const;

export type AiStage = (typeof AI_STAGES)[number];

export const AI_STAGE_STATES = [
  "not_needed",
  "queued",
  "prompt_submitted",
  "waiting",
  "accepted",
  "not_accepted_retrying",
  "refused",
  "timed_out",
  "local_ai_error",
  "reset_required",
  "provider_health_observed",
] as const;

export type AIStageState = (typeof AI_STAGE_STATES)[number];
