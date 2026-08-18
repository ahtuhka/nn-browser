import type { DeepSeekSettings } from "../../../domain/settings/DeepSeekSettings";

export type BoundStableAnswer = {
  aiTaskId: string;
  operationId: string;
  stage: string;
  attemptNumber: number;
  text: string;
  answerHash: string;
  bindingEvidence: {
    promptHash: string;
    submittedPromptHash?: string;
    assistantAnswerIndex: number;
    preSubmitAssistantCount?: number;
    preSubmitLatestAssistantHash?: string;
    answerSourceMode?: "assistant_main_final" | "fixture_bound_answer";
    stable: true;
  };
};

export type DeepSeekChronologyStep =
  | "availability"
  | "lifecycle"
  | "prompt_insertion"
  | "prompt_verification"
  | "submit"
  | "generation_started"
  | "generation_finished"
  | "stable_answer"
  | "answer_binding"
  | "result";

export type DeepSeekPageObservation = {
  observationName:
    | "fresh_chat_ready"
    | "prompt_inserted"
    | "generation_in_progress"
    | "stable_latest_answer"
    | "bound_stable_answer"
    | "answer_unbound"
    | "provider_busy_instant_available"
    | "provider_rate_limited_too_frequent"
    | "provider_blocker"
    | "login_gate"
    | "technical_error"
    | "unusable_page";
  latestAssistantText: string | null;
  composerText: string | null;
  submitReady: boolean;
  generationInProgress: boolean;
  accountSuspendedUntil?: string;
  diagnostics: string[];
  evidenceRefs: string[];
};

export type DeepSeekFreshChatSetupObservation = {
  observationName: "fresh_chat_settings_verified";
  aiTaskId: string;
  operationId: string;
  requestedSettings: DeepSeekSettings;
  observedSettings: DeepSeekSettings;
  composerReady: true;
  submitReady: false;
  evidenceRefs: string[];
};

export type ProviderHealthObservation = {
  observedAt: string;
  provider: "deepseek";
  state:
    | "usable"
    | "provider_unavailable_observed"
    | "provider_blocker_observed"
    | "provider_refusal_local"
    | "systemic_unavailable_confirmed"
    | "systemic_blocker_confirmed";
  diagnosticSubreason?: string;
  evidenceRefs: string[];
};
