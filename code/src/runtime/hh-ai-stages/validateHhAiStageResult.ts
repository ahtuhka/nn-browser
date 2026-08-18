import { canRetryAiAttempt } from "../ai-queue/aiAttemptBudget";
import type { RuntimeState } from "../state/RuntimeState";
import type { HhAiStageKind } from "./HhAiStageKind";
import { parseHhAiStageResult } from "./parseHhAiStageResult";

export type HhAiStageValidation = { accepted: true; value: unknown } | { accepted: false; reason: string; retryable: boolean };

export function validateHhAiStageResult(stage: HhAiStageKind, text: string, attemptNumber = 1, state?: RuntimeState): HhAiStageValidation {
  const parsed = parseHhAiStageResult(stage, text, state);
  return parsed.accepted ? { accepted: true, value: "value" in parsed ? parsed.value : parsed } : { accepted: false, reason: parsed.reason, retryable: canRetryAiAttempt(attemptNumber) };
}
