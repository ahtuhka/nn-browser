import type { AiProviderPort } from "../../../runtime/ports/AiProviderPort";
import { countDeepSeekAssistantAnswers, readDeepSeekPageObservation, readDeepSeekProviderInterruptionSnapshot } from "../page-recognition/readDeepSeekPage";
import { readDeepSeekFreshChatSetup } from "../page-recognition/readDeepSeekFreshChatSetup";
import { clickDeepSeekSendWhenReady, insertDeepSeekPrompt } from "../dom/deepSeekComposerActions";
import { ensureDeepSeekFreshChat } from "../dom/deepSeekFreshChatActions";
import { applyDeepSeekFreshChatSettings } from "../dom/deepSeekSettingsActions";
import type { BoundStableAnswer, DeepSeekPageObservation } from "../contracts/deepseekObservations";
import { DEEPSEEK_PROVIDER_INTERRUPTION_REASONS } from "../contracts/deepSeekProviderInterruptionPolicy";
import { stableHash } from "../../../prompts/stableHash";
import type { AdapterDiagnostics, DeepSeekCommandDiagnostics } from "../../../runtime/contracts/AdapterCommandResult";

export type DeepSeekAdapterOptions = {
  answerStableMs?: number;
  pollIntervalMs?: number;
  freshChatTimeoutMs?: number;
  isCancelled?: () => boolean;
  throwIfCancelled?: () => void;
};

export const DEFAULT_DEEPSEEK_ANSWER_STABLE_MS = 2000;
const DEEPSEEK_SEND_READY_TIMEOUT_MS = 30_000;

export class DeepSeekAdapter implements AiProviderPort {
  private readonly answerStableMs: number;
  private readonly pollIntervalMs: number;
  private readonly freshChatTimeoutMs: number;

  constructor(
    private readonly documentProvider: () => Document | undefined = () => globalThis.document,
    options: DeepSeekAdapterOptions = {},
  ) {
    this.answerStableMs = options.answerStableMs ?? DEFAULT_DEEPSEEK_ANSWER_STABLE_MS;
    this.pollIntervalMs = options.pollIntervalMs ?? 500;
    this.freshChatTimeoutMs = options.freshChatTimeoutMs ?? 12000;
    this.isCancelled = options.isCancelled ?? (() => false);
    this.throwIfCancelled = options.throwIfCancelled ?? (() => {
      if (this.isCancelled()) throw new Error("deepseek_bridge_job_cancelled");
    });
  }

  private readonly isCancelled: () => boolean;
  private readonly throwIfCancelled: () => void;

  prepareFreshChat: AiProviderPort["prepareFreshChat"] = async (command) => {
    const startedAt = Date.now();
    this.throwIfCancelled();
    const document = this.documentProvider();
    if (!document) return { kind: "provider_or_runtime_error", reason: "deepseek_document_unavailable", diagnostics: diagnostics(command) };
    const initialObservation = readDeepSeekPageObservation(document).observation;
    const initialBlocker = terminalPageFailure(initialObservation);
    if (initialBlocker) return { kind: "local_blocker", ...initialBlocker, retryable: false, diagnostics: diagnostics(command, initialObservation.evidenceRefs, initialObservation.diagnostics, startedAt, document, observationDiagnostics(initialObservation)) };
    const freshChat = await ensureDeepSeekFreshChat(document, Math.min(command.timeoutMs, this.freshChatTimeoutMs), this.pollIntervalMs, this.throwIfCancelled);
    this.throwIfCancelled();
    if (!freshChat.ok) {
      const observation = readDeepSeekPageObservation(document).observation;
      const blocker = terminalPageFailure(observation);
      if (blocker) return { kind: "local_blocker", ...blocker, retryable: false, diagnostics: diagnostics(command, observation.evidenceRefs, observation.diagnostics, startedAt, document, observationDiagnostics(observation)) };
      return {
        kind: "retryable_infrastructure_error",
        reason: freshChat.reason,
        diagnostics: diagnostics(command, freshChat.evidenceRefs, freshChat.diagnostics, startedAt, document, {
          configuredSettings: command.settings,
          settingsVerified: false,
          blockerEvidence: freshChat.evidenceRefs,
        }),
      };
    }
    this.throwIfCancelled();
    const settingsAction = applyDeepSeekFreshChatSettings(document, command.settings);
    const result = await waitForFreshChatSettings(document, command, Math.min(command.timeoutMs, this.freshChatTimeoutMs), this.pollIntervalMs, this.throwIfCancelled);
    this.throwIfCancelled();
    if (!result.ok) {
      const observation = readDeepSeekPageObservation(document).observation;
      const blocker = terminalPageFailure(observation);
      if (blocker) return { kind: "local_blocker", ...blocker, retryable: false, diagnostics: diagnostics(command, observation.evidenceRefs, observation.diagnostics, startedAt, document, observationDiagnostics(observation)) };
      return {
        kind: "local_blocker",
        reason: result.reason,
        retryable: false,
        diagnostics: diagnostics(command, [...freshChat.evidenceRefs, ...settingsAction.evidenceRefs, ...result.evidenceRefs], [...freshChat.diagnostics, ...settingsAction.diagnostics, ...result.diagnostics], startedAt, document, {
          configuredSettings: command.settings,
          settingsVerified: false,
          blockerEvidence: result.evidenceRefs,
        }),
      };
    }
    return { kind: "success", observation: result.observation, diagnostics: diagnostics(command, [...freshChat.evidenceRefs, ...settingsAction.evidenceRefs, ...result.observation.evidenceRefs], [...freshChat.diagnostics, ...settingsAction.diagnostics, ...result.diagnostics], startedAt, document, {
      configuredSettings: command.settings,
      observedSettings: result.observation.observedSettings,
      settingsVerified: true,
      submitControlState: result.observation.submitReady ? "enabled" : "disabled",
    }) };
  };

  runStage: AiProviderPort["runStage"] = async (command) => {
    const startedAt = Date.now();
    this.throwIfCancelled();
    const document = this.documentProvider();
    if (!document) return { kind: "provider_or_runtime_error", reason: "deepseek_document_unavailable", diagnostics: diagnostics(command) };

    if (command.resumeWaitingOnly) {
      return waitForBoundAnswer(document, command, startedAt, this.answerStableMs, this.pollIntervalMs, this.throwIfCancelled, {
        resumeWaitingOnly: true,
        preSubmitAssistantCount: command.preSubmitAssistantCount,
        preSubmitLatestAssistantHash: command.preSubmitLatestAssistantHash,
      });
    }

    const initial = readDeepSeekPageObservation(document);
    if (initial.observation.observationName === "provider_rate_limited_too_frequent") {
      return providerRateLimitedTooFrequent(command, initial.observation, startedAt, document);
    }
    if (initial.observation.observationName === "provider_busy_instant_available") {
      return providerBusyInstantAvailable(command, initial.observation, startedAt, document);
    }
    if (initial.observation.observationName === "unusable_page") {
      return unusableDeepSeekPage(command, initial.observation, startedAt, document);
    }
    const initialFailure = terminalPageFailure(initial.observation);
    if (initialFailure) return { kind: "local_blocker", ...initialFailure, retryable: false, diagnostics: diagnostics(command, initial.observation.evidenceRefs, initial.observation.diagnostics, startedAt, document, observationDiagnostics(initial.observation)) };
    if (initial.observation.observationName === "generation_in_progress") {
      return { kind: "retryable_infrastructure_error", reason: "generation_in_progress", diagnostics: diagnostics(command, initial.observation.evidenceRefs, initial.observation.diagnostics, startedAt, document, observationDiagnostics(initial.observation)) };
    }
    const preSubmitAssistantCount = countDeepSeekAssistantAnswers(document);
    const preSubmitLatestAssistantHash = initial.observation.latestAssistantText ? stableHash(initial.observation.latestAssistantText) : undefined;
    const preSubmitProviderInterruption = readDeepSeekProviderInterruptionSnapshot(document);
    this.throwIfCancelled();
    const insertion = insertDeepSeekPrompt(document, command.promptText);
    if (!insertion.ok) {
      return { kind: "retryable_infrastructure_error", reason: insertion.reason, diagnostics: diagnostics(command, insertion.evidenceRefs, insertion.diagnostics, startedAt, document, {
        promptInsertedExact: false,
        preSubmitAssistantCount,
        preSubmitLatestAssistantHash,
        blockerEvidence: insertion.evidenceRefs,
      }) };
    }

    const inserted = readDeepSeekPageObservation(document, command).observation;
    const composerPreSubmitHash = inserted.composerText ? stableHash(normalize(inserted.composerText)) : undefined;

    this.throwIfCancelled();
    const send = await clickDeepSeekSendWhenReady(document, Math.min(DEEPSEEK_SEND_READY_TIMEOUT_MS, Math.max(0, command.timeoutMs - (Date.now() - startedAt))), this.throwIfCancelled);
    this.throwIfCancelled();
    if (!send.ok) {
      const failureDiagnostics = diagnostics(command, send.evidenceRefs, send.diagnostics, startedAt, document, {
        promptInsertedExact: true,
        composerPreSubmitHash,
        submitControlState: inserted.submitReady ? "enabled" : "disabled",
        submitControlEvidence: send.evidenceRefs,
        preSubmitAssistantCount,
        preSubmitLatestAssistantHash,
        blockerEvidence: send.evidenceRefs,
      });
      if (Date.now() - startedAt >= command.timeoutMs) return { kind: "timeout", operation: send.reason, diagnostics: failureDiagnostics };
      return { kind: "retryable_infrastructure_error", reason: send.reason, diagnostics: failureDiagnostics };
    }

    return waitForBoundAnswer(document, { ...command, preSubmitAssistantCount, preSubmitLatestAssistantHash, preSubmitProviderInterruptionCount: preSubmitProviderInterruption.count, preSubmitLatestProviderInterruptionHash: preSubmitProviderInterruption.latestHash }, startedAt, this.answerStableMs, this.pollIntervalMs, this.throwIfCancelled, {
      promptInsertedExact: true,
      composerPreSubmitHash,
      submitControlState: "enabled",
      submitControlEvidence: send.evidenceRefs,
      preSubmitAssistantCount,
      preSubmitLatestAssistantHash,
    });
  };
}

async function waitForFreshChatSettings(
  document: Document,
  command: Parameters<AiProviderPort["prepareFreshChat"]>[0],
  timeoutMs: number,
  pollIntervalMs: number,
  throwIfCancelled: () => void,
): Promise<ReturnType<typeof readDeepSeekFreshChatSetup>> {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  let latest = readDeepSeekFreshChatSetup(document, command);
  while (!latest.ok && Date.now() < deadline) {
    throwIfCancelled();
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    throwIfCancelled();
    latest = readDeepSeekFreshChatSetup(document, command);
  }
  return latest;
}

async function waitForBoundAnswer(
  document: Document,
  command: Parameters<AiProviderPort["runStage"]>[0],
  startedAt: number,
  stableMs: number,
  pollIntervalMs: number,
  throwIfCancelled: () => void,
  baseDeepSeekDiagnostics: Partial<DeepSeekCommandDiagnostics> = {},
) {
  const deadline = startedAt + Math.max(0, command.timeoutMs);
  let lastObservation: DeepSeekPageObservation | undefined;
  let lastAnswerFingerprint = "";
  let lastChangedAt = Date.now();
  let stabilityPollCount = 0;
  do {
    throwIfCancelled();
    stabilityPollCount += 1;
    const { observation, boundAnswer } = readDeepSeekPageObservation(document, command);
    lastObservation = observation;
    if (observation.observationName === "provider_rate_limited_too_frequent") {
      return providerRateLimitedTooFrequent(command, observation, startedAt, document);
    }
    if (observation.observationName === "provider_busy_instant_available") {
      return providerBusyInstantAvailable(command, observation, startedAt, document);
    }
    if (observation.observationName === "unusable_page") {
      return unusableDeepSeekPage(command, observation, startedAt, document, { ...baseDeepSeekDiagnostics, stabilityPollCount });
    }
    const terminalFailure = terminalPageFailure(observation);
    if (terminalFailure) return { kind: "local_blocker" as const, ...terminalFailure, retryable: false, diagnostics: diagnostics(command, observation.evidenceRefs, observation.diagnostics, startedAt, document, { ...baseDeepSeekDiagnostics, ...observationDiagnostics(observation), stabilityPollCount }) };
    if (boundAnswer) {
      const fingerprint = `${boundAnswer.answerHash}:${boundAnswer.text.length}`;
      if (fingerprint !== lastAnswerFingerprint) {
        lastAnswerFingerprint = fingerprint;
        lastChangedAt = Date.now();
      }
      if (Date.now() - lastChangedAt >= stableMs) return success(command, boundAnswer, observation.evidenceRefs, startedAt, document, { ...baseDeepSeekDiagnostics, stabilityPollCount });
    } else if (lastAnswerFingerprint) {
      lastAnswerFingerprint = "";
      lastChangedAt = Date.now();
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    throwIfCancelled();
  } while (Date.now() < deadline);

  return {
    kind: "timeout" as const,
    operation: DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.waitForBoundAnswer,
    diagnostics: diagnostics(command, lastObservation?.evidenceRefs, lastObservation?.diagnostics ?? ["bound_answer_timeout"], startedAt, document, { ...baseDeepSeekDiagnostics, ...(lastObservation ? observationDiagnostics(lastObservation) : {}), stabilityPollCount }),
  };
}

function terminalPageFailure(observation: DeepSeekPageObservation): { reason: string; retryAt?: string } | null {
  if (observation.diagnostics.includes("provider_account_suspended")) return { reason: "account_suspended", ...(observation.accountSuspendedUntil ? { retryAt: observation.accountSuspendedUntil } : {}) };
  if (observation.observationName === "provider_blocker" || observation.observationName === "login_gate" || observation.observationName === "technical_error") return { reason: observation.observationName };
  return null;
}

function unusableDeepSeekPage(
  command: Parameters<AiProviderPort["runStage"]>[0],
  observation: DeepSeekPageObservation,
  startedAt: number,
  document?: Document,
  extraDeepSeekDiagnostics: Partial<DeepSeekCommandDiagnostics> = {},
) {
  return {
    kind: "provider_or_runtime_error" as const,
    reason: DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.documentUnavailable,
    diagnostics: diagnostics(command, observation.evidenceRefs, observation.diagnostics, startedAt, document, {
      ...extraDeepSeekDiagnostics,
      ...observationDiagnostics(observation),
    }),
  };
}

function providerBusyInstantAvailable(
  command: Parameters<AiProviderPort["runStage"]>[0],
  observation: DeepSeekPageObservation,
  startedAt: number,
  document?: Document,
) {
  return {
    kind: "retryable_infrastructure_error" as const,
    reason: DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.providerBusyInstantAvailable,
    retryAfterMs: 5000,
    diagnostics: diagnostics(command, observation.evidenceRefs, observation.diagnostics, startedAt, document, observationDiagnostics(observation)),
  };
}

function providerRateLimitedTooFrequent(
  command: Parameters<AiProviderPort["runStage"]>[0],
  observation: DeepSeekPageObservation,
  startedAt: number,
  document?: Document,
) {
  return {
    kind: "retryable_infrastructure_error" as const,
    reason: DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.providerRateLimitedTooFrequent,
    retryAfterMs: 180000,
    diagnostics: diagnostics(command, observation.evidenceRefs, observation.diagnostics, startedAt, document, observationDiagnostics(observation)),
  };
}

function success(
  command: Parameters<AiProviderPort["runStage"]>[0],
  observation: BoundStableAnswer,
  evidenceRefs: string[],
  startedAt: number,
  document?: Document,
  extraDeepSeekDiagnostics: Partial<DeepSeekCommandDiagnostics> = {},
) {
  return { kind: "success" as const, observation, diagnostics: diagnostics(command, [...evidenceRefs, ...(extraDeepSeekDiagnostics.submitControlEvidence ?? [])], [], startedAt, document, {
    ...extraDeepSeekDiagnostics,
    submittedPromptHash: observation.bindingEvidence.submittedPromptHash,
    preSubmitAssistantCount: observation.bindingEvidence.preSubmitAssistantCount,
    preSubmitLatestAssistantHash: observation.bindingEvidence.preSubmitLatestAssistantHash,
    postSubmitAssistantIndex: observation.bindingEvidence.assistantAnswerIndex,
    postSubmitAssistantHash: observation.answerHash,
    answerSourceMode: observation.bindingEvidence.answerSourceMode,
    finalAnswerPresent: observation.text.trim().length > 0,
    providerIdleEvidence: ["provider_idle:no_generation_in_progress"],
  }) };
}

function diagnostics(
  command: Parameters<AiProviderPort["prepareFreshChat"]>[0] | Parameters<AiProviderPort["runStage"]>[0],
  evidenceRefs: string[] = [],
  notes: string[] = [],
  startedAt?: number,
  document?: Document,
  extraDeepSeekDiagnostics: Partial<DeepSeekCommandDiagnostics> = {},
): AdapterDiagnostics {
  const attemptNumber = "attemptNumber" in command ? command.attemptNumber : 1;
  const stage = "stage" in command ? command.stage : undefined;
  const promptText = "promptText" in command ? command.promptText : undefined;
  const promptHash = "promptHash" in command ? command.promptHash : undefined;
  const configuredSettings = "settings" in command ? command.settings : undefined;
  return {
    operationId: command.operationId,
    commandId: command.commandId,
    confidence: "medium" as const,
    attemptNumber,
    evidenceRefs,
    notes,
    elapsedMs: startedAt ? Date.now() - startedAt : undefined,
    deepSeek: {
      aiTaskId: command.aiTaskId,
    stage,
    purpose: stage ?? "fresh_chat_setup",
      providerUrl: documentUrl(document),
      providerTitle: documentTitle(document),
      configuredSettings,
      promptHash,
      promptLength: promptText?.length,
      ...extraDeepSeekDiagnostics,
    },
  };
}

function normalize(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function observationDiagnostics(observation: DeepSeekPageObservation): Partial<DeepSeekCommandDiagnostics> {
  return {
    submitControlState: observation.submitReady ? "enabled" : observation.composerText === null ? "missing" : "disabled",
    reasoningPresent: observation.generationInProgress || observation.diagnostics.includes("generation_in_progress"),
    finalAnswerPresent: Boolean(observation.latestAssistantText?.trim()),
    providerIdleEvidence: observation.generationInProgress ? [] : ["provider_idle:no_generation_in_progress"],
    blockerEvidence: isBlockerObservation(observation) ? observation.evidenceRefs : undefined,
  };
}

function isBlockerObservation(observation: DeepSeekPageObservation): boolean {
  return observation.observationName === "provider_busy_instant_available"
    || observation.observationName === "provider_rate_limited_too_frequent"
    || observation.observationName === "provider_blocker"
    || observation.observationName === "login_gate"
    || observation.observationName === "technical_error"
    || observation.observationName === "unusable_page";
}

function documentUrl(document: Document | undefined): string | undefined {
  return document?.location?.href;
}

function documentTitle(document: Document | undefined): string | undefined {
  return document?.title || undefined;
}
