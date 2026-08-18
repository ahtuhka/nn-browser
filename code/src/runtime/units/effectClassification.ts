import type { DurableUnitEffectKind } from "../contracts/DurableUnitRecord";
import type { WorkflowEffect } from "../workflow/effectTypes";

const ADAPTER_EFFECTS: ReadonlySet<WorkflowEffect["type"]> = new Set([
  "HH_INSPECT_CURRENT_CONTEXT",
  "HH_COLLECT_CURRENT_SOURCE",
  "HH_SCRAPE_VACANCY",
  "HH_READ_NATIVE_TEST",
  "HH_FILL_NATIVE_TEST_ANSWERS",
  "HH_EXECUTE_RESPONSE_FLOW",
  "DEEPSEEK_STAGE0_PROMPT_INJECTION_SANITIZE",
  "DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE",
  "DEEPSEEK_STAGE2_RESPONSE_PLAN_FIXED_RESUME",
  "DEEPSEEK_STAGE3_COVER_LETTER",
  "DEEPSEEK_NATIVE_TEST_ANSWER",
  "RUN_MARKET_INTELLIGENCE_REPORT",
  "RUN_COMPANION_FINAL_SESSION_REPORT",
]);

export function classifyWorkflowEffect(effect: WorkflowEffect): DurableUnitEffectKind {
  return ADAPTER_EFFECTS.has(effect.type) ? "external_adapter_effect" : "internal_runtime_effect";
}

export function isExternalWorkflowEffect(effect: WorkflowEffect): boolean {
  return classifyWorkflowEffect(effect) !== "internal_runtime_effect";
}
