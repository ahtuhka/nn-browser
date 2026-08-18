import { createHash } from "node:crypto";
import { DEEPSEEK_BROWSER_SURFACE } from "../src/adapters/deepseek/browser-surface/deepSeekBrowserSurface";
import { DEEPSEEK_COMMAND_IDS } from "../src/adapters/deepseek/contracts/deepseekCommandIds";
import type { DeepSeekPrepareFreshChatCommand, DeepSeekRunStageCommand } from "../src/adapters/deepseek/contracts/deepseekCommands";
import type { BoundStableAnswer } from "../src/adapters/deepseek/contracts/deepseekObservations";
import type { AiStage } from "../src/domain/ai/AiStage";
import type { DeepSeekSettings } from "../src/domain/settings/DeepSeekSettings";
import type { BridgeJobEnvelope } from "../src/runtime/contracts/BridgeJobEnvelope";
import { stableHash } from "../src/prompts/stableHash";
import type { BrowserHost } from "./browserHost";
import { assertCandidateCrmPromptSafe } from "./candidateCrmPromptSafety";

export const CANDIDATE_CRM_AUTOPILOT_SESSION_ID = "candidate_crm_autopilot";
const CANDIDATE_CRM_DEEPSEEK_HEALTH_MAX_AGE_MS = 10 * 60_000;

export type CandidateCrmAiResult<T = unknown> = {
  text: string;
  value: T;
  aiInputHash: `sha256:${string}`;
  promptHash: string;
  answerHash: `sha256:${string}`;
  deepSeekSpaceId: string;
  attemptNumber: number;
  bindingEvidence: BoundStableAnswer["bindingEvidence"];
};

export type CandidateCrmAiOperation = {
  event: "operation_finished" | "operation_failed";
  provider: "deepseek";
  providerSpaceId: string;
  webContentsId: number | null;
  operationId: string;
  commandId: string;
  operationStartedAt: string;
  operationFinishedAt: string;
  errorCode: string | null;
};

export async function runCandidateCrmAi<T = string>(browser: BrowserHost, taskId: string, stage: AiStage, promptText: string, promptHash: string, settings: DeepSeekSettings, controlEpoch = 0, shouldContinue: () => boolean | Promise<boolean> = () => true, parseAnswer: (text: string) => T = ((text) => text as T), onOperation?: (operation: CandidateCrmAiOperation) => void | Promise<void>, attemptNumber = 1): Promise<CandidateCrmAiResult<T>> {
  await assertContinuation(shouldContinue);
  const roster = new Set(browser.operationalRoster().deepseekSpaceIds);
  const cached = (browser.cachedDeepSeekSpaces?.(CANDIDATE_CRM_DEEPSEEK_HEALTH_MAX_AGE_MS) ?? []).filter((space) => roster.has(space.spaceId));
  const cacheCoversRoster = [...roster].every((spaceId) => cached.some((space) => space.spaceId === spaceId));
  const scoped = (cached.some((space) => space.status === "ready") || cacheCoversRoster
    ? cached
    : await browser.inspectDeepSeekSpaces()).filter((space) => roster.has(space.spaceId));
  const ready = scoped.filter((space) => space.status === "ready");
  const passiveBackgroundStage = stage === "candidate_crm_daily_digest"
    || stage === "candidate_crm_situation_analysis"
    || stage === "candidate_crm_company_research"
    || stage === "contract_compile_from_profile";
  const userVisibleSpaceId = passiveBackgroundStage ? browser.userVisibleSpaceId?.() ?? null : null;
  const availableReady = userVisibleSpaceId ? ready.filter((space) => space.spaceId !== userVisibleSpaceId) : ready;
  await assertContinuation(shouldContinue);
  if (!availableReady.length) {
    if (ready.length && userVisibleSpaceId) throw new Error("browser_execution_busy");
    const transient = scoped.some((space) => space.status === "busy"
      || space.status === "loading"
      || space.status === "cooldown"
      || space.reason === "probe_failed"
      || space.reason === "page_loading"
      || space.reason === "technical_error"
      || space.reason === "fresh_chat_unavailable"
      || space.reason === "provider_blocker");
    throw new Error(transient ? "candidate_crm_autopilot_deepseek_failed" : "candidate_crm_autopilot_deepseek_missing");
  }
  const start = Number.parseInt(shortHash(taskId).slice(0, 8), 16) % availableReady.length;
  let lastError: unknown = new Error("candidate_crm_autopilot_deepseek_failed");
  for (let offset = 0; offset < availableReady.length; offset += 1) {
    await assertContinuation(shouldContinue);
    const spaceId = availableReady[(start + offset) % availableReady.length]!.spaceId;
    const backgroundOwnerKey = passiveBackgroundStage ? `candidate-crm-ai:${taskId}` : undefined;
    try {
      if (backgroundOwnerKey && browser.userVisibleSpaceId?.() === spaceId) throw new Error("browser_execution_busy");
      const aiTaskId = `ai_${taskId}_${spaceId}`;
      const setup: DeepSeekPrepareFreshChatCommand = { commandId: DEEPSEEK_COMMAND_IDS.createFreshChat, operationId: `candidate_crm_setup_${Date.now()}_${offset}`, sessionId: CANDIDATE_CRM_AUTOPILOT_SESSION_ID, correlationId: taskId, aiTaskId, deepSeekSpaceId: spaceId, settings, timeoutMs: 120_000 };
      const prepared = await runDeepSeekCommand(browser, setup, spaceId, 0, DEEPSEEK_BROWSER_SURFACE.rootUrl, controlEpoch, shouldContinue, backgroundOwnerKey, onOperation);
      await assertContinuation(shouldContinue);
      if (backgroundOwnerKey && browser.userVisibleSpaceId?.() === spaceId) throw new Error("browser_execution_busy");
      const command: DeepSeekRunStageCommand = { commandId: DEEPSEEK_COMMAND_IDS.submitPrompt, operationId: `candidate_crm_answer_${Date.now()}_${offset}`, sessionId: CANDIDATE_CRM_AUTOPILOT_SESSION_ID, correlationId: taskId, aiTaskId, deepSeekSpaceId: spaceId, stage, promptText, promptHash, settings, timeoutMs: 300_000, attemptNumber, preSubmitAssistantCount: 0 };
      const observed = (await runDeepSeekCommand<unknown>(browser, command, spaceId, prepared.tabId, null, controlEpoch, shouldContinue, backgroundOwnerKey, onOperation)).observation;
      await assertContinuation(shouldContinue);
      const answer = assertBoundStableAnswer(observed, command);
      assertCandidateCrmPromptSafe(answer.text);
      const value = parseAnswer(answer.text);
      return {
        text: answer.text,
        value,
        aiInputHash: sha256(promptText),
        promptHash,
        answerHash: sha256(answer.text),
        deepSeekSpaceId: spaceId,
        attemptNumber,
        bindingEvidence: answer.bindingEvidence,
      };
    } catch (error) {
      if (isExecutionInterruption(error) || isSharedExecutionFailure(error)) throw error;
      lastError = error;
    } finally {
      if (backgroundOwnerKey) browser.releaseBridgeOwner?.("deepseek", backgroundOwnerKey, spaceId);
    }
  }
  throw lastError;
}

function assertBoundStableAnswer(value: unknown, command: DeepSeekRunStageCommand): BoundStableAnswer {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("candidate_crm_autopilot_deepseek_answer_unbound");
  const answer = value as Partial<BoundStableAnswer>;
  const binding = answer.bindingEvidence;
  const preSubmitAssistantCount = command.preSubmitAssistantCount ?? 0;
  if (answer.aiTaskId !== command.aiTaskId
    || answer.operationId !== command.operationId
    || answer.stage !== command.stage
    || answer.attemptNumber !== command.attemptNumber
    || typeof answer.text !== "string"
    || !answer.text.trim()
    || answer.answerHash !== stableHash(answer.text)
    || !binding
    || binding.promptHash !== command.promptHash
    || binding.submittedPromptHash !== command.promptHash
    || binding.stable !== true
    || !Number.isSafeInteger(binding.assistantAnswerIndex)
    || binding.assistantAnswerIndex <= preSubmitAssistantCount
    || binding.preSubmitAssistantCount !== preSubmitAssistantCount
    || (binding.answerSourceMode !== "assistant_main_final" && binding.answerSourceMode !== "fixture_bound_answer")) {
    throw new Error("candidate_crm_autopilot_deepseek_answer_unbound");
  }
  return answer as BoundStableAnswer;
}

async function runDeepSeekCommand<T>(browser: BrowserHost, command: DeepSeekPrepareFreshChatCommand | DeepSeekRunStageCommand, spaceId: string, tabId: number, targetUrl: string | null, controlEpoch: number, shouldContinue: () => boolean | Promise<boolean>, backgroundOwnerKey: string | undefined, onOperation?: (operation: CandidateCrmAiOperation) => void | Promise<void>): Promise<{ observation: T; tabId: number }> {
  const payload = { ...command, controlEpoch };
  const envelope: BridgeJobEnvelope<typeof command> = {
    bridgeJobId: `deepseek_electron_${command.operationId}`,
    sessionId: command.sessionId,
    correlationId: command.correlationId,
    commandId: command.commandId,
    tabId,
    executionWorld: "isolated",
    frameMetadata: { tabId, executionWorld: "isolated" },
    timeoutMs: command.timeoutMs,
    controlEpoch,
    cancellation: { cancellationKey: command.correlationId },
    attempt: "attemptNumber" in command ? command.attemptNumber : 1,
    diagnostics: { target: "deepseek", purpose: "candidate_crm_autopilot" },
    payload,
    createdAt: new Date().toISOString(),
  };
  await assertContinuation(shouldContinue);
  let result: Awaited<ReturnType<BrowserHost["runVisibleBridge"]>> | null = null;
  try {
    result = backgroundOwnerKey
      ? await browser.runBridge("deepseek", targetUrl, envelope, backgroundOwnerKey, spaceId, "deepseek", true)
      : await browser.runVisibleBridge("deepseek", targetUrl, envelope, spaceId, "deepseek", "candidate-crm-deepseek");
    const adapter = result.adapterCommandResult as { kind?: unknown; observation?: unknown } | undefined;
    if (result.status === "cancelled") throw new Error("page_agent_pause_session");
    if (result.status !== "succeeded" || adapter?.kind !== "success") throw new Error("candidate_crm_autopilot_deepseek_failed");
    await notifyOperation(onOperation, command, spaceId, result.frameMetadata?.tabId ?? envelope.tabId, result.startedAt, result.finishedAt, null);
    return { observation: adapter.observation as T, tabId: result.frameMetadata?.tabId ?? envelope.tabId };
  } catch (error) {
    await notifyOperation(onOperation, command, spaceId, result?.frameMetadata?.tabId ?? (tabId || null), result?.startedAt ?? envelope.createdAt, result?.finishedAt ?? new Date().toISOString(), operationErrorCode(error));
    throw error;
  }
}

async function notifyOperation(observer: ((operation: CandidateCrmAiOperation) => void | Promise<void>) | undefined, command: DeepSeekPrepareFreshChatCommand | DeepSeekRunStageCommand, providerSpaceId: string, webContentsId: number | null, operationStartedAt: string, operationFinishedAt: string, errorCode: string | null): Promise<void> {
  if (!observer) return;
  await Promise.resolve(observer({ event: errorCode ? "operation_failed" : "operation_finished", provider: "deepseek", providerSpaceId, webContentsId, operationId: command.operationId, commandId: command.commandId, operationStartedAt, operationFinishedAt, errorCode })).catch(() => undefined);
}

function operationErrorCode(error: unknown): string {
  const message = error instanceof Error ? error.message : "candidate_crm_autopilot_deepseek_failed";
  const networkCode = message.match(/\bERR_[A-Z0-9_]+\b/u)?.[0];
  if (networkCode) return networkCode.toLowerCase();
  return /^[a-z0-9_:.-]{1,160}$/u.test(message) ? message : "candidate_crm_autopilot_deepseek_failed";
}

async function assertContinuation(shouldContinue: () => boolean | Promise<boolean>): Promise<void> {
  if (!await shouldContinue()) throw new Error("page_agent_pause_session");
}

function isExecutionInterruption(error: unknown): boolean {
  const code = error instanceof Error ? error.message : "";
  return code === "browser_execution_busy"
    || code === "browser_background_work_suspended"
    || code === "browser_terminal_safe_mode"
    || code === "browser_health_inspection_cancelled"
    || /^page_agent_(?:pause_session|restart_session|disposed)$/u.test(code);
}

function isSharedExecutionFailure(error: unknown): boolean {
  const code = error instanceof Error ? error.message : "";
  if (/^(?:page_agent_(?:unavailable|timeout|renderer_gone|web_contents_destroyed|send_failed)|runtime_(?:page_unavailable|owned_page_missing|target_blocked|target_not_open))$/u.test(code)) return true;
  const networkCode = code.match(/\bERR_[A-Z0-9_]+\b/u)?.[0] ?? "";
  return /^(?:ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK_CHANGED|ERR_CONNECTION_[A-Z0-9_]+|ERR_PROXY_[A-Z0-9_]+|ERR_TUNNEL_[A-Z0-9_]+)$/u.test(networkCode);
}

function shortHash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 24);
}

function sha256(value: string): `sha256:${string}` {
  return `sha256:${createHash("sha256").update(value).digest("hex")}`;
}
