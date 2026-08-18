import type { AiProviderPort } from "../ports/AiProviderPort";
import type { RuntimeState } from "../state/RuntimeState";
import { renderHhAiRoutePrompt } from "./renderHhAiStagePrompt";
import { runHhAiStageCommand } from "./runHhAiStageCommand";

export async function runHhAiRouteStage(state: RuntimeState, ai: AiProviderPort) {
  return runHhAiStageCommand(state, ai, "stage1_route_fit_capsule", "route", await renderHhAiRoutePrompt(state));
}
