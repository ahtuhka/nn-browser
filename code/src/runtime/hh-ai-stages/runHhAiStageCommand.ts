import { DEEPSEEK_COMMAND_IDS } from "../../adapters/deepseek/contracts/deepseekCommandIds";
import {
  DEEPSEEK_PROVIDER_INTERRUPTION_REASONS,
  isDeepSeekProviderBusyInstantReason,
  isDeepSeekProviderRateLimitReason,
  providerHealthStatusForDeepSeekAdapterFailure,
} from "../../adapters/deepseek/contracts/deepSeekProviderInterruptionPolicy";
import type { PromptRenderResult } from "../../prompts/renderPrompt";
import type { ProviderHealthObservationRecord } from "../../domain/blockers/ProviderHealthObservationRecord";
import { DEFAULT_DEEPSEEK_SETTINGS, resolveDeepSeekSettingsForSpace, type DeepSeekSettings } from "../../domain/settings/DeepSeekSettings";
import type { AdapterCommandResult, AdapterDiagnostics } from "../contracts/AdapterCommandResult";
import type { AiProviderPort } from "../ports/AiProviderPort";
import type { RuntimeState } from "../state/RuntimeState";
import type { AiAttemptRecord } from "../ai-queue";
import { activeDeepSeekSpaceId, eligibleDeepSeekSpaceIds } from "../deepseek-space-pool/DeepSeekSpacePool";
import type { HhAiStageKind } from "./HhAiStageKind";
import { isExactDeepSeekLocalRefusal } from "./deepSeekRefusal";
import { validateHhAiStageResult } from "./validateHhAiStageResult";

export type DeepSeekStage = "stage0_prompt_injection_sanitize" | "stage1_route_fit_capsule" | "stage2_response_plan" | "stage3_cover_letter" | "native_test_answer";
type HhAiStageFailure = { accepted: false; reason: string; retryable: boolean; retryAt?: string; answerHash: string | undefined; deepSeekSpaceId?: string; providerHealthStatus?: ProviderHealthObservationRecord["status"]; evidenceRefs?: string[]; diagnosticsNotes?: string[]; aiAttemptRecords?: AiAttemptRecord[] };
type HhAiStageSuccess = { accepted: true; value: unknown; answerHash: string | undefined; providerFallbackUsed?: "instant_after_provider_busy"; diagnosticsNotes?: string[]; aiAttemptRecords?: AiAttemptRecord[] };
export type HhAiStageCommandResult = HhAiStageFailure | HhAiStageSuccess;

export const PROVIDER_BUSY_CURRENT_VACANCY_SKIPPED_REASON = "provider_busy_current_vacancy_skipped_after_instant_fallback";
const DEAD_DEEPSEEK_BRIDGE_REASONS = new Set<string>([
  "deepseek_content_bridge_timeout",
]);

export async function runHhAiStageCommand(state: RuntimeState, ai: AiProviderPort, stage: DeepSeekStage, kind: HhAiStageKind, prompt: PromptRenderResult): Promise<HhAiStageCommandResult> {
  if (prompt.disabledReason) return { accepted: false as const, reason: prompt.disabledReason, retryable: false, answerHash: undefined };
  const vacancyId = state.currentVacancy?.vacancyId ?? "unknown_vacancy";
  const deepSeekSpaceId = deepSeekSpaceIdForVacancy(state, vacancyId);
  if (state.deepSeekSpacePool.spaceIds.length > 0 && !deepSeekSpaceId) {
    return { accepted: false as const, reason: "deepseek_space_pool_exhausted", retryable: false, answerHash: undefined };
  }
  const aiTaskId = hhAiTaskIdForStage(state, stage);
  const configuredSettings = resolveDeepSeekSettingsForSpace(
    state.sessionSnapshot?.deepSeekSettingsBySpaceId,
    deepSeekSpaceId,
    state.sessionSnapshot?.deepSeekSettings ?? DEFAULT_DEEPSEEK_SETTINGS,
  );
  const maxAttempts = maxAttemptsForStage(stage);
  if (priorBoundAnswerWaits(state, aiTaskId, prompt.promptHash) >= maxAttempts) {
    return { accepted: false as const, reason: "ai_stage_attempt_budget_exhausted", retryable: false, answerHash: undefined };
  }
  const resumeSeed = deepSeekResumeSeed(state, aiTaskId, prompt.promptHash);
  const rateLimitRecovery = (stage === "stage2_response_plan" || stage === "stage3_cover_letter")
    && hasPriorProviderRateLimit(state, aiTaskId, prompt.promptHash);
  let activeSettings = configuredSettings;
  let providerFallbackUsed: HhAiStageSuccess["providerFallbackUsed"] | undefined;
  if (!resumeSeed && (stage === "stage0_prompt_injection_sanitize" || stage === "stage1_route_fit_capsule" || rateLimitRecovery)) {
    const setup = await prepareFreshChat(ai, state, stage, vacancyId, aiTaskId, configuredSettings, rateLimitRecovery ? "timeout_recovery" : "fresh_chat");
    if (setup.kind !== "success") return { ...adapterFailure(setup), deepSeekSpaceId };
  }
  let preSubmitAssistantCount = resumeSeed?.preSubmitAssistantCount ?? 0;
  let preSubmitLatestAssistantHash = resumeSeed?.preSubmitLatestAssistantHash;
  let resumeWaitingOnly = Boolean(resumeSeed);
  if (resumeSeed) {
    const setup = await prepareFreshChat(ai, state, stage, vacancyId, aiTaskId, activeSettings, "timeout_recovery");
    if (setup.kind !== "success") return { ...adapterFailure(setup), deepSeekSpaceId };
    preSubmitAssistantCount = 0;
    preSubmitLatestAssistantHash = undefined;
    resumeWaitingOnly = false;
  }
  const startAttemptNumber = stage === "native_test_answer" ? (state.currentNativeTest?.attemptCount ?? 0) + 1 : 1;
  const aiAttemptRecords: AiAttemptRecord[] = [];
  for (let attemptNumber = startAttemptNumber; attemptNumber < startAttemptNumber + maxAttempts; attemptNumber += 1) {
    const operationId = `op_${stage}_${vacancyId}_${attemptNumber}`;
    const attemptStartedAt = new Date().toISOString();
    const command = { commandId: DEEPSEEK_COMMAND_IDS.submitPrompt, operationId, sessionId: state.sessionId, correlationId: state.correlationId, controlEpoch: state.controlEpoch, aiTaskId, deepSeekSpaceId, stage, promptText: prompt.text, promptHash: prompt.promptHash, settings: activeSettings, timeoutMs: 300000, attemptNumber, preSubmitAssistantCount, preSubmitLatestAssistantHash, resumeWaitingOnly };
    const answer = await ai.runStage(command);
    const attemptFinishedAt = new Date().toISOString();
    if (answer.kind !== "success") {
      const retryable = shouldRetryAdapterFailure(answer, attemptNumber, startAttemptNumber, maxAttempts);
      aiAttemptRecords.push(aiAttemptRecordForAdapterFailure({ state, stage, vacancyId, aiTaskId, operationId, attemptNumber, promptHash: prompt.promptHash, timeoutMs: command.timeoutMs, createdAt: attemptStartedAt, updatedAt: attemptFinishedAt, answer, retryScheduled: retryable }));
      const waitSeed = deepSeekWaitSeedFromAdapterFailure(answer);
      if (waitSeed) {
        preSubmitAssistantCount = waitSeed.preSubmitAssistantCount;
        preSubmitLatestAssistantHash = waitSeed.preSubmitLatestAssistantHash;
        resumeWaitingOnly = true;
      }
      if (answer.kind === "retryable_infrastructure_error" && isDeepSeekProviderRateLimitReason(answer.reason)) return withAiAttemptRecords({ ...adapterFailure(answer), deepSeekSpaceId }, aiAttemptRecords);
      if (canUseInstantFallbackAfterProviderBusy(answer, stage, configuredSettings, providerFallbackUsed)) {
        const fallbackSetup = await prepareFreshChat(ai, state, stage, vacancyId, aiTaskId, instantFallbackSettings(), "instant_fallback");
        if (fallbackSetup.kind === "success") {
          providerFallbackUsed = "instant_after_provider_busy";
          activeSettings = instantFallbackSettings();
          preSubmitAssistantCount = 0;
          preSubmitLatestAssistantHash = undefined;
          resumeWaitingOnly = false;
          continue;
        }
        const failure = adapterFailure(fallbackSetup);
        return withAiAttemptRecords({
          ...failure,
          deepSeekSpaceId,
          diagnosticsNotes: [...(failure.diagnosticsNotes ?? []), `instant_fallback_triggered_by:${adapterFailureReason(answer)}`],
        }, aiAttemptRecords);
      }
      if (shouldSkipCurrentVacancyAfterProviderBusy(answer, attemptNumber, startAttemptNumber, maxAttempts, providerFallbackUsed)) {
        return withAiAttemptRecords({
          accepted: false as const,
          reason: PROVIDER_BUSY_CURRENT_VACANCY_SKIPPED_REASON,
          retryable: false,
          answerHash: undefined,
          evidenceRefs: adapterFailureEvidenceRefs(answer),
          diagnosticsNotes: [...(adapterFailureDiagnosticsNotes(answer) ?? []), "current_vacancy_skipped_after_provider_busy"],
        }, aiAttemptRecords);
      }
      // A timeout means the page-agent/chat state is no longer trustworthy. Reusing
      // that conversation can bind the next answer to the wrong vacancy, even when
      // the adapter did not manage to return its pre-submit counters.
      if (retryable && answer.kind === "timeout") {
        const setup = await prepareFreshChat(ai, state, stage, vacancyId, aiTaskId, activeSettings, "timeout_recovery");
        if (setup.kind !== "success") return withAiAttemptRecords({ ...adapterFailure(setup), deepSeekSpaceId }, aiAttemptRecords);
        preSubmitAssistantCount = 0;
        preSubmitLatestAssistantHash = undefined;
        resumeWaitingOnly = false;
      }
      if (retryable) continue;
      return withAiAttemptRecords({ ...adapterFailure(answer), deepSeekSpaceId }, aiAttemptRecords);
    }
    if (answer.observation.aiTaskId !== aiTaskId || answer.observation.operationId !== operationId || answer.observation.attemptNumber !== attemptNumber || answer.observation.bindingEvidence.promptHash !== prompt.promptHash) {
      const retryScheduled = attemptNumber < startAttemptNumber + maxAttempts - 1;
      aiAttemptRecords.push(aiAttemptRecordForBoundAnswer({ state, stage, vacancyId, aiTaskId, operationId, attemptNumber, promptHash: prompt.promptHash, timeoutMs: command.timeoutMs, createdAt: attemptStartedAt, updatedAt: attemptFinishedAt, answer, status: retryScheduled ? "not_accepted_retrying" : "reset_required", validatorOutcome: { accepted: false, reason: "answer_unbound" }, retryScheduled }));
      if (!retryScheduled) return withAiAttemptRecords({ accepted: false as const, reason: "answer_unbound", retryable: false, answerHash: answer.observation.answerHash }, aiAttemptRecords);
      continue;
    }
    preSubmitAssistantCount = Math.max(preSubmitAssistantCount, answer.observation.bindingEvidence.assistantAnswerIndex);
    preSubmitLatestAssistantHash = answer.observation.answerHash;
    resumeWaitingOnly = false;
    if (isExactDeepSeekLocalRefusal(answer.observation.text)) {
      aiAttemptRecords.push(aiAttemptRecordForBoundAnswer({ state, stage, vacancyId, aiTaskId, operationId, attemptNumber, promptHash: prompt.promptHash, timeoutMs: command.timeoutMs, createdAt: attemptStartedAt, updatedAt: attemptFinishedAt, answer, status: "refused", validatorOutcome: { accepted: false, reason: "provider_refusal_local" }, refusalObserved: true }));
      return withAiAttemptRecords({ accepted: false as const, reason: "provider_refusal_local", retryable: false, answerHash: answer.observation.answerHash }, aiAttemptRecords);
    }
    const accepted = validateHhAiStageResult(kind, answer.observation.text, attemptNumber, state);
    const retryScheduled = !accepted.accepted && accepted.retryable && attemptNumber < startAttemptNumber + maxAttempts - 1;
    aiAttemptRecords.push(aiAttemptRecordForBoundAnswer({
      state,
      stage,
      vacancyId,
      aiTaskId,
      operationId,
      attemptNumber,
      promptHash: prompt.promptHash,
      timeoutMs: command.timeoutMs,
      createdAt: attemptStartedAt,
      updatedAt: attemptFinishedAt,
      answer,
      status: accepted.accepted ? "accepted" : retryScheduled ? "not_accepted_retrying" : "local_ai_error",
      validatorOutcome: accepted.accepted ? { accepted: true } : { accepted: false, reason: accepted.reason },
      retryScheduled,
    }));
    if (accepted.accepted || !accepted.retryable || attemptNumber >= startAttemptNumber + maxAttempts - 1) return accepted.accepted
      ? withAiAttemptRecords({ ...accepted, answerHash: answer.observation.answerHash, providerFallbackUsed, diagnosticsNotes: providerFallbackUsed ? [DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.providerBusyInstantAvailable, "instant_fallback_used_for_current_vacancy"] : undefined }, aiAttemptRecords)
      : withAiAttemptRecords({ ...accepted, answerHash: answer.observation.answerHash }, aiAttemptRecords);
  }
  return withAiAttemptRecords({ accepted: false as const, reason: "ai_stage_attempt_budget_exhausted", retryable: false, answerHash: undefined }, aiAttemptRecords);
}

type DeepSeekResumeSeed = { preSubmitAssistantCount: number; preSubmitLatestAssistantHash?: string };

function hasPriorProviderRateLimit(state: RuntimeState, aiTaskId: string, promptHash: string): boolean {
  for (let index = state.aiAttemptRecords.length - 1; index >= 0; index -= 1) {
    const record = state.aiAttemptRecords[index]!;
    if (record.aiTaskId !== aiTaskId || record.promptHash !== promptHash) continue;
    if (record.status === "accepted") return false;
    if (record.validatorOutcome?.reason === DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.providerRateLimitedTooFrequent) return true;
  }
  return false;
}

function deepSeekResumeSeed(state: RuntimeState, aiTaskId: string, promptHash: string): DeepSeekResumeSeed | undefined {
  return [...state.aiAttemptRecords]
    .reverse()
    .find((record) => record.aiTaskId === aiTaskId
      && record.promptHash === promptHash
      && record.promptInsertedExact === true
      && (record.status === "timed_out" || record.status === "not_accepted_retrying" || record.status === "provider_health_observed")
      && typeof record.bindingEvidence?.preSubmitAssistantCount === "number")
    ?.bindingEvidence as DeepSeekResumeSeed | undefined;
}

function priorBoundAnswerWaits(state: RuntimeState, aiTaskId: string, promptHash: string): number {
  return state.aiAttemptRecords.filter((record) => record.aiTaskId === aiTaskId
    && record.promptHash === promptHash
    && record.promptInsertedExact === true
    && typeof record.bindingEvidence?.preSubmitAssistantCount === "number"
    && (record.status === "timed_out" || record.status === "not_accepted_retrying" || record.status === "provider_health_observed")
    && (record.validatorOutcome?.reason === DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.waitForBoundAnswer
      || record.validatorOutcome?.reason === DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.generationInProgress)).length;
}

function deepSeekWaitSeedFromAdapterFailure(answer: Exclude<AdapterCommandResult<unknown>, { kind: "success" }>): DeepSeekResumeSeed | undefined {
  const diagnostics = adapterDiagnostics(answer).deepSeek;
  if (!diagnostics?.promptInsertedExact && !diagnostics?.resumeWaitingOnly) return undefined;
  if (typeof diagnostics.preSubmitAssistantCount !== "number") return undefined;
  const reason = adapterFailureReason(answer);
  if (reason !== DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.waitForBoundAnswer && reason !== DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.generationInProgress) return undefined;
  return {
    preSubmitAssistantCount: diagnostics.preSubmitAssistantCount,
    preSubmitLatestAssistantHash: diagnostics.preSubmitLatestAssistantHash,
  };
}

function maxAttemptsForStage(stage: DeepSeekStage): number {
  return stage === "native_test_answer" ? 1 : 3;
}

function shouldRetryAdapterFailure(
  answer: Exclude<AdapterCommandResult<unknown>, { kind: "success" }>,
  attemptNumber: number,
  startAttemptNumber: number,
  maxAttempts: number,
): boolean {
  if (DEAD_DEEPSEEK_BRIDGE_REASONS.has(adapterFailureReason(answer))) return false;
  return (answer.kind === "retryable_infrastructure_error" || answer.kind === "timeout")
    && attemptNumber < startAttemptNumber + maxAttempts - 1;
}

async function prepareFreshChat(
  ai: AiProviderPort,
  state: RuntimeState,
  stage: DeepSeekStage,
  vacancyId: string,
  aiTaskId: string,
  settings: DeepSeekSettings,
  suffix: "fresh_chat" | "instant_fallback" | "timeout_recovery",
) {
  return ai.prepareFreshChat({
      commandId: suffix === "fresh_chat" ? DEEPSEEK_COMMAND_IDS.createFreshChat : DEEPSEEK_COMMAND_IDS.resetWithFreshChat,
      operationId: `op_${stage}_${vacancyId}_${suffix}`,
      sessionId: state.sessionId,
      correlationId: state.correlationId,
      controlEpoch: state.controlEpoch,
      aiTaskId,
      deepSeekSpaceId: deepSeekSpaceIdForVacancy(state, vacancyId),
      settings,
      timeoutMs: 120000,
    });
}

function canUseInstantFallbackAfterProviderBusy(
  answer: Exclude<AdapterCommandResult<unknown>, { kind: "success" }>,
  stage: DeepSeekStage,
  configuredSettings: DeepSeekSettings,
  providerFallbackUsed: HhAiStageSuccess["providerFallbackUsed"] | undefined,
): boolean {
  return answer.kind === "retryable_infrastructure_error"
    && isDeepSeekProviderBusyInstantReason(answer.reason)
    && !providerFallbackUsed
    && stage !== "native_test_answer"
    && (configuredSettings.responseMode === "expert" || configuredSettings.deepThinkEnabled);
}

function instantFallbackSettings(): DeepSeekSettings {
  return { responseMode: "instant", deepThinkEnabled: false, searchEnabled: false };
}

function shouldSkipCurrentVacancyAfterProviderBusy(
  answer: Exclude<AdapterCommandResult<unknown>, { kind: "success" }>,
  attemptNumber: number,
  startAttemptNumber: number,
  maxAttempts: number,
  providerFallbackUsed: HhAiStageSuccess["providerFallbackUsed"] | undefined,
): boolean {
  if (answer.kind !== "retryable_infrastructure_error" || !isDeepSeekProviderBusyInstantReason(answer.reason)) return false;
  return providerFallbackUsed === "instant_after_provider_busy"
    || attemptNumber >= startAttemptNumber + maxAttempts - 1;
}

function adapterFailure(answer: Exclude<AdapterCommandResult<unknown>, { kind: "success" }>): HhAiStageFailure {
  const providerHealthStatus = providerHealthStatusForAdapterResult(answer);
  return {
    accepted: false,
    reason: adapterFailureReason(answer),
    retryable: false,
    ...(answer.kind === "local_blocker" && answer.retryAt ? { retryAt: answer.retryAt } : {}),
    answerHash: undefined,
    providerHealthStatus: providerHealthStatus ?? undefined,
    evidenceRefs: adapterFailureEvidenceRefs(answer),
    diagnosticsNotes: adapterFailureDiagnosticsNotes(answer),
  };
}

function withAiAttemptRecords<T extends HhAiStageCommandResult>(result: T, aiAttemptRecords: AiAttemptRecord[]): T {
  return aiAttemptRecords.length ? { ...result, aiAttemptRecords } : result;
}

function deepSeekSpaceIdForVacancy(state: RuntimeState, vacancyId: string): string | undefined {
  const assigned = state.deepSeekSpacePool.assignments[vacancyId];
  return assigned && eligibleDeepSeekSpaceIds(state.deepSeekSpacePool).includes(assigned)
    ? assigned
    : activeDeepSeekSpaceId(state.deepSeekSpacePool);
}

export function hhAiTaskIdForStage(state: RuntimeState, stage: DeepSeekStage): string {
  const vacancyId = state.currentVacancy?.vacancyId ?? "unknown_vacancy";
  const deepSeekSpaceId = deepSeekSpaceIdForVacancy(state, vacancyId);
  return `ai_${state.sessionId}_${vacancyId}${deepSeekSpaceId ? `_${deepSeekSpaceId}` : ""}_${stage}`;
}

function aiAttemptRecordForAdapterFailure(input: {
  state: RuntimeState;
  stage: DeepSeekStage;
  vacancyId: string;
  aiTaskId: string;
  operationId: string;
  attemptNumber: number;
  promptHash: string;
  timeoutMs: number;
  createdAt: string;
  updatedAt: string;
  answer: Exclude<AdapterCommandResult<unknown>, { kind: "success" }>;
  retryScheduled?: boolean;
}): AiAttemptRecord {
  const providerHealthStatus = providerHealthStatusForAdapterResult(input.answer);
  const reason = adapterFailureReason(input.answer);
  const diagnostics = adapterDiagnostics(input.answer);
  return {
    aiAttemptId: `ai_attempt_${input.aiTaskId}_${input.attemptNumber}`,
    aiTaskId: input.aiTaskId,
    sessionId: input.state.sessionId,
    vacancyId: input.vacancyId,
    deepSeekSpaceId: deepSeekSpaceIdForVacancy(input.state, input.vacancyId),
    stage: input.stage,
    operationId: input.operationId,
    attemptNumber: input.attemptNumber,
    status: input.answer.kind === "timeout" ? "timed_out" : providerHealthStatus ? "provider_health_observed" : input.retryScheduled ? "not_accepted_retrying" : "local_ai_error",
    promptHash: input.promptHash,
    promptInputSnapshotId: `${input.aiTaskId}:${input.promptHash}`,
    timeoutMs: input.timeoutMs,
    attemptDeadlineAt: new Date(Date.parse(input.createdAt) + input.timeoutMs).toISOString(),
    providerSettingsVerified: diagnostics.deepSeek?.settingsVerified,
    promptInsertedExact: diagnostics.deepSeek?.promptInsertedExact,
    sendReadinessObserved: diagnostics.deepSeek?.submitControlState === "enabled",
    bindingEvidence: {
      promptHash: input.promptHash,
      submittedPromptHash: diagnostics.deepSeek?.submittedPromptHash,
      preSubmitAssistantCount: diagnostics.deepSeek?.preSubmitAssistantCount,
      preSubmitLatestAssistantHash: diagnostics.deepSeek?.preSubmitLatestAssistantHash,
      stable: false,
    },
    providerHealthStatus: providerHealthStatus ?? undefined,
    retryScheduled: Boolean(input.retryScheduled),
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
    validatorOutcome: { accepted: false, reason },
    evidenceRefs: aiAttemptEvidenceRefs(input.promptHash, undefined, diagnostics),
  };
}

function aiAttemptRecordForBoundAnswer(input: {
  state: RuntimeState;
  stage: DeepSeekStage;
  vacancyId: string;
  aiTaskId: string;
  operationId: string;
  attemptNumber: number;
  promptHash: string;
  timeoutMs: number;
  createdAt: string;
  updatedAt: string;
  answer: Extract<AdapterCommandResult<unknown>, { kind: "success" }> & { observation: { answerHash: string; bindingEvidence: Record<string, unknown> } };
  status: AiAttemptRecord["status"];
  validatorOutcome: AiAttemptRecord["validatorOutcome"];
  retryScheduled?: boolean;
  refusalObserved?: boolean;
}): AiAttemptRecord {
  const bindingEvidence = input.answer.observation.bindingEvidence;
  return {
    aiAttemptId: `ai_attempt_${input.aiTaskId}_${input.attemptNumber}`,
    aiTaskId: input.aiTaskId,
    sessionId: input.state.sessionId,
    vacancyId: input.vacancyId,
    deepSeekSpaceId: deepSeekSpaceIdForVacancy(input.state, input.vacancyId),
    stage: input.stage,
    operationId: input.operationId,
    attemptNumber: input.attemptNumber,
    status: input.status,
    promptHash: input.promptHash,
    promptInputSnapshotId: `${input.aiTaskId}:${input.promptHash}`,
    answerHash: input.answer.observation.answerHash,
    timeoutMs: input.timeoutMs,
    attemptDeadlineAt: new Date(Date.parse(input.createdAt) + input.timeoutMs).toISOString(),
    providerSettingsVerified: input.answer.diagnostics.deepSeek?.settingsVerified,
    promptInsertedExact: input.answer.diagnostics.deepSeek?.promptInsertedExact,
    sendReadinessObserved: input.answer.diagnostics.deepSeek?.submitControlState === "enabled",
    bindingEvidence: {
      promptHash: typeof bindingEvidence.promptHash === "string" ? bindingEvidence.promptHash : undefined,
      submittedPromptHash: typeof bindingEvidence.submittedPromptHash === "string" ? bindingEvidence.submittedPromptHash : undefined,
      assistantAnswerIndex: typeof bindingEvidence.assistantAnswerIndex === "number" ? bindingEvidence.assistantAnswerIndex : undefined,
      preSubmitAssistantCount: typeof bindingEvidence.preSubmitAssistantCount === "number" ? bindingEvidence.preSubmitAssistantCount : undefined,
      preSubmitLatestAssistantHash: typeof bindingEvidence.preSubmitLatestAssistantHash === "string" ? bindingEvidence.preSubmitLatestAssistantHash : undefined,
      answerSourceMode: typeof bindingEvidence.answerSourceMode === "string" ? bindingEvidence.answerSourceMode : undefined,
      stable: bindingEvidence.stable === true,
    },
    validatorOutcome: input.validatorOutcome,
    retryScheduled: Boolean(input.retryScheduled),
    refusalObserved: Boolean(input.refusalObserved),
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
    evidenceRefs: aiAttemptEvidenceRefs(input.promptHash, input.answer.observation.answerHash, input.answer.diagnostics),
  };
}

function adapterDiagnostics(answer: Exclude<AdapterCommandResult<unknown>, { kind: "success" }>): AdapterDiagnostics {
  return answer.kind === "global_blocker_candidate" ? answer.confidenceEvidence : answer.diagnostics;
}

function aiAttemptEvidenceRefs(promptHash: string, answerHash: string | undefined, diagnostics: AdapterDiagnostics): string[] {
  return [
    `prompt_hash:${promptHash}`,
    answerHash ? `answer_hash:${answerHash}` : "",
    ...(diagnostics.evidenceRefs ?? []),
    ...(diagnostics.deepSeek?.submitControlEvidence ?? []),
    ...(diagnostics.deepSeek?.providerIdleEvidence ?? []),
    ...(diagnostics.deepSeek?.blockerEvidence ?? []),
  ].filter((value): value is string => Boolean(value));
}

function providerHealthStatusForAdapterResult(answer: Exclude<AdapterCommandResult<unknown>, { kind: "success" }>): ProviderHealthObservationRecord["status"] | null {
  return providerHealthStatusForDeepSeekAdapterFailure(answer, adapterFailureReason(answer));
}

function adapterFailureReason(answer: Exclude<AdapterCommandResult<unknown>, { kind: "success" }>): string {
  if ("reason" in answer && typeof answer.reason === "string") return answer.reason;
  if (answer.kind === "global_blocker_candidate") return answer.blockerClass;
  if (answer.kind === "timeout") return answer.operation;
  return answer.kind;
}

function adapterFailureEvidenceRefs(answer: Exclude<AdapterCommandResult<unknown>, { kind: "success" }>): string[] | undefined {
  return answer.kind === "global_blocker_candidate" ? answer.confidenceEvidence.evidenceRefs : answer.diagnostics.evidenceRefs;
}

function adapterFailureDiagnosticsNotes(answer: Exclude<AdapterCommandResult<unknown>, { kind: "success" }>): string[] | undefined {
  return answer.kind === "global_blocker_candidate" ? answer.confidenceEvidence.notes : answer.diagnostics.notes;
}
