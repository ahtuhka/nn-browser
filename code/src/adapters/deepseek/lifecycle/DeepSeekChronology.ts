import type { DeepSeekChronologyStep } from "../contracts/deepseekObservations";

export const DEEPSEEK_CHRONOLOGY: readonly DeepSeekChronologyStep[] = ["availability", "lifecycle", "prompt_insertion", "prompt_verification", "submit", "generation_started", "generation_finished", "stable_answer", "answer_binding", "result"];

export function assertDeepSeekChronology(done: readonly DeepSeekChronologyStep[], next: DeepSeekChronologyStep): string | null {
  const expected = DEEPSEEK_CHRONOLOGY[done.length];
  return next === expected ? null : `deepseek_step_out_of_order:${next}_before_${expected}`;
}
