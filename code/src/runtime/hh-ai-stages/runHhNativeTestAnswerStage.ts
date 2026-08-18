import type { AiProviderPort } from "../ports/AiProviderPort";
import type { RuntimeState } from "../state/RuntimeState";
import { renderHhNativeTestAnswerPrompt } from "./renderHhAiStagePrompt";
import { runHhAiStageCommand } from "./runHhAiStageCommand";

export async function runHhNativeTestAnswerStage(state: RuntimeState, ai: AiProviderPort) {
  const observation = state.currentNativeTest?.observation;
  if (!observation) return { accepted: false as const, reason: "native_test_observation_missing", retryable: false, answerHash: undefined };
  return runHhAiStageCommand(state, ai, "native_test_answer", "native_test_answer", await renderHhNativeTestAnswerPrompt(state, observation, state.currentNativeTest?.retryContext));
}
