import type { AiStage } from "../../domain/ai/AiStage";

export type AiAttemptRecord = {
  aiAttemptId: string;
  aiTaskId: string;
  sessionId: string;
  vacancyId?: string;
  deepSeekSpaceId?: string;
  stage: AiStage;
  operationId?: string;
  attemptNumber: number;
  status: "queued" | "prompt_submitted" | "waiting" | "accepted" | "not_accepted_retrying" | "refused" | "timed_out" | "local_ai_error" | "reset_required" | "provider_health_observed";
  promptHash?: string;
  promptInputSnapshotId?: string;
  answerHash?: string;
  timeoutMs?: number;
  attemptDeadlineAt?: string;
  providerSettingsVerified?: boolean;
  promptInsertedExact?: boolean;
  sendReadinessObserved?: boolean;
  bindingEvidence?: {
    promptHash?: string;
    submittedPromptHash?: string;
    assistantAnswerIndex?: number;
    preSubmitAssistantCount?: number;
    preSubmitLatestAssistantHash?: string;
    answerSourceMode?: string;
    stable?: boolean;
  };
  validatorOutcome?: {
    accepted: boolean;
    reason?: string;
  };
  providerHealthStatus?: string;
  retryScheduled?: boolean;
  refusalObserved?: boolean;
  createdAt: string;
  updatedAt: string;
  evidenceRefs: string[];
};
