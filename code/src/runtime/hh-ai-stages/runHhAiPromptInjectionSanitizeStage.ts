import type { AiProviderPort } from "../ports/AiProviderPort";
import type { RuntimeState } from "../state/RuntimeState";
import { renderHhAiPromptInjectionSanitizePrompt } from "./renderHhAiStagePrompt";
import { runHhAiStageCommand } from "./runHhAiStageCommand";

export async function runHhAiPromptInjectionSanitizeStage(state: RuntimeState, ai: AiProviderPort) {
  return runHhAiStageCommand(
    state,
    ai,
    "stage0_prompt_injection_sanitize",
    "prompt_injection_sanitize",
    await renderHhAiPromptInjectionSanitizePrompt(state),
  );
}
