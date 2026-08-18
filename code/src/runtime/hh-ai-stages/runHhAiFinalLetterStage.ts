import type { AiProviderPort } from "../ports/AiProviderPort";
import type { RuntimeState } from "../state/RuntimeState";
import { renderHhAiCoverLetterPrompt } from "./renderHhAiStagePrompt";
import { runHhAiStageCommand } from "./runHhAiStageCommand";

export async function runHhAiFinalLetterStage(state: RuntimeState, ai: AiProviderPort) {
  return runHhAiStageCommand(state, ai, "stage3_cover_letter", "final_letter_validation", await renderHhAiCoverLetterPrompt(state));
}
