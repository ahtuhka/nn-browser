import type { DeepSeekSettings } from "../../domain/settings/DeepSeekSettings";

export type DiagnosticsConfidence = "high" | "medium" | "low";

export type DeepSeekCommandDiagnostics = {
  aiTaskId: string;
  stage?: string;
  purpose: string;
  providerUrl?: string;
  providerTitle?: string;
  configuredSettings?: DeepSeekSettings;
  observedSettings?: DeepSeekSettings;
  settingsVerified?: boolean;
  promptHash?: string;
  promptLength?: number;
  composerPreSubmitHash?: string;
  submittedPromptHash?: string;
  promptInsertedExact?: boolean;
  resumeWaitingOnly?: boolean;
  submitControlState?: "enabled" | "disabled" | "missing";
  submitControlEvidence?: string[];
  preSubmitAssistantCount?: number;
  preSubmitLatestAssistantHash?: string;
  postSubmitAssistantIndex?: number;
  postSubmitAssistantHash?: string;
  answerSourceMode?: "assistant_main_final" | "fixture_bound_answer";
  reasoningPresent?: boolean;
  finalAnswerPresent?: boolean;
  providerIdleEvidence?: string[];
  stabilityPollCount?: number;
  blockerEvidence?: string[];
};

export type AdapterDiagnostics = {
  operationId: string;
  commandId: string;
  confidence: DiagnosticsConfidence;
  url?: string;
  normalizedVacancyId?: string;
  sourceId?: string;
  sourceAttributionKey?: string;
  evidenceRefs?: string[];
  elapsedMs?: number;
  attemptNumber?: number;
  notes?: string[];
  deepSeek?: DeepSeekCommandDiagnostics;
};

export type AdapterCommandResult<TObservation> =
  | { kind: "success"; observation: TObservation; diagnostics: AdapterDiagnostics }
  | { kind: "safe_terminal_state"; terminal: unknown; diagnostics: AdapterDiagnostics }
  | { kind: "manual_response_candidate"; reason: string; preservedContext: unknown; diagnostics: AdapterDiagnostics }
  | { kind: "local_blocker"; reason: string; retryable: boolean; retryAt?: string; diagnostics: AdapterDiagnostics }
  | { kind: "global_blocker_candidate"; blockerClass: string; confidenceEvidence: AdapterDiagnostics }
  | { kind: "retryable_infrastructure_error"; reason: string; retryAfterMs?: number; diagnostics: AdapterDiagnostics }
  | { kind: "provider_or_runtime_error"; reason: string; diagnostics: AdapterDiagnostics }
  | { kind: "timeout"; operation: string; diagnostics: AdapterDiagnostics }
  | { kind: "invalid_command"; reason: string; diagnostics: AdapterDiagnostics };
