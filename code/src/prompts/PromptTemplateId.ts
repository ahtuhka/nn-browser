export const PROMPT_TEMPLATE_IDS = [
  "deepseek.stage0.prompt_injection_sanitize",
  "deepseek.stage1.route_fit_capsule",
  "deepseek.stage2.response_plan_semantic_resume",
  "deepseek.stage2.response_plan_fixed_resume",
  "deepseek.stage3.cover_letter",
  "deepseek.contract.compile_from_profile",
  "deepseek.native_test_answer",
  "companion.final_session_report",
  "market.final_market_analysis",
  "market.profile_vs_market",
  "crm.conversation_triage.v1",
  "crm.daily_digest.v1",
  "crm.situation_analysis.v1",
  "crm.company_research.v1",
  "crm.reply_draft.v1",
  "crm.questionnaire_autopilot.v1",
] as const;

export type PromptTemplateId = (typeof PROMPT_TEMPLATE_IDS)[number];
