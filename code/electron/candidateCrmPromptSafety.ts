import { scanPromptInjectionSignals } from "../src/runtime/hh-ai-stages/promptInjectionSignals";

export function assertCandidateCrmPromptSafe(...values: readonly unknown[]): void {
  const text = values.map((value) => typeof value === "string" ? value : JSON.stringify(value) ?? "").join("\n");
  const scan = scanPromptInjectionSignals(text);
  if (scan.triggered) throw new Error(`candidate_crm_prompt_injection_detected:${scan.matchedSignals[0]!.signalId}`);
}
