import type { AiProviderPort } from "../ports/AiProviderPort";
import type { RuntimeState } from "../state/RuntimeState";
import { renderHhAiResponsePlanPrompt } from "./renderHhAiStagePrompt";
import { runHhAiStageCommand } from "./runHhAiStageCommand";

export async function runHhAiResumeLetterDraftStage(state: RuntimeState, ai: AiProviderPort) {
  return runHhAiStageCommand(state, ai, "stage2_response_plan", "resume_choice_and_letter_draft", await renderHhAiResponsePlanPrompt(state));
}
