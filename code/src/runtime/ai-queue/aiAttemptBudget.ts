export type AiAttemptBudget = {
  maxAttemptsPerStage: number;
  timeoutMs: number;
};

export const DEFAULT_AI_ATTEMPT_BUDGET: AiAttemptBudget = {
  maxAttemptsPerStage: 3,
  timeoutMs: 300000,
};

export function canRetryAiAttempt(attemptNumber: number, budget: AiAttemptBudget = DEFAULT_AI_ATTEMPT_BUDGET): boolean {
  return attemptNumber < budget.maxAttemptsPerStage;
}
