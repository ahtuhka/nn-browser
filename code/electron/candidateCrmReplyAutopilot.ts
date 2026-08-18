import { createHash, randomUUID } from "node:crypto";
import type { HhCandidateCrmReplyObservation } from "../src/adapters/hh/candidate-crm/sendHhCandidateCrmReply";
import type { HhChatObservation, HhConversationMessage } from "../src/adapters/hh/candidate-crm/HhCandidateCrmObservation";
import { compareHhProviderIds } from "../src/adapters/hh/candidate-crm/collectHhCandidateCrm";
import { HH_COMMAND_IDS } from "../src/adapters/hh/contracts/hhCommandIds";
import type { HhCollectCandidateCrmCommand, HhSendCandidateCrmReplyCommand } from "../src/adapters/hh/contracts/hhCommands";
import type { CandidateCrmAiProvenance, CandidateCrmReplyReasonCode, CandidateCrmReplyResolutionAction, CandidateCrmReplyStatus, CandidateCrmReplyTask } from "../src/domain/candidate-crm/CandidateCrmSnapshot";
import { candidateCrmExternalTurnCanonicalJson, candidateCrmMessageCanonicalJson } from "../src/domain/candidate-crm/candidateCrmMessageBinding";
import { classifyCandidateCrmNoReplyDecisionRisk, classifyCandidateCrmProfessionalFactReplyRisk, classifyCandidateCrmReplyAutonomyDisposition, classifyCandidateCrmReplyGroundingRisk, classifyCandidateCrmReplyLanguageRisk, classifyCandidateCrmReplyPairRisk, classifyCandidateCrmReplyRisk, type CandidateCrmCandidateEvidence, type CandidateCrmReplyAutonomyDisposition, type CandidateCrmReplyRisk } from "../src/domain/candidate-crm/classifyCandidateCrmAutopilotRisk";
import { candidateCrmOpportunityId, candidateCrmRecruiterPromiseDeadline, isCandidateCrmOfferReviewSource, isCandidateCrmTerminalOpportunitySource } from "../src/domain/candidate-crm/projectCandidateCrm";
import { renderCandidateCrmReplyPrompt } from "../src/prompts/renderCandidateCrmPrompt";
import { parseCandidateCrmReplyPlan } from "../src/prompts/parsers/candidateCrmReplyParser";
import type { BridgeJobEnvelope } from "../src/runtime/contracts/BridgeJobEnvelope";
import type { BridgeJobResultRecord } from "../src/runtime/contracts/BridgeJobResultRecord";
import type { RuntimeSessionStore } from "../src/runtime/storage/RuntimeSessionStore";
import type { BrowserHost } from "./browserHost";
import { CANDIDATE_CRM_AUTOPILOT_SESSION_ID, runCandidateCrmAi, type CandidateCrmAiOperation } from "./candidateCrmAi";
import { buildCandidateCrmAiContext, readCandidateCrmCandidateContextRevision } from "./candidateCrmContext";
import { readCandidateCrmActionReceipts, scheduleCandidateCrmActionReceipt, settleCandidateCrmActionReceipt, type CandidateCrmActionReceiptConfirmationKind, type CandidateCrmActionReceiptStatus } from "./candidateCrmActionReceipt";
import { assertCandidateCrmPromptSafe } from "./candidateCrmPromptSafety";
import { CandidateCrmStore, type CandidateCrmEntityInput } from "./candidateCrmStore";
import {
  assertCandidateCrmAutopilotControl,
  candidateCrmAutopilotErrorCode,
  classifyCandidateCrmAutopilotFailure,
  readCandidateCrmAutopilotControl,
  readCandidateCrmConversationControl,
  readCandidateCrmOpportunityControl,
  recordCandidateCrmAutopilotEvent,
  writeCandidateCrmConversationControl,
  writeCandidateCrmOpportunityControl,
} from "./candidateCrmAutopilotControl";

type EntityLike = { entityKey: string; entityType: string; accountSpaceId: string; observedAt: string; payload: Record<string, unknown> };
type ReplyTaskRecord = Omit<CandidateCrmReplyTask, "sourceContentHash" | "approvalHash"> & {
  schemaVersion: 1;
  applicantId: string;
  sourceCreatedAt: string;
  sourceContentHash: string | null;
  sourceTurnMessageIds: string[];
  sourceTurnContentHash: string | null;
  sourceTurnStartedAt: string;
  idempotencyKey: string;
  attemptCount: number;
  nextAttemptAt: string | null;
  approvedActionHash: string | null;
};

const MAX_REPLIES_PER_RUN = 10;
const MAX_CONSECUTIVE_AUTOMATION_REPLIES = 3;
const MAX_ATTEMPTS = 3;
const TERMINAL = new Set<CandidateCrmReplyStatus>(["sent", "satisfied", "not_needed", "superseded", "disabled", "dismissed_stale", "dismissed_by_user", "failed"]);
const STATUSES = new Set<CandidateCrmReplyStatus>(["detected", "blocked_by_questionnaire", "answering", "waiting_recruiter", "awaiting_user", "sending", "reconciling", "sent", "satisfied", "not_needed", "superseded", "disabled", "dismissed_stale", "dismissed_by_user", "retry_wait", "failed"]);
const REPLY_REASON_CODES = new Set<CandidateCrmReplyReasonCode>(["acknowledgement_only", "recruiter_will_follow_up", "conversation_closed", "automated_status", "duplicate_or_non_actionable", "high_stakes_commitment", "missing_candidate_fact", "ambiguous_request", "sensitive_information", "conflicting_context", "structured_action_required", "automation_loop_guard"]);
const OFFER_REVIEW_QUESTION = "Работодатель перевёл возможность на этап предложения. NN не принимает условия и не отвечает за вас — откройте предложение и решите лично, что делать дальше.";

export async function readCandidateCrmReplyTasks(store: CandidateCrmStore, accountSpaceIds?: ReadonlySet<string>): Promise<CandidateCrmReplyTask[]> {
  return (await store.readEntities("chat_reply", accountSpaceIds)).map(parseTask).map(projectTask).sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
}

export async function syncCandidateCrmReplyTasks(store: CandidateCrmStore, accountSpaceIds?: ReadonlySet<string>): Promise<void> {
  await syncTasks(store, accountSpaceIds);
}

export async function retryCandidateCrmReply(store: CandidateCrmStore, taskId: string): Promise<void> {
  if (!/^chat_reply_[a-f0-9]{24}$/u.test(taskId)) throw new Error("candidate_crm_reply_id_invalid");
  const entity = (await store.readEntities("chat_reply")).find((candidate) => candidate.payload.taskId === taskId);
  if (!entity) throw new Error("candidate_crm_reply_not_found");
  const task = parseTask(entity);
  if (task.status === "sending" || task.status === "reconciling") throw new Error("candidate_crm_reply_send_uncertain");
  if (task.status === "sent" || task.status === "satisfied" || task.status === "not_needed" || task.status === "superseded" || task.status === "dismissed_stale" || task.status === "dismissed_by_user") throw new Error("candidate_crm_reply_already_terminal");
  const now = new Date().toISOString();
  await writeTask(store, { ...task, status: "detected", updatedAt: now, phaseStartedAt: null, lastProgressAt: now, answerText: null, factRefs: [], aiProvenance: null, approvedActionHash: null, sentMessageId: null, attemptCount: 0, nextAttemptAt: null, lastErrorCode: null, decisionReasonCode: null, userQuestion: null });
}

export async function resolveCandidateCrmReply(browser: BrowserHost, store: CandidateCrmStore, taskId: string, action: CandidateCrmReplyResolutionAction, actionHash?: string): Promise<void> {
  if (!/^chat_reply_[a-f0-9]{24}$/u.test(taskId)) throw new Error("candidate_crm_reply_id_invalid");
  const entity = (await store.readEntities("chat_reply")).find((candidate) => candidate.payload.taskId === taskId);
  if (!entity) throw new Error("candidate_crm_reply_not_found");
  const task = parseTask(entity);
  if (action === "approve") {
    const expectedHash = replyActionHash(task);
    if (task.status !== "awaiting_user" || task.lastErrorCode !== "candidate_crm_reply_review_required" || !expectedHash || actionHash !== expectedHash) throw new Error("candidate_crm_reply_approval_stale");
    const control = await readCandidateCrmAutopilotControl(store);
    if (control.mode !== "review" || !control.armed || control.controlEpoch !== task.controlEpoch) throw new Error("candidate_crm_reply_approval_stale");
    await assertReplyReviewLease(browser, store, task);
    const now = new Date().toISOString();
    const approved = { ...task, status: "detected" as const, approvedActionHash: expectedHash, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null, lastErrorCode: null, userQuestion: null };
    await writeTask(store, approved);
    await recordCandidateCrmAutopilotEvent(store, runEvent(approved, "control_applied", approved.status));
    return;
  }
  const reviewable = task.status === "awaiting_user" || task.status === "sending" || task.status === "reconciling";
  if (!reviewable) throw new Error("candidate_crm_reply_not_reviewable");
  if (action === "dismiss") {
    const now = new Date().toISOString();
    const uncertainty = task.status === "sending" || task.status === "reconciling";
    const dismissed = { ...task, status: "dismissed_by_user" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null, lastErrorCode: uncertainty ? "candidate_crm_reply_uncertainty_tracking_stopped_by_user" : "candidate_crm_reply_dismissed_by_user" };
    await writeTask(store, dismissed);
    await recordCandidateCrmAutopilotEvent(store, runEvent(dismissed, "dismissed", dismissed.status));
    return;
  }
  if (action !== "recheck") throw new Error("candidate_crm_reply_resolution_invalid");
  await syncTasks(store);
  const refreshedEntity = (await store.readEntities("chat_reply")).find((candidate) => candidate.payload.taskId === taskId);
  if (!refreshedEntity) throw new Error("candidate_crm_reply_not_found");
  await recheckReplyConversation(browser, store, parseTask(refreshedEntity));
}

async function recheckReplyConversation(browser: BrowserHost, store: CandidateCrmStore, task: ReplyTaskRecord): Promise<void> {
  try {
    await assertReplyReviewLease(browser, store, task);
    const operationId = `candidate_crm_reply_review_${Date.now()}_${randomUUID().slice(0, 8)}`;
    const command: HhCollectCandidateCrmCommand = {
      commandId: HH_COMMAND_IDS.collectCandidateCrm,
      operationId,
      sessionId: CANDIDATE_CRM_AUTOPILOT_SESSION_ID,
      correlationId: task.taskId,
      controlEpoch: task.controlEpoch,
      surface: "chat",
      cutoffAt: new Date(Math.max(0, Date.parse(task.sourceTurnStartedAt) - 1_000)).toISOString(),
      chatId: task.chatId,
      applicantId: task.applicantId,
    };
    const envelope: BridgeJobEnvelope<typeof command> = { bridgeJobId: `hh_electron_${operationId}`, sessionId: command.sessionId, correlationId: command.correlationId, commandId: command.commandId, tabId: 0, executionWorld: "isolated", frameMetadata: { tabId: 0, executionWorld: "isolated" }, timeoutMs: 90_000, controlEpoch: task.controlEpoch, cancellation: { cancellationKey: task.taskId }, attempt: task.attemptCount + 1, diagnostics: { target: "hh", purpose: "candidate_crm_reply_manual_review" }, payload: command, createdAt: new Date().toISOString() };
    const ownerKey = `candidate-crm-reply-review:${task.taskId}`;
    let result: BridgeJobResultRecord | null = null;
    try {
      result = await browser.runBridge("hh", `https://hh.ru/chat/${task.chatId}`, envelope, ownerKey, task.accountSpaceId, "hh", true);
      const adapter = result.adapterCommandResult as { kind?: unknown; observation?: unknown } | undefined;
      const candidate = adapter?.observation as Partial<HhChatObservation> | undefined;
      if (result.status !== "succeeded" || adapter?.kind !== "success" || candidate?.observationName !== "candidate_crm_observed" || candidate.surface !== "chat" || candidate.status !== "ready" || candidate.chatId !== task.chatId || !Array.isArray(candidate.messages)) throw new Error("candidate_crm_reply_reconciliation_unavailable");
      await recordHhOperation(store, task, command, envelope.createdAt, result, null);
      await assertReplyReviewLease(browser, store, task);
      const observedAt = candidate.observedAt && Number.isFinite(Date.parse(candidate.observedAt)) ? candidate.observedAt : new Date().toISOString();
      const messageEntities = candidate.messages.map((message) => conversationMessageEntity(task, message, observedAt));
      await store.upsertEntities(messageEntities);
      await assertReplyReviewLease(browser, store, task, true);
      const reconciliation = reconcileStoredReply(task, messageEntities as EntityLike[]);
      const now = new Date().toISOString();
      const evidenceRefs = reconciliation.evidenceRef && !task.evidenceRefs.includes(reconciliation.evidenceRef) ? [...task.evidenceRefs, reconciliation.evidenceRef] : task.evidenceRefs;
      const unresolved = reconciliation.status === "reconciling";
      const status = unresolved && task.status === "awaiting_user" ? "awaiting_user" as const : reconciliation.status;
      const updated = { ...task, status, sentMessageId: reconciliation.sentMessageId, evidenceRefs, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null, lastErrorCode: unresolved ? task.status === "awaiting_user" ? "candidate_crm_reply_manual_action_not_found" : "candidate_crm_reply_unconfirmed_manual_review" : null };
      await writeTask(store, updated);
      const event = unresolved ? status === "awaiting_user" ? "needs_help" : "mutation_uncertain" : status === "sent" ? "mutation_confirmed" : status === "superseded" ? "dismissed" : "completed";
      await recordCandidateCrmAutopilotEvent(store, runEvent(updated, event, updated.status));
    } catch (error) {
      await recordHhOperation(store, task, command, envelope.createdAt, result, error);
      throw error;
    } finally {
      browser.releaseBridgeOwner?.("hh", ownerKey, task.accountSpaceId);
    }
  } catch (error) {
    if (isLostIdentityOrLease(error)) throw error;
    const now = new Date().toISOString();
    const awaiting = task.status === "awaiting_user";
    const updated = { ...task, status: awaiting ? "awaiting_user" as const : "reconciling" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null, lastErrorCode: "candidate_crm_reply_recheck_unavailable" };
    await writeTask(store, updated);
    await recordCandidateCrmAutopilotEvent(store, runEvent(updated, awaiting ? "needs_help" : "mutation_uncertain", updated.status));
  }
}

export async function setCandidateCrmConversationAutopilot(store: CandidateCrmStore, conversationId: string, enabled: boolean): Promise<string[]> {
  if (!conversationId || conversationId.length > 512 || /[\u0000-\u001f\u007f]/u.test(conversationId)) throw new Error("candidate_crm_invalid_conversation_id");
  const conversation = (await store.readEntities("conversation")).find((entity) => `${entity.accountSpaceId}:conversation:${entity.payload.chatId}` === conversationId);
  const chatId = optionalText(conversation?.payload.chatId);
  if (!conversation || !chatId) throw new Error("candidate_crm_conversation_not_found");
  const now = new Date().toISOString();
  const control = await writeCandidateCrmConversationControl(store, conversationId, conversation.accountSpaceId, chatId, enabled);
  const updates: CandidateCrmEntityInput[] = [];
  const cancellationKeys: string[] = [];
  for (const entity of await store.readEntities("chat_reply")) {
    const task = parseTask(entity);
    if (task.accountSpaceId !== conversation.accountSpaceId || task.chatId !== chatId) continue;
    cancellationKeys.push(task.taskId);
    if (!enabled && !TERMINAL.has(task.status) && task.status !== "sending" && task.status !== "reconciling") updates.push(taskEntity({ ...task, status: "disabled", updatedAt: now, phaseStartedAt: null, lastProgressAt: now, conversationRevision: control.revision, nextAttemptAt: null }));
    if (enabled && task.status === "disabled") updates.push(taskEntity({ ...task, status: "detected", updatedAt: now, phaseStartedAt: null, lastProgressAt: now, conversationRevision: control.revision, attemptCount: 0, nextAttemptAt: null, lastErrorCode: null }));
  }
  for (const entity of await store.readEntities("questionnaire")) {
    if (entity.accountSpaceId !== conversation.accountSpaceId || entity.payload.chatId !== chatId) continue;
    const taskId = optionalText(entity.payload.taskId);
    if (taskId) cancellationKeys.push(taskId);
    const status = entity.payload.status;
    if (!enabled && !["submitting", "submitted", "submission_uncertain", "dismissed_stale", "disabled"].includes(String(status))) updates.push({ ...entity, observedAt: now, payload: { ...entity.payload, status: "disabled", updatedAt: now, phaseStartedAt: null, lastProgressAt: now, conversationRevision: control.revision, nextAttemptAt: null } });
    if (enabled && status === "disabled") updates.push({ ...entity, observedAt: now, payload: { ...entity.payload, status: "detected", updatedAt: now, phaseStartedAt: null, lastProgressAt: now, conversationRevision: control.revision, attemptCount: 0, nextAttemptAt: null, lastErrorCode: null } });
  }
  await store.upsertEntities(updates);
  return [...new Set(cancellationKeys)];
}

export async function setCandidateCrmOpportunityAutopilot(store: CandidateCrmStore, opportunityId: string, enabled: boolean): Promise<string[]> {
  const opportunity = (await store.readSnapshot()).opportunities.find((candidate) => candidate.opportunityId === opportunityId);
  if (!opportunity) throw new Error("candidate_crm_opportunity_not_found");
  const now = new Date().toISOString();
  const control = await writeCandidateCrmOpportunityControl(store, opportunityId, opportunity.accountSpaceId, enabled);
  const updates: CandidateCrmEntityInput[] = [];
  const cancellationKeys: string[] = [];
  for (const entity of await store.readEntities("chat_reply")) {
    const task = parseTask(entity);
    if (task.accountSpaceId !== opportunity.accountSpaceId || task.opportunityId !== opportunityId) continue;
    cancellationKeys.push(task.taskId);
    if (!enabled && !TERMINAL.has(task.status) && task.status !== "sending" && task.status !== "reconciling") updates.push(taskEntity({ ...task, status: "disabled", updatedAt: now, phaseStartedAt: null, lastProgressAt: now, opportunityRevision: control.revision, nextAttemptAt: null }));
    if (enabled && task.status === "disabled") updates.push(taskEntity({ ...task, status: "detected", updatedAt: now, phaseStartedAt: null, lastProgressAt: now, opportunityRevision: control.revision, attemptCount: 0, nextAttemptAt: null, lastErrorCode: null }));
  }
  for (const entity of await store.readEntities("questionnaire")) {
    if (entity.accountSpaceId !== opportunity.accountSpaceId || entity.payload.opportunityId !== opportunityId) continue;
    const taskId = optionalText(entity.payload.taskId);
    if (taskId) cancellationKeys.push(taskId);
    const status = entity.payload.status;
    if (!enabled && !["submitting", "submitted", "submission_uncertain", "dismissed_stale", "disabled"].includes(String(status))) updates.push({ ...entity, observedAt: now, payload: { ...entity.payload, status: "disabled", updatedAt: now, phaseStartedAt: null, lastProgressAt: now, opportunityRevision: control.revision, nextAttemptAt: null } });
    if (enabled && status === "disabled") updates.push({ ...entity, observedAt: now, payload: { ...entity.payload, status: "detected", updatedAt: now, phaseStartedAt: null, lastProgressAt: now, opportunityRevision: control.revision, attemptCount: 0, nextAttemptAt: null, lastErrorCode: null } });
  }
  await store.upsertEntities(updates);
  return [...new Set(cancellationKeys)];
}

export async function syncAndRunCandidateCrmReplyAutopilot(input: {
  browser: BrowserHost;
  store: CandidateCrmStore;
  runtimeStore?: RuntimeSessionStore;
  onCurrentTask?: (taskId: string | null) => void;
  accountSpaceIds?: ReadonlySet<string>;
  shouldContinue?: () => boolean | Promise<boolean>;
}): Promise<void> {
  let tasks = await syncTasks(input.store, input.accountSpaceIds);
  if (input.shouldContinue && !(await input.shouldContinue())) return;
  const settings = await readCandidateCrmAutopilotControl(input.store);
  if (!settings.enabled || !settings.armed) return;
  for (const task of tasks.filter((candidate) => (candidate.status === "sending" || candidate.status === "reconciling") && candidate.lastErrorCode !== "candidate_crm_reply_unconfirmed_manual_review").slice(0, MAX_REPLIES_PER_RUN)) {
    if (input.shouldContinue && !(await input.shouldContinue())) break;
    const currentSettings = await readCandidateCrmAutopilotControl(input.store);
    if (!currentSettings.enabled || !currentSettings.armed) break;
    const [conversation, opportunity] = await Promise.all([
      readCandidateCrmConversationControl(input.store, task.accountSpaceId, task.chatId),
      readCandidateCrmOpportunityControl(input.store, task.accountSpaceId, task.opportunityId),
    ]);
    const leased = { ...task, status: "reconciling" as const, controlEpoch: currentSettings.controlEpoch, conversationRevision: conversation.revision, opportunityRevision: opportunity.revision };
    await writeTask(input.store, leased);
    input.onCurrentTask?.(task.taskId);
    await reconcileUncertainReply(input.browser, input.store, leased, input.shouldContinue ?? (() => true));
  }
  tasks = await syncTasks(input.store, input.accountSpaceIds);
  for (const task of tasks.filter(processable).sort(oldestReplyTaskFirst).slice(0, MAX_REPLIES_PER_RUN)) {
    if (input.shouldContinue && !(await input.shouldContinue())) break;
    const currentSettings = await readCandidateCrmAutopilotControl(input.store);
    if (!currentSettings.enabled || !currentSettings.armed) break;
    const [conversation, opportunity] = await Promise.all([
      readCandidateCrmConversationControl(input.store, task.accountSpaceId, task.chatId),
      readCandidateCrmOpportunityControl(input.store, task.accountSpaceId, task.opportunityId),
    ]);
    const leased = { ...task, controlEpoch: currentSettings.controlEpoch, conversationRevision: conversation.revision, opportunityRevision: opportunity.revision };
    if (!conversation.enabled || !opportunity.enabled) continue;
    await writeTask(input.store, leased);
    input.onCurrentTask?.(task.taskId);
    await recordCandidateCrmAutopilotEvent(input.store, runEvent(leased, "started", leased.status));
    await processTask(input.browser, input.store, leased, input.runtimeStore, input.shouldContinue ?? (() => true));
  }
  input.onCurrentTask?.(null);
}

async function reconcileUncertainReply(browser: BrowserHost, store: CandidateCrmStore, task: ReplyTaskRecord, shouldContinue: () => boolean | Promise<boolean>): Promise<void> {
  try {
    await assertExecutionLease(browser, store, task, shouldContinue);
    const operationId = `candidate_crm_reply_reconcile_${Date.now()}_${randomUUID().slice(0, 8)}`;
    const command: HhCollectCandidateCrmCommand = {
      commandId: HH_COMMAND_IDS.collectCandidateCrm,
      operationId,
      sessionId: CANDIDATE_CRM_AUTOPILOT_SESSION_ID,
      correlationId: task.taskId,
      controlEpoch: task.controlEpoch,
      surface: "chat",
      cutoffAt: new Date(Math.max(0, Date.parse(task.sourceTurnStartedAt) - 1_000)).toISOString(),
      chatId: task.chatId,
      applicantId: task.applicantId,
    };
    const envelope: BridgeJobEnvelope<typeof command> = { bridgeJobId: `hh_electron_${operationId}`, sessionId: command.sessionId, correlationId: command.correlationId, commandId: command.commandId, tabId: 0, executionWorld: "isolated", frameMetadata: { tabId: 0, executionWorld: "isolated" }, timeoutMs: 90_000, controlEpoch: task.controlEpoch, cancellation: { cancellationKey: task.taskId }, attempt: task.attemptCount + 1, diagnostics: { target: "hh", purpose: "candidate_crm_reply_reconciliation" }, payload: command, createdAt: new Date().toISOString() };
    const observation = await runHhAutopilotOperation(browser, store, task, `https://hh.ru/chat/${task.chatId}`, command, envelope, (result) => {
      const adapter = result.adapterCommandResult as { kind?: unknown; observation?: unknown } | undefined;
      const candidate = adapter?.observation as Partial<HhChatObservation> | undefined;
      if (result.status !== "succeeded" || adapter?.kind !== "success" || candidate?.observationName !== "candidate_crm_observed" || candidate.surface !== "chat" || candidate.status !== "ready" || candidate.chatId !== task.chatId || !Array.isArray(candidate.messages)) throw new Error("candidate_crm_reply_reconciliation_unavailable");
      return candidate as HhChatObservation;
    }, false);
    await assertExecutionLease(browser, store, task, shouldContinue);
    const observedAt = observation.observedAt && Number.isFinite(Date.parse(observation.observedAt)) ? observation.observedAt : new Date().toISOString();
    const messageEntities = observation.messages.map((message) => conversationMessageEntity(task, message, observedAt));
    await store.upsertEntities(messageEntities);
    const reconciliation = reconcileStoredReply(task, messageEntities as EntityLike[]);
    const now = new Date().toISOString();
    const evidenceRefs = reconciliation.evidenceRef && !task.evidenceRefs.includes(reconciliation.evidenceRef) ? [...task.evidenceRefs, reconciliation.evidenceRef] : task.evidenceRefs;
    const unresolved = reconciliation.status === "reconciling";
    const updated = { ...task, status: reconciliation.status, sentMessageId: reconciliation.sentMessageId, evidenceRefs, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null, lastErrorCode: unresolved ? "candidate_crm_reply_unconfirmed_manual_review" : null };
    await settleOnlyUnresolvedReplyReceipt(store, task.accountSpaceId, task.taskId, replyReceiptStatus(reconciliation.status), reconciliation.sentMessageId, evidenceRefs);
    await writeTask(store, updated);
    await recordCandidateCrmAutopilotEvent(store, runEvent(updated, unresolved ? "mutation_uncertain" : "mutation_confirmed", updated.status));
  } catch (error) {
    if (isLostIdentityOrLease(error) || classifyCandidateCrmAutopilotFailure(error).kind === "control") return;
    const now = new Date().toISOString();
    const updated = { ...task, status: "reconciling" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null, lastErrorCode: "candidate_crm_reply_reconciliation_unavailable" };
    await writeTask(store, updated);
    await recordCandidateCrmAutopilotEvent(store, runEvent(updated, "mutation_uncertain", updated.status));
  }
}

async function syncTasks(store: CandidateCrmStore, accountSpaceIds?: ReadonlySet<string>): Promise<ReplyTaskRecord[]> {
  const [messageEntities, conversationEntities, negotiationEntities, overrideEntities, opportunityControlEntities, taskEntities, questionnaireEntities, settings] = await Promise.all([
    store.readEntities("message", accountSpaceIds), store.readEntities("conversation", accountSpaceIds), store.readEntities("negotiation", accountSpaceIds), store.readEntities("conversation_autopilot", accountSpaceIds), store.readEntities("opportunity_autopilot", accountSpaceIds), store.readEntities("chat_reply", accountSpaceIds), store.readEntities("questionnaire", accountSpaceIds), readCandidateCrmAutopilotControl(store),
  ]);
  const messages = messageEntities as EntityLike[];
  const conversations = conversationEntities as EntityLike[];
  const negotiations = negotiationEntities as EntityLike[];
  const overrides = new Map((overrideEntities as EntityLike[]).map((entity) => [`${entity.accountSpaceId}:${entity.payload.chatId}`, { enabled: entity.payload.enabled !== false, revision: nonnegativeIntegerOr(entity.payload.revision, nonnegativeIntegerOr(entity.payload.conversationRevision, 0)) }]));
  const opportunityControls = new Map((opportunityControlEntities as EntityLike[]).map((entity) => [optionalText(entity.payload.opportunityId), { enabled: entity.payload.enabled !== false, revision: nonnegativeIntegerOr(entity.payload.revision, 0) }]));
  const questionnaires = questionnaireEntities as EntityLike[];
  const existing = (taskEntities as EntityLike[]).map(parseTask);
  const grouped = new Map<string, EntityLike[]>();
  for (const message of messages) {
    const chatId = optionalText(message.payload.chatId);
    if (!chatId || !isConversationActor(message.payload.actorKind)) continue;
    const key = `${message.accountSpaceId}:${chatId}`;
    const bucket = grouped.get(key) ?? [];
    bucket.push(message);
    grouped.set(key, bucket);
  }
  for (const bucket of grouped.values()) bucket.sort(byCreatedAt);

  const now = new Date().toISOString();
  const updates: CandidateCrmEntityInput[] = [];
  const boundExisting = existing.map((task) => {
    const chatMessages = grouped.get(`${task.accountSpaceId}:${task.chatId}`) ?? [];
    const source = chatMessages.find((message) => message.payload.messageId === task.sourceMessageId);
    const turn = externalTurnEndingAt(chatMessages, task.sourceMessageId);
    if (!source || !turn.length) return task;
    const binding = sourceTurnBinding(turn);
    if (task.sourceContentHash
      && task.sourceTurnContentHash
      && sameStrings(task.sourceTurnMessageIds, binding.messageIds)
      && task.sourceTurnStartedAt === binding.startedAt) return task;
    const bound = {
      ...task,
      sourceContentHash: sourceMessageContentHash(source.payload),
      sourceTurnMessageIds: binding.messageIds,
      sourceTurnContentHash: binding.contentHash,
      sourceTurnStartedAt: binding.startedAt,
      evidenceRefs: [...new Set([...task.evidenceRefs, ...turn.map((message) => message.entityKey)])],
    };
    updates.push(taskEntity(bound));
    return bound;
  });
  const next = boundExisting.map((task) => {
    const key = `${task.accountSpaceId}:${task.chatId}`;
    const chatMessages = grouped.get(key) ?? [];
    const latest = chatMessages.at(-1);
    const source = chatMessages.find((message) => message.payload.messageId === task.sourceMessageId);
    const conversation = conversations.find((entity) => entity.accountSpaceId === task.accountSpaceId && entity.payload.chatId === task.chatId);
    const negotiation = negotiationForConversation(negotiations, conversation);
    const terminalOpportunity = isCandidateCrmTerminalOpportunitySource(negotiation?.payload ?? {}, conversation?.payload);
    const offerReviewRequired = isCandidateCrmOfferReviewSource(negotiation?.payload ?? {}, conversation?.payload);
    const conversationExists = Boolean(conversation);
    const sourceExists = Boolean(source);
    const opportunityControl = opportunityControls.get(task.opportunityId) ?? { enabled: true, revision: 0 };
    const enabled = (overrides.get(key)?.enabled ?? true) && opportunityControl.enabled;
    const blocked = questionnaireBlocksReply(questionnaires, task);
    const liveSourceContentHash = source ? sourceMessageContentHash(source.payload) : null;
    const liveTurn = externalTurnEndingAt(chatMessages, task.sourceMessageId);
    const liveTurnBinding = liveTurn.length ? sourceTurnBinding(liveTurn) : null;
    const sourceChanged = Boolean(liveSourceContentHash && task.sourceContentHash && (
      liveSourceContentHash !== task.sourceContentHash
      || !liveTurnBinding
      || liveTurnBinding.contentHash !== task.sourceTurnContentHash
      || liveTurnBinding.startedAt !== task.sourceTurnStartedAt
      || !sameStrings(liveTurnBinding.messageIds, task.sourceTurnMessageIds)
    ));
    if (sourceChanged && latest?.payload.messageId === task.sourceMessageId && isExternalActor(latest.payload.actorKind) && task.status !== "sent" && task.status !== "satisfied") {
      const mutationUncertain = task.status === "sending" || task.status === "reconciling";
      const status: CandidateCrmReplyStatus = mutationUncertain ? "reconciling"
        : terminalOpportunity || !conversationExists ? "dismissed_stale"
          : !enabled ? "disabled"
            : blocked ? "blocked_by_questionnaire"
              : "detected";
      const reset = { ...task, sourceContentHash: liveSourceContentHash, sourceTurnMessageIds: liveTurnBinding?.messageIds ?? task.sourceTurnMessageIds, sourceTurnContentHash: liveTurnBinding?.contentHash ?? task.sourceTurnContentHash, sourceTurnStartedAt: liveTurnBinding?.startedAt ?? task.sourceTurnStartedAt, evidenceRefs: liveTurn.length ? [...new Set([...task.evidenceRefs, ...liveTurn.map((message) => message.entityKey)])] : task.evidenceRefs, status, answerText: mutationUncertain ? task.answerText : null, factRefs: mutationUncertain ? task.factRefs : [], decisionReasonCode: mutationUncertain ? task.decisionReasonCode : null, userQuestion: mutationUncertain ? task.userQuestion : null, aiProvenance: mutationUncertain ? task.aiProvenance : null, sentMessageId: null, lastErrorCode: mutationUncertain ? "candidate_crm_reply_source_changed_during_send_manual_review" : null, idempotencyKey: mutationUncertain ? task.idempotencyKey : randomUUID(), attemptCount: mutationUncertain ? task.attemptCount : 0, nextAttemptAt: null, updatedAt: now, phaseStartedAt: null, lastProgressAt: now };
      updates.push(taskEntity(reset));
      return reset;
    }
    if (offerReviewRequired && task.status !== "sent" && task.status !== "satisfied" && task.status !== "sending" && task.status !== "reconciling") {
      const parked = task.status === "awaiting_user" && task.decisionReasonCode === "high_stakes_commitment" && task.userQuestion === OFFER_REVIEW_QUESTION
        ? task
        : { ...task, status: "awaiting_user" as const, answerText: null, factRefs: [], decisionReasonCode: "high_stakes_commitment" as const, userQuestion: OFFER_REVIEW_QUESTION, aiProvenance: null, sentMessageId: null, lastErrorCode: null, attemptCount: 0, nextAttemptAt: null, updatedAt: now, phaseStartedAt: null, lastProgressAt: now };
      if (parked !== task) updates.push(taskEntity(parked));
      return parked;
    }
    if (TERMINAL.has(task.status) && task.status !== "failed") return task;
    const reconciliation = task.status === "sending" || task.status === "reconciling" ? reconcileStoredReply(task, chatMessages) : null;
    const recruiterPromiseExpired = task.status === "waiting_recruiter" && Boolean(task.nextAttemptAt && Date.parse(task.nextAttemptAt) <= Date.now());
    const status: CandidateCrmReplyStatus = terminalOpportunity ? "dismissed_stale" : reconciliation?.status ?? (
      !conversationExists || !sourceExists ? "dismissed_stale"
      : !enabled ? "disabled"
      : !latest || latest.payload.actorKind === "candidate" ? "satisfied"
        : latest.payload.messageId !== task.sourceMessageId ? "superseded"
          : blocked ? "blocked_by_questionnaire"
            : recruiterPromiseExpired ? "awaiting_user"
            : task.status === "blocked_by_questionnaire" || task.status === "answering" ? "detected"
              : task.status);
    const revision = overrides.get(key)?.revision ?? 0;
    const sentMessageId = reconciliation?.sentMessageId ?? task.sentMessageId;
    const lastErrorCode = reconciliation && status !== "reconciling" ? null : task.lastErrorCode;
    const evidenceRefs = reconciliation?.evidenceRef && !task.evidenceRefs.includes(reconciliation.evidenceRef) ? [...task.evidenceRefs, reconciliation.evidenceRef] : task.evidenceRefs;
    const userQuestion = recruiterPromiseExpired ? "Обещанный срок ответа рекрутера прошёл. Проверьте диалог и решите, стоит ли вежливо напомнить о себе." : task.userQuestion;
    const nextAttemptAt = status === "reconciling" || status === "waiting_recruiter" ? task.nextAttemptAt : null;
    const updated = status === task.status && sentMessageId === task.sentMessageId && lastErrorCode === task.lastErrorCode && evidenceRefs === task.evidenceRefs && revision === task.conversationRevision && opportunityControl.revision === task.opportunityRevision && userQuestion === task.userQuestion && nextAttemptAt === task.nextAttemptAt ? task : { ...task, status, sentMessageId, lastErrorCode, evidenceRefs, userQuestion, conversationRevision: revision, opportunityRevision: opportunityControl.revision, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt };
    if (updated !== task) updates.push(taskEntity(updated));
    return updated;
  });
  const known = new Set(next.map((task) => task.taskId));
  for (const [key, bucket] of grouped) {
    const latest = bucket.at(-1)!;
    if (!isExternalActor(latest.payload.actorKind) || overrides.get(key)?.enabled === false) continue;
    const [accountSpaceId, chatId] = splitKey(key);
    const conversation = conversations.find((entity) => entity.accountSpaceId === accountSpaceId && entity.payload.chatId === chatId);
    const applicantId = optionalText(conversation?.payload.currentParticipantId);
    const sourceMessageId = optionalText(latest.payload.messageId);
    const sourceCreatedAt = optionalTimestamp(latest.payload.createdAt);
    if (!conversation || !applicantId || !/^\d{1,24}$/u.test(applicantId) || !sourceMessageId || !sourceCreatedAt) continue;
    const sourceTurn = externalTurnEndingAt(bucket, sourceMessageId);
    if (!sourceTurn.length) continue;
    const turnBinding = sourceTurnBinding(sourceTurn);
    const taskId = `chat_reply_${shortHash(`${key}:${sourceMessageId}`)}`;
    if (known.has(taskId)) continue;
    const negotiationTopicId = optionalText(conversation.payload.negotiationTopicId);
    const vacancyId = optionalText(conversation.payload.vacancyId);
    const negotiation = negotiations.find((entity) => entity.accountSpaceId === accountSpaceId && (entity.payload.negotiationTopicId === negotiationTopicId || entity.payload.vacancyId === vacancyId));
    if (isCandidateCrmTerminalOpportunitySource(negotiation?.payload ?? {}, conversation.payload)) continue;
    const opportunityId = candidateCrmOpportunityId(accountSpaceId, {
      vacancyId: optionalText(negotiation?.payload.vacancyId) ?? vacancyId,
      negotiationTopicId: optionalText(negotiation?.payload.negotiationTopicId) ?? negotiationTopicId,
      chatId,
    });
    const opportunityControl = opportunityControls.get(opportunityId) ?? { enabled: true, revision: 0 };
    if (!opportunityControl.enabled) continue;
    const offerReviewRequired = isCandidateCrmOfferReviewSource(negotiation?.payload ?? {}, conversation.payload);
    const oversizedTurn = sourceTurn.length > 50;
    const normalizedTurn = normalizedExternalTurnText(sourceTurn);
    const duplicateOfCompletedTurn = Boolean(normalizedTurn) && next.some((candidate) => candidate.accountSpaceId === accountSpaceId
      && candidate.chatId === chatId
      && (candidate.status === "sent" || candidate.status === "satisfied")
      && normalizedExternalTurnText(externalTurnEndingAt(bucket, candidate.sourceMessageId)) === normalizedTurn);
    const status: CandidateCrmReplyStatus = offerReviewRequired || oversizedTurn
      ? "awaiting_user"
      : duplicateOfCompletedTurn ? "not_needed"
        : questionnaireBlocksReply(questionnaires, { accountSpaceId, chatId, sourceMessageId, sourceTurnMessageIds: turnBinding.messageIds }) ? "blocked_by_questionnaire" : "detected";
    const task: ReplyTaskRecord = { schemaVersion: 1, taskId, accountSpaceId, chatId, opportunityId, applicantId, sourceMessageId, sourceCreatedAt, sourceContentHash: sourceMessageContentHash(latest.payload), sourceTurnMessageIds: turnBinding.messageIds, sourceTurnContentHash: turnBinding.contentHash, sourceTurnStartedAt: turnBinding.startedAt, sourceActor: latest.payload.actorKind, status, detectedAt: sourceCreatedAt, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, answerText: null, factRefs: [], decisionReasonCode: offerReviewRequired ? "high_stakes_commitment" : oversizedTurn ? "ambiguous_request" : duplicateOfCompletedTurn ? "duplicate_or_non_actionable" : null, userQuestion: offerReviewRequired ? OFFER_REVIEW_QUESTION : oversizedTurn ? "Во входящем ходе больше 50 сообщений. NN не стал усекать контекст и отправлять ответ вслепую — проверьте диалог вручную." : null, sentMessageId: null, lastErrorCode: null, idempotencyKey: randomUUID(), attemptCount: 0, nextAttemptAt: null, controlEpoch: settings.controlEpoch, conversationRevision: overrides.get(key)?.revision ?? 0, opportunityRevision: opportunityControl.revision, aiProvenance: null, approvedActionHash: null, evidenceRefs: sourceTurn.map((message) => message.entityKey) };
    next.push(task);
    known.add(taskId);
    updates.push(taskEntity(task));
  }
  await store.upsertEntities(updates);
  for (const task of next) {
    if (task.status !== "sent" && task.status !== "satisfied" && task.status !== "superseded") continue;
    await settleOnlyUnresolvedReplyReceipt(store, task.accountSpaceId, task.taskId, replyReceiptStatus(task.status), task.sentMessageId, task.evidenceRefs);
  }
  return next;
}

function negotiationForConversation(negotiations: readonly EntityLike[], conversation: EntityLike | undefined): EntityLike | undefined {
  if (!conversation) return undefined;
  const negotiationTopicId = optionalText(conversation.payload.negotiationTopicId);
  const vacancyId = optionalText(conversation.payload.vacancyId);
  return negotiations.find((entity) => entity.accountSpaceId === conversation.accountSpaceId
    && (entity.payload.negotiationTopicId === negotiationTopicId || Boolean(vacancyId && entity.payload.vacancyId === vacancyId)));
}

function reconcileStoredReply(task: ReplyTaskRecord, messages: readonly EntityLike[]): { status: "reconciling" | "sent" | "satisfied" | "superseded"; sentMessageId: string | null; evidenceRef: string | null } {
  const sourceIndex = messages.findIndex((message) => message.payload.messageId === task.sourceMessageId);
  if (sourceIndex < 0) return { status: "reconciling", sentMessageId: null, evidenceRef: null };
  const after = messages.slice(sourceIndex + 1);
  const confirmed = task.answerText ? after.find((message) => message.payload.actorKind === "candidate" && normalizedReplyText(message.payload.text) === normalizedReplyText(task.answerText)) : undefined;
  if (confirmed) return { status: "sent", sentMessageId: optionalText(confirmed.payload.messageId), evidenceRef: confirmed.entityKey };
  const latest = after.at(-1);
  if (latest?.payload.actorKind === "candidate") return { status: "satisfied", sentMessageId: optionalText(latest.payload.messageId), evidenceRef: latest.entityKey };
  if (latest && isExternalActor(latest.payload.actorKind)) return { status: "superseded", sentMessageId: null, evidenceRef: latest.entityKey };
  return { status: "reconciling", sentMessageId: null, evidenceRef: null };
}

function normalizedReplyText(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "";
}

function externalTurnEndingAt(messages: readonly EntityLike[], sourceMessageId: string): EntityLike[] {
  const sourceIndex = messages.findIndex((message) => message.payload.messageId === sourceMessageId && isExternalActor(message.payload.actorKind));
  if (sourceIndex < 0) return [];
  let startIndex = 0;
  for (let index = sourceIndex - 1; index >= 0; index -= 1) {
    if (messages[index]?.payload.actorKind === "candidate") {
      startIndex = index + 1;
      break;
    }
  }
  return messages.slice(startIndex, sourceIndex + 1).filter((message) => isExternalActor(message.payload.actorKind));
}

function sourceTurnBinding(messages: readonly EntityLike[]): { messageIds: string[]; contentHash: string; startedAt: string } {
  const messageIds = messages.map((message) => requiredText(message.payload.messageId, 128));
  if (!messageIds.length || messageIds.some((messageId) => !/^\d{1,24}$/u.test(messageId)) || new Set(messageIds).size !== messageIds.length) throw new Error("candidate_crm_reply_source_turn_invalid");
  return {
    messageIds,
    contentHash: `sha256:${createHash("sha256").update(candidateCrmExternalTurnCanonicalJson(messages.map((message) => message.payload))).digest("hex")}`,
    startedAt: requiredTimestamp(messages[0]!.payload.createdAt),
  };
}

function boundStoredSourceTurn(messages: readonly EntityLike[], task: ReplyTaskRecord, allowLaterMessages = false): EntityLike[] {
  const sourceIndex = messages.findIndex((message) => message.payload.messageId === task.sourceMessageId);
  if (sourceIndex < 0 || (!allowLaterMessages && messages.slice(sourceIndex + 1).some((message) => isConversationActor(message.payload.actorKind)))) throw new Error("candidate_crm_reply_source_changed");
  const turn = externalTurnEndingAt(messages, task.sourceMessageId);
  const binding = turn.length ? sourceTurnBinding(turn) : null;
  const source = turn.at(-1);
  if (!binding
    || !source
    || sourceMessageContentHash(source.payload) !== task.sourceContentHash
    || binding.contentHash !== task.sourceTurnContentHash
    || binding.startedAt !== task.sourceTurnStartedAt
    || !sameStrings(binding.messageIds, task.sourceTurnMessageIds)) throw new Error("candidate_crm_reply_source_changed");
  return turn;
}

function boundContextSourceTurn<T extends { messageId?: unknown }>(messages: readonly T[], task: ReplyTaskRecord): T[] {
  const byId = new Map(messages.map((message) => [optionalText(message.messageId), message]));
  const turn = task.sourceTurnMessageIds.map((messageId) => byId.get(messageId)).filter((message): message is T => Boolean(message));
  if (!task.sourceTurnMessageIds.length || turn.length !== task.sourceTurnMessageIds.length || turn.at(-1)?.messageId !== task.sourceMessageId) throw new Error("candidate_crm_reply_source_missing");
  return turn;
}

function aggregateSourceTurn(messages: readonly Record<string, unknown>[]): { text: string; structuredResources: unknown[] } {
  return {
    text: messages.map((message) => optionalText(message.text)?.trim()).filter((value): value is string => Boolean(value)).join("\n\n"),
    structuredResources: messages.flatMap((message) => Array.isArray(message.structuredResources) ? message.structuredResources : message.structuredResources ? [message.structuredResources] : []),
  };
}

function normalizedExternalTurnText(messages: readonly EntityLike[]): string {
  return aggregateSourceTurn(messages.map((message) => message.payload)).text
    .normalize("NFKC")
    .toLocaleLowerCase("ru-RU")
    .replace(/[\p{P}\p{S}]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function sameTaskSourceBinding(left: ReplyTaskRecord, right: ReplyTaskRecord): boolean {
  return left.sourceMessageId === right.sourceMessageId
    && left.sourceContentHash === right.sourceContentHash
    && left.sourceTurnContentHash === right.sourceTurnContentHash
    && left.sourceTurnStartedAt === right.sourceTurnStartedAt
    && sameStrings(left.sourceTurnMessageIds, right.sourceTurnMessageIds);
}

function sameStrings(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

async function readReplyRisk(store: CandidateCrmStore, task: ReplyTaskRecord): Promise<CandidateCrmReplyRisk | null> {
  const workset = await readConversationWorkset(store, task.accountSpaceId, task.chatId);
  const conversation = workset.find((entity) => entity.entityType === "conversation");
  const negotiation = negotiationForConversation(workset.filter((entity) => entity.entityType === "negotiation"), conversation);
  if (isCandidateCrmOfferReviewSource(negotiation?.payload ?? {}, conversation?.payload)) return { reasonCode: "high_stakes_commitment", userQuestion: OFFER_REVIEW_QUESTION };
  const chatMessages = workset.filter((entity) => entity.entityType === "message" && isConversationActor(entity.payload.actorKind)).sort(byCreatedAt);
  const sourceTurn = boundStoredSourceTurn(chatMessages, task);
  if (sourceTurn.length > 50) return { reasonCode: "ambiguous_request", userQuestion: "Во входящем ходе больше 50 сообщений. NN не стал усекать контекст и отправлять ответ вслепую — проверьте диалог вручную." };
  const sourceInput = aggregateSourceTurn(sourceTurn.map((message) => message.payload));
  const contentRisk = classifyCandidateCrmReplyRisk(sourceInput);
  if (contentRisk || sourceTurn.some((message) => message.payload.actorKind === "recruiter")) return contentRisk;
  const sourceIndex = chatMessages.findIndex((entity) => entity.payload.messageId === task.sourceMessageId);
  if (sourceIndex < 0) throw new Error("candidate_crm_reply_source_missing");
  const priorTasks = workset.filter((entity) => entity.entityType === "chat_reply").map(parseTask).filter((candidate) => candidate.sourceActor === "automation" && candidate.status === "sent" && candidate.sentMessageId);
  const nnSentMessageIds = new Set(priorTasks.flatMap((candidate) => candidate.sentMessageId ? [candidate.sentMessageId] : []));
  const repliedAutomationMessageIds = new Set(priorTasks.map((candidate) => candidate.sourceMessageId));
  let consecutive = 0;
  for (let index = sourceIndex - 1; index >= 0; index -= 1) {
    const previous = chatMessages[index]!;
    const actor = previous.payload.actorKind;
    const messageId = optionalText(previous.payload.messageId);
    if (actor === "recruiter" || (actor === "candidate" && (!messageId || !nnSentMessageIds.has(messageId)))) break;
    if (actor === "automation" && messageId && repliedAutomationMessageIds.has(messageId)) consecutive += 1;
    if (consecutive >= MAX_CONSECUTIVE_AUTOMATION_REPLIES) return {
      reasonCode: "automation_loop_guard",
      userQuestion: "NN уже сделал три последовательных хода с автоматическим собеседником без участия человека. Проверьте диалог и решите, нужно ли продолжать.",
    };
  }
  return null;
}

async function readBoundReplySource(store: CandidateCrmStore, task: ReplyTaskRecord): Promise<{ input: { text: string; structuredResources: unknown[] }; actor: "recruiter" | "automation" }> {
  const chatMessages = (await readConversationWorkset(store, task.accountSpaceId, task.chatId))
    .filter((entity) => entity.entityType === "message" && isConversationActor(entity.payload.actorKind))
    .sort(byCreatedAt) as EntityLike[];
  const sourceTurn = boundStoredSourceTurn(chatMessages, task);
  return {
    input: aggregateSourceTurn(sourceTurn.map((message) => message.payload)),
    actor: sourceTurn.some((message) => message.payload.actorKind === "recruiter") ? "recruiter" : "automation",
  };
}

async function readReplyDisposition(store: CandidateCrmStore, task: ReplyTaskRecord): Promise<CandidateCrmReplyAutonomyDisposition> {
  const source = await readBoundReplySource(store, task);
  return classifyCandidateCrmReplyAutonomyDisposition(source.actor, source.input);
}

async function processTask(browser: BrowserHost, store: CandidateCrmStore, original: ReplyTaskRecord, runtimeStore: RuntimeSessionStore | undefined, shouldContinue: () => boolean | Promise<boolean>): Promise<void> {
  let task = original;
  try {
    await assertExecutionLease(browser, store, task, shouldContinue);
    let replyText = task.answerText;
    let candidateEvidence: CandidateCrmCandidateEvidence[] = [];
    let sourceText = "";
    const approvedDraft = Boolean(task.approvedActionHash && task.approvedActionHash === replyActionHash(task));
    if (!replyText || (!approvedDraft && task.status !== "reconciling" && task.status !== "sending")) {
      const startedAt = new Date().toISOString();
      task = await writeAndReturn(store, { ...task, status: "answering", updatedAt: startedAt, phaseStartedAt: startedAt, lastProgressAt: startedAt, lastErrorCode: null });
      const risk = await readReplyRisk(store, task);
      if (risk) {
        const parkedAt = new Date().toISOString();
        const parked = { ...task, status: "awaiting_user" as const, answerText: null, decisionReasonCode: risk.reasonCode, userQuestion: risk.userQuestion, updatedAt: parkedAt, phaseStartedAt: null, lastProgressAt: parkedAt, nextAttemptAt: null };
        await writeTask(store, parked);
        await recordCandidateCrmAutopilotEvent(store, runEvent(parked, "needs_help", parked.status));
        return;
      }
      const disposition = await readReplyDisposition(store, task);
      if (disposition.kind === "needs_user") {
        const parkedAt = new Date().toISOString();
        const parked = { ...task, status: "awaiting_user" as const, answerText: null, factRefs: [], decisionReasonCode: disposition.risk.reasonCode, userQuestion: disposition.risk.userQuestion, aiProvenance: null, updatedAt: parkedAt, phaseStartedAt: null, lastProgressAt: parkedAt, nextAttemptAt: null };
        await writeTask(store, parked);
        await recordCandidateCrmAutopilotEvent(store, runEvent(parked, "needs_help", parked.status));
        return;
      }
      if (disposition.kind === "no_reply") {
        const completedAt = new Date().toISOString();
        const completed = { ...task, status: "not_needed" as const, answerText: null, factRefs: [], decisionReasonCode: disposition.reasonCode, userQuestion: null, aiProvenance: null, updatedAt: completedAt, phaseStartedAt: null, lastProgressAt: completedAt, nextAttemptAt: null };
        await writeTask(store, completed);
        await recordCandidateCrmAutopilotEvent(store, runEvent(completed, "completed", completed.status));
        return;
      }
      if (disposition.kind === "wait") {
        const source = await readBoundReplySource(store, task);
        const deadline = candidateCrmRecruiterPromiseDeadline(String(source.input.text ?? ""), task.sourceTurnStartedAt);
        const waitingAt = new Date().toISOString();
        const waiting = deadline && Date.parse(deadline) > Date.now()
          ? { ...task, status: "waiting_recruiter" as const, answerText: null, factRefs: [], decisionReasonCode: disposition.reasonCode, userQuestion: null, aiProvenance: null, updatedAt: waitingAt, phaseStartedAt: null, lastProgressAt: waitingAt, nextAttemptAt: deadline }
          : deadline
            ? { ...task, status: "awaiting_user" as const, answerText: null, factRefs: [], decisionReasonCode: disposition.reasonCode, userQuestion: "Обещанный срок ответа рекрутера уже прошёл. Проверьте диалог и решите, стоит ли вежливо напомнить о себе.", aiProvenance: null, updatedAt: waitingAt, phaseStartedAt: null, lastProgressAt: waitingAt, nextAttemptAt: null }
            : { ...task, status: "not_needed" as const, answerText: null, factRefs: [], decisionReasonCode: disposition.reasonCode, userQuestion: null, aiProvenance: null, updatedAt: waitingAt, phaseStartedAt: null, lastProgressAt: waitingAt, nextAttemptAt: null };
        await writeTask(store, waiting);
        await recordCandidateCrmAutopilotEvent(store, runEvent(waiting, waiting.status === "waiting_recruiter" ? "retry_scheduled" : waiting.status === "awaiting_user" ? "needs_help" : "completed", waiting.status));
        return;
      }
      const context = await buildCandidateCrmAiContext(browser, store, task, runtimeStore, () => assertExecutionLease(browser, store, task, shouldContinue));
      candidateEvidence = context.candidateEvidence;
      const sourceTurn = boundContextSourceTurn(context.messages, task);
      const sourceInput = aggregateSourceTurn(sourceTurn);
      sourceText = String(sourceInput.text ?? "");
      const sourceActor = sourceTurn.some((message) => message.actor === "recruiter") ? "recruiter" : "automation";
      assertCandidateCrmPromptSafe(context.vacancy, context.company, context.conversation, context.messages, context.questionnaires, context.priorAutoApply);
      const prompt = await renderCandidateCrmReplyPrompt({
        taskId: task.taskId,
        replyToMessageId: task.sourceMessageId,
        sourceActor,
        sourceTurnMessageIds: task.sourceTurnMessageIds,
        sourceTurnStartedAt: task.sourceTurnStartedAt,
        sourceTurnContentHash: task.sourceTurnContentHash,
        sourceTurn,
        candidateContext: context.candidate,
        candidateEvidence,
        vacancyContext: context.vacancy,
        companyContext: context.company,
        conversationContext: context.messages,
        questionnaireContext: context.questionnaires,
        priorAutoApplyContext: context.priorAutoApply,
      });
      if (prompt.disabledReason) throw new Error(prompt.disabledReason);
      const allowedFactRefs = new Set(candidateEvidence.map((item) => item.evidenceId));
      const ai = await runCandidateCrmAi(browser, task.taskId, "candidate_crm_chat_reply", prompt.text, prompt.promptHash, context.deepSeekSettings, task.controlEpoch, async () => { await assertExecutionLease(browser, store, task, shouldContinue); return true; }, (text) => parseCandidateCrmReplyPlan(text, task.taskId, task.sourceMessageId, allowedFactRefs), (operation) => recordAiOperation(store, task, operation));
      await assertExecutionLease(browser, store, task, shouldContinue);
      const plan = ai.value;
      const aiProvenance = { aiInputHash: ai.aiInputHash, promptHash: ai.promptHash, answerHash: ai.answerHash, deepSeekSpaceId: ai.deepSeekSpaceId, candidateContextRevision: context.candidateContextRevision };
      if (plan.decision === "no_reply") {
        const noReplyRisk = classifyCandidateCrmNoReplyDecisionRisk(sourceActor, sourceInput, plan.reasonCode);
        if (noReplyRisk) {
          const parkedAt = new Date().toISOString();
          const parked = { ...task, status: "awaiting_user" as const, answerText: null, factRefs: [], decisionReasonCode: noReplyRisk.reasonCode, userQuestion: noReplyRisk.userQuestion, aiProvenance, updatedAt: parkedAt, phaseStartedAt: null, lastProgressAt: parkedAt, nextAttemptAt: null };
          await writeTask(store, parked);
          await recordCandidateCrmAutopilotEvent(store, runEvent(parked, "needs_help", parked.status));
          return;
        }
        if (plan.reasonCode === "recruiter_will_follow_up") {
          const nextAttemptAt = candidateCrmRecruiterPromiseDeadline(sourceText, task.sourceCreatedAt);
          if (nextAttemptAt) {
            const waitingAt = new Date().toISOString();
            const waiting = Date.parse(nextAttemptAt) > Date.now()
              ? { ...task, status: "waiting_recruiter" as const, answerText: null, factRefs: [], decisionReasonCode: plan.reasonCode, userQuestion: null, aiProvenance, updatedAt: waitingAt, phaseStartedAt: null, lastProgressAt: waitingAt, nextAttemptAt }
              : { ...task, status: "awaiting_user" as const, answerText: null, factRefs: [], decisionReasonCode: plan.reasonCode, userQuestion: "Обещанный срок ответа рекрутера уже прошёл. Проверьте диалог и решите, стоит ли вежливо напомнить о себе.", aiProvenance, updatedAt: waitingAt, phaseStartedAt: null, lastProgressAt: waitingAt, nextAttemptAt: null };
            await writeTask(store, waiting);
            await recordCandidateCrmAutopilotEvent(store, runEvent(waiting, waiting.status === "waiting_recruiter" ? "retry_scheduled" : "needs_help", waiting.status));
            return;
          }
        }
        const completedAt = new Date().toISOString();
        const completed = { ...task, status: "not_needed" as const, answerText: null, factRefs: [], decisionReasonCode: plan.reasonCode, userQuestion: null, aiProvenance, updatedAt: completedAt, phaseStartedAt: null, lastProgressAt: completedAt, nextAttemptAt: null };
        await writeTask(store, completed);
        await recordCandidateCrmAutopilotEvent(store, runEvent(completed, "completed", completed.status));
        return;
      }
      if (plan.decision === "needs_user") {
        const parkedAt = new Date().toISOString();
        const parked = { ...task, status: "awaiting_user" as const, answerText: null, factRefs: [], decisionReasonCode: plan.reasonCode, userQuestion: plan.question, aiProvenance, updatedAt: parkedAt, phaseStartedAt: null, lastProgressAt: parkedAt, nextAttemptAt: null };
        await writeTask(store, parked);
        await recordCandidateCrmAutopilotEvent(store, runEvent(parked, "needs_help", parked.status));
        return;
      }
      replyText = plan.text;
      const groundingRisk = classifyCandidateCrmReplyRisk({ text: replyText })
        ?? classifyCandidateCrmReplyPairRisk(sourceText, replyText, plan.factRefs, candidateEvidence)
        ?? classifyCandidateCrmReplyGroundingRisk(replyText, plan.factRefs, candidateEvidence)
        ?? classifyCandidateCrmProfessionalFactReplyRisk(replyText, plan.factRefs, candidateEvidence);
      if (groundingRisk) {
        const parkedAt = new Date().toISOString();
        const parked = { ...task, status: "awaiting_user" as const, answerText: replyText, factRefs: plan.factRefs, decisionReasonCode: groundingRisk.reasonCode, userQuestion: groundingRisk.userQuestion, aiProvenance, updatedAt: parkedAt, phaseStartedAt: null, lastProgressAt: parkedAt, nextAttemptAt: null };
        await writeTask(store, parked);
        await recordCandidateCrmAutopilotEvent(store, runEvent(parked, "needs_help", parked.status));
        return;
      }
      const answeredAt = new Date().toISOString();
      task = await writeAndReturn(store, { ...task, answerText: replyText, factRefs: plan.factRefs, decisionReasonCode: null, userQuestion: null, aiProvenance, approvedActionHash: null, updatedAt: answeredAt, lastProgressAt: answeredAt });
    } else {
      const context = await buildCandidateCrmAiContext(browser, store, task, runtimeStore, () => assertExecutionLease(browser, store, task, shouldContinue));
      candidateEvidence = context.candidateEvidence;
      sourceText = String(aggregateSourceTurn(boundContextSourceTurn(context.messages, task)).text ?? "");
    }
    await assertExecutionLease(browser, store, task, shouldContinue);
    const finalRisk = await readReplyRisk(store, task)
      ?? classifyCandidateCrmReplyRisk({ text: replyText })
      ?? classifyCandidateCrmReplyLanguageRisk(sourceText, replyText)
      ?? classifyCandidateCrmReplyPairRisk(sourceText, replyText, task.factRefs, candidateEvidence)
      ?? classifyCandidateCrmReplyGroundingRisk(replyText, task.factRefs, candidateEvidence)
      ?? classifyCandidateCrmProfessionalFactReplyRisk(replyText, task.factRefs, candidateEvidence);
    if (finalRisk) {
      const parkedAt = new Date().toISOString();
      const parked = {
        ...task,
        status: "awaiting_user" as const,
        answerText: replyText,
        decisionReasonCode: finalRisk.reasonCode,
        userQuestion: `Черновик NN содержит важное решение или чувствительные данные, поэтому он не отправлен. Проверьте формулировку вручную: ${finalRisk.userQuestion}`,
        updatedAt: parkedAt,
        phaseStartedAt: null,
        lastProgressAt: parkedAt,
        nextAttemptAt: null,
      };
      await writeTask(store, parked);
      await recordCandidateCrmAutopilotEvent(store, runEvent(parked, "needs_help", parked.status));
      return;
    }
    if (!task.aiProvenance || await readCandidateCrmCandidateContextRevision(browser, store, task.accountSpaceId, runtimeStore) !== task.aiProvenance.candidateContextRevision) throw new Error("candidate_crm_candidate_context_changed");
    const control = await readCandidateCrmAutopilotControl(store);
    const currentApprovalHash = replyActionHash(task);
    if (control.mode === "review" && task.approvedActionHash !== currentApprovalHash) {
      const parkedAt = new Date().toISOString();
      const parked = { ...task, status: "awaiting_user" as const, approvedActionHash: null, lastErrorCode: "candidate_crm_reply_review_required", userQuestion: "Черновик готов. Проверьте исходное сообщение и точный ответ NN перед отправкой.", updatedAt: parkedAt, phaseStartedAt: null, lastProgressAt: parkedAt, nextAttemptAt: null };
      await writeTask(store, parked);
      await recordCandidateCrmAutopilotEvent(store, runEvent(parked, "needs_help", parked.status));
      return;
    }
    const sendingAt = new Date().toISOString();
    task = await writeAndReturn(store, { ...task, status: "sending", answerText: replyText, updatedAt: sendingAt, phaseStartedAt: sendingAt, lastProgressAt: sendingAt });
    const observation = await sendReply(browser, store, task, replyText, shouldContinue);
    if (observation.status === "sent") {
      const now = observation.observedAt;
      const completed = { ...task, status: "sent" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, sentMessageId: observation.sentMessageId, nextAttemptAt: null };
      await store.upsertEntities([
        taskEntity(completed),
        ...(observation.sentMessageId ? [sentMessageEntity(task, observation.sentMessageId, replyText, now)] : []),
      ]);
      await recordCandidateCrmAutopilotEvent(store, runEvent(completed, "mutation_confirmed", completed.status));
      return;
    }
    if (observation.status === "already_satisfied") {
      const completed = { ...task, status: "satisfied" as const, updatedAt: observation.observedAt, phaseStartedAt: null, lastProgressAt: observation.observedAt, sentMessageId: observation.sentMessageId, nextAttemptAt: null };
      await writeTask(store, completed);
      await recordCandidateCrmAutopilotEvent(store, runEvent(completed, "completed", completed.status));
      return;
    }
    if (observation.status === "superseded") {
      const dismissed = { ...task, status: "superseded" as const, updatedAt: observation.observedAt, phaseStartedAt: null, lastProgressAt: observation.observedAt, nextAttemptAt: null };
      const latestExternalTurn = boundLatestExternalMessages(task, observation);
      await store.upsertEntities([taskEntity(dismissed), ...latestExternalTurn.map((message) => conversationMessageEntity(task, message, observation.observedAt))]);
      await syncTasks(store);
      await recordCandidateCrmAutopilotEvent(store, runEvent(dismissed, "dismissed", dismissed.status));
      return;
    }
    const now = observation.observedAt || new Date().toISOString();
    const reconciling = { ...task, status: "reconciling" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null, lastErrorCode: "candidate_crm_reply_unconfirmed" };
    await writeTask(store, reconciling);
    await recordCandidateCrmAutopilotEvent(store, runEvent(reconciling, "mutation_uncertain", reconciling.status));
  } catch (error) {
    if (isSourceContentChanged(error)) {
      await settleChangedSource(store, task);
      return;
    }
    if (isLostIdentityOrLease(error)) return;
    const failure = classifyCandidateCrmAutopilotFailure(error);
    if (task.status === "sending" && failure.code !== "browser_execution_busy" && failure.code !== "candidate_crm_reply_manual_draft_present" && failure.code !== "candidate_crm_action_receipt_write_failed") {
      const now = new Date().toISOString();
      const reconciling = { ...task, status: "reconciling" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null, lastErrorCode: failure.code };
      await writeTask(store, reconciling);
      await recordCandidateCrmAutopilotEvent(store, runEvent(reconciling, "mutation_uncertain", reconciling.status));
      return;
    }
    if (failure.kind === "control") {
      const now = new Date().toISOString();
      await writeTask(store, { ...task, status: await taskEnabled(store, task) ? "detected" : "disabled", updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null, lastErrorCode: null });
      return;
    }
    if (failure.kind === "needs_help") {
      const now = new Date().toISOString();
      const failed = { ...task, status: "failed" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null, lastErrorCode: failure.code };
      await writeTask(store, failed);
      await recordCandidateCrmAutopilotEvent(store, runEvent(failed, "needs_help", failed.status));
      return;
    }
    const attemptCount = task.attemptCount + (failure.kind === "deferred" ? 0 : 1);
    const status: CandidateCrmReplyStatus = attemptCount >= MAX_ATTEMPTS ? "failed" : "retry_wait";
    const now = new Date().toISOString();
    const retryAfterMs = failure.kind === "deferred" ? failure.retryAfterMs : Math.min(failure.retryAfterMs, 60_000 * 2 ** Math.max(1, attemptCount));
    const updated = { ...task, status, attemptCount, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: status === "retry_wait" ? new Date(Date.now() + retryAfterMs).toISOString() : null, lastErrorCode: failure.code };
    await writeTask(store, updated);
    await recordCandidateCrmAutopilotEvent(store, runEvent(updated, status === "retry_wait" ? "retry_scheduled" : "needs_help", updated.status));
  }
}

async function sendReply(browser: BrowserHost, store: CandidateCrmStore, task: ReplyTaskRecord, text: string, shouldContinue: () => boolean | Promise<boolean>): Promise<HhCandidateCrmReplyObservation> {
  await assertExecutionLease(browser, store, task, shouldContinue);
  if (!task.sourceContentHash) throw new Error("candidate_crm_reply_source_hash_missing");
  if (!task.sourceTurnContentHash || !task.sourceTurnMessageIds.length || task.sourceTurnMessageIds.length > 50) throw new Error("candidate_crm_reply_source_turn_missing");
  if (!task.aiProvenance) throw new Error("candidate_crm_reply_ai_provenance_missing");
  const operationId = `candidate_crm_reply_${Date.now()}_${randomUUID().slice(0, 8)}`;
  const command: HhSendCandidateCrmReplyCommand = { commandId: HH_COMMAND_IDS.sendCandidateCrmReply, operationId, sessionId: CANDIDATE_CRM_AUTOPILOT_SESSION_ID, correlationId: task.taskId, controlEpoch: task.controlEpoch, chatId: task.chatId, applicantId: task.applicantId, replyToMessageId: task.sourceMessageId, replyToCreatedAt: task.sourceCreatedAt, expectedSourceContentHash: task.sourceContentHash as `sha256:${string}`, expectedExternalTurnMessageIds: task.sourceTurnMessageIds, expectedExternalTurnContentHash: task.sourceTurnContentHash as `sha256:${string}`, expectedExternalTurnStartedAt: task.sourceTurnStartedAt, text, idempotencyKey: task.idempotencyKey, autopilotEnabled: true };
  const envelope: BridgeJobEnvelope<typeof command> = { bridgeJobId: `hh_electron_${operationId}`, sessionId: command.sessionId, correlationId: command.correlationId, commandId: command.commandId, tabId: 0, executionWorld: "isolated", frameMetadata: { tabId: 0, executionWorld: "isolated" }, timeoutMs: 90_000, controlEpoch: task.controlEpoch, cancellation: { cancellationKey: task.taskId }, attempt: task.attemptCount + 1, diagnostics: { target: "hh", purpose: "candidate_crm_chat_autopilot" }, payload: command, createdAt: new Date().toISOString() };
  const sourceMessages = (await readConversationWorkset(store, task.accountSpaceId, task.chatId))
    .filter((entity) => entity.entityType === "message" && isConversationActor(entity.payload.actorKind))
    .sort(byCreatedAt) as EntityLike[];
  const sourceTurn = boundStoredSourceTurn(sourceMessages, task);
  const receipt = await scheduleCandidateCrmActionReceipt(store, {
    workItemId: task.taskId,
    workKind: "reply",
    accountSpaceId: task.accountSpaceId,
    provider: "hh",
    providerSpaceId: task.accountSpaceId,
    targetId: task.chatId,
    sourceMessageId: task.sourceMessageId,
    sourceContentHash: task.sourceContentHash,
    sourceText: optionalText(aggregateSourceTurn(sourceTurn.map((message) => message.payload)).text),
    sourceObservedAt: sourceTurn.at(-1)?.observedAt ?? null,
    operationId,
    commandId: command.commandId,
    aiProvenance: task.aiProvenance,
    action: { kind: "reply", text },
    executionIdentity: null,
    controlEpoch: task.controlEpoch,
    conversationRevision: task.conversationRevision,
    opportunityRevision: task.opportunityRevision,
    scheduledAt: envelope.createdAt,
    evidenceRefs: [...task.evidenceRefs, ...task.factRefs],
  }).catch(() => { throw new Error("candidate_crm_action_receipt_write_failed"); });
  try {
    const observation = await runHhAutopilotOperation(browser, store, task, `https://hh.ru/chat/${task.chatId}`, command, envelope, (result) => {
      const adapter = result.adapterCommandResult as { kind?: unknown; observation?: unknown } | undefined;
      const candidate = adapter?.observation as Partial<HhCandidateCrmReplyObservation> | undefined;
      if (result.status !== "succeeded" || adapter?.kind !== "success" || candidate?.observationName !== "candidate_crm_reply_observed" || candidate.chatId !== task.chatId || candidate.replyToMessageId !== task.sourceMessageId) throw new Error("candidate_crm_reply_page_agent_failed");
      if (candidate.status === "sent" && (typeof candidate.sentMessageId !== "string" || !candidate.sentMessageId.trim())) throw new Error("candidate_crm_reply_page_agent_failed");
      return candidate as HhCandidateCrmReplyObservation;
    });
    await settleCandidateCrmActionReceipt(store, receipt.accountSpaceId, receipt.receiptId, replyReceiptStatus(observation.status), { confirmationKind: replyConfirmationKind(observation.status), providerResultId: observation.sentMessageId, evidenceRefs: observation.evidenceRefs });
    await assertExecutionLease(browser, store, task, shouldContinue);
    return observation;
  } catch (error) {
    await settleCandidateCrmActionReceipt(store, receipt.accountSpaceId, receipt.receiptId, "uncertain").catch(() => null);
    throw error;
  }
}

async function runHhAutopilotOperation<TCommand extends { operationId: string; commandId: string }, T>(browser: BrowserHost, store: CandidateCrmStore, task: ReplyTaskRecord, targetUrl: string, command: TCommand, envelope: BridgeJobEnvelope<TCommand>, validate: (result: BridgeJobResultRecord) => T, visible = true): Promise<T> {
  let result: BridgeJobResultRecord | null = null;
  const ownerKey = `candidate-crm-reply-reconcile:${task.taskId}`;
  try {
    result = visible
      ? await browser.runVisibleBridge("hh", targetUrl, envelope, task.accountSpaceId, "hh", "candidate-crm-hh")
      : await browser.runBridge("hh", targetUrl, envelope, ownerKey, task.accountSpaceId, "hh", true);
    const value = validate(result);
    await recordHhOperation(store, task, command, envelope.createdAt, result, null);
    return value;
  } catch (error) {
    await recordHhOperation(store, task, command, envelope.createdAt, result, error);
    throw error;
  } finally {
    if (!visible) browser.releaseBridgeOwner?.("hh", ownerKey, task.accountSpaceId);
  }
}

async function settleOnlyUnresolvedReplyReceipt(
  store: CandidateCrmStore,
  accountSpaceId: string,
  workItemId: string,
  status: Exclude<CandidateCrmActionReceiptStatus, "scheduled">,
  providerResultId: string | null,
  evidenceRefs: readonly string[],
): Promise<void> {
  try {
    const unresolved = (await readCandidateCrmActionReceipts(store, new Set([accountSpaceId]))).filter((receipt) => receipt.workItemId === workItemId && (receipt.status === "scheduled" || receipt.status === "uncertain"));
    if (unresolved.length !== 1) return;
    await settleCandidateCrmActionReceipt(store, unresolved[0]!.accountSpaceId, unresolved[0]!.receiptId, status, { confirmationKind: replyConfirmationKind(status), providerResultId, evidenceRefs });
  } catch {
    // The task remains authoritative and the unresolved encrypted receipt remains visible for manual reconciliation.
  }
}

function replyReceiptStatus(status: HhCandidateCrmReplyObservation["status"] | "sent" | "satisfied" | "superseded" | "reconciling"): Exclude<CandidateCrmActionReceiptStatus, "scheduled"> {
  if (status === "sent") return "confirmed";
  if (status === "unconfirmed" || status === "reconciling") return "uncertain";
  return "not_executed";
}

function replyConfirmationKind(status: HhCandidateCrmReplyObservation["status"] | Exclude<CandidateCrmActionReceiptStatus, "scheduled">): CandidateCrmActionReceiptConfirmationKind | null {
  if (status === "sent" || status === "confirmed") return "provider_message_id";
  if (status === "already_satisfied" || status === "superseded" || status === "not_executed") return "live_preflight";
  return null;
}

function recordHhOperation(store: CandidateCrmStore, task: ReplyTaskRecord, command: { operationId: string; commandId: string }, createdAt: string, result: BridgeJobResultRecord | null, error: unknown): Promise<void> {
  const errorCode = error ? candidateCrmAutopilotErrorCode(error) : null;
  return recordCandidateCrmAutopilotEvent(store, {
    ...runEvent(task, errorCode ? "operation_failed" : "operation_finished", task.status),
    errorCode,
    provider: "hh",
    providerSpaceId: task.accountSpaceId,
    webContentsId: result?.frameMetadata?.tabId ?? null,
    operationId: command.operationId,
    commandId: command.commandId,
    operationStartedAt: result?.startedAt ?? createdAt,
    operationFinishedAt: result?.finishedAt ?? new Date().toISOString(),
  });
}

async function assertExecutionLease(browser: BrowserHost, store: CandidateCrmStore, task: ReplyTaskRecord, shouldContinue: () => boolean | Promise<boolean>): Promise<void> {
  if (!await shouldContinue()) throw new Error("page_agent_pause_session");
  await assertTaskLease(browser, store, task);
  if (!await shouldContinue()) throw new Error("page_agent_pause_session");
}

async function taskEnabled(store: CandidateCrmStore, task: ReplyTaskRecord): Promise<boolean> {
  const [conversation, opportunity] = await Promise.all([
    readCandidateCrmConversationControl(store, task.accountSpaceId, task.chatId),
    readCandidateCrmOpportunityControl(store, task.accountSpaceId, task.opportunityId),
  ]);
  return conversation.enabled && opportunity.enabled;
}

async function settleChangedSource(store: CandidateCrmStore, task: ReplyTaskRecord): Promise<void> {
  const entity = await readReplyTaskEntity(store, task);
  if (!entity) return;
  const current = parseTask(entity);
  const chatMessages = (await readConversationWorkset(store, current.accountSpaceId, current.chatId))
    .filter((candidate) => candidate.entityType === "message" && isConversationActor(candidate.payload.actorKind))
    .sort(byCreatedAt) as EntityLike[];
  const source = chatMessages.find((candidate) => candidate.payload.messageId === current.sourceMessageId);
  const sourceTurn = source ? externalTurnEndingAt(chatMessages, current.sourceMessageId) : [];
  const turnBinding = sourceTurn.length ? sourceTurnBinding(sourceTurn) : null;
  const now = new Date().toISOString();
  const mutationUncertain = task.status === "sending" || task.status === "reconciling" || current.status === "sending" || current.status === "reconciling";
  const status: CandidateCrmReplyStatus = !source ? "dismissed_stale" : mutationUncertain ? "reconciling" : await taskEnabled(store, current) ? "detected" : "disabled";
  const updated: ReplyTaskRecord = {
    ...current,
    sourceContentHash: source ? sourceMessageContentHash(source.payload) : current.sourceContentHash,
    sourceTurnMessageIds: turnBinding?.messageIds ?? current.sourceTurnMessageIds,
    sourceTurnContentHash: turnBinding?.contentHash ?? current.sourceTurnContentHash,
    sourceTurnStartedAt: turnBinding?.startedAt ?? current.sourceTurnStartedAt,
    evidenceRefs: sourceTurn.length ? [...new Set([...current.evidenceRefs, ...sourceTurn.map((message) => message.entityKey)])] : current.evidenceRefs,
    status,
    answerText: mutationUncertain ? current.answerText : null,
    decisionReasonCode: mutationUncertain ? current.decisionReasonCode : null,
    userQuestion: mutationUncertain ? current.userQuestion : null,
    aiProvenance: mutationUncertain ? current.aiProvenance : null,
    sentMessageId: null,
    lastErrorCode: mutationUncertain ? "candidate_crm_reply_source_changed_during_send_manual_review" : null,
    idempotencyKey: mutationUncertain ? current.idempotencyKey : randomUUID(),
    attemptCount: mutationUncertain ? current.attemptCount : 0,
    nextAttemptAt: null,
    updatedAt: now,
    phaseStartedAt: null,
    lastProgressAt: now,
  };
  await writeTask(store, updated);
  await recordCandidateCrmAutopilotEvent(store, runEvent(updated, mutationUncertain ? "needs_help" : "phase_changed", updated.status));
}

async function assertTaskLease(browser: BrowserHost, store: CandidateCrmStore, task: ReplyTaskRecord): Promise<void> {
  await assertCandidateCrmAutopilotControl({ store, controlEpoch: task.controlEpoch, accountSpaceId: task.accountSpaceId, chatId: task.chatId, conversationRevision: task.conversationRevision, opportunityId: task.opportunityId, opportunityRevision: task.opportunityRevision });
  const entity = await readReplyTaskEntity(store, task);
  const current = entity ? parseTask(entity) : null;
  if (!current || !sameTaskSourceBinding(current, task) || current.controlEpoch !== task.controlEpoch || current.conversationRevision !== task.conversationRevision || current.opportunityRevision !== task.opportunityRevision) throw new Error("candidate_crm_reply_lease_lost");
  const chatMessages = (await readConversationWorkset(store, task.accountSpaceId, task.chatId))
    .filter((candidate) => candidate.entityType === "message" && isConversationActor(candidate.payload.actorKind))
    .sort(byCreatedAt) as EntityLike[];
  boundStoredSourceTurn(chatMessages, task);
  if (await replyOpportunityRequiresOfferReview(store, task)) throw new Error("candidate_crm_reply_offer_review_required");
  const inspect = (browser as BrowserHost & { hhSubjectKey?: BrowserHost["hhSubjectKey"] }).hhSubjectKey;
  const readBound = (store as CandidateCrmStore & { readBoundHhSubject?: CandidateCrmStore["readBoundHhSubject"] }).readBoundHhSubject;
  if (typeof inspect !== "function" || typeof readBound !== "function") return;
  const [live, bound] = await Promise.all([inspect.call(browser, task.accountSpaceId), readBound.call(store, task.accountSpaceId)]);
  if (!live || !bound || live !== bound) throw new Error("candidate_crm_hh_identity_changed");
}

async function replyOpportunityRequiresOfferReview(store: CandidateCrmStore, task: ReplyTaskRecord): Promise<boolean> {
  const workset = await readConversationWorkset(store, task.accountSpaceId, task.chatId);
  const conversation = workset.find((entity) => entity.entityType === "conversation");
  const negotiation = negotiationForConversation(workset.filter((entity) => entity.entityType === "negotiation"), conversation);
  return isCandidateCrmOfferReviewSource(negotiation?.payload ?? {}, conversation?.payload);
}

async function assertReplyReviewLease(browser: BrowserHost, store: CandidateCrmStore, task: ReplyTaskRecord, allowLaterMessages = false): Promise<void> {
  const entity = await readReplyTaskEntity(store, task);
  const current = entity ? parseTask(entity) : null;
  if (!current || current.status !== task.status || !sameTaskSourceBinding(current, task)) throw new Error("candidate_crm_reply_review_lease_lost");
  const chatMessages = (await readConversationWorkset(store, task.accountSpaceId, task.chatId))
    .filter((candidate) => candidate.entityType === "message" && isConversationActor(candidate.payload.actorKind))
    .sort(byCreatedAt) as EntityLike[];
  boundStoredSourceTurn(chatMessages, task, allowLaterMessages);
  const inspect = (browser as BrowserHost & { hhSubjectKey?: BrowserHost["hhSubjectKey"] }).hhSubjectKey;
  const readBound = (store as CandidateCrmStore & { readBoundHhSubject?: CandidateCrmStore["readBoundHhSubject"] }).readBoundHhSubject;
  if (typeof inspect !== "function" || typeof readBound !== "function") return;
  const [live, bound] = await Promise.all([inspect.call(browser, task.accountSpaceId), readBound.call(store, task.accountSpaceId)]);
  if (!live || !bound || live !== bound) throw new Error("candidate_crm_hh_identity_changed");
}

async function readReplyTaskEntity(store: CandidateCrmStore, task: Pick<ReplyTaskRecord, "accountSpaceId" | "taskId">): Promise<EntityLike | undefined> {
  const direct = (store as unknown as { readEntity?: (entityKey: string) => Promise<EntityLike | null> }).readEntity;
  if (typeof direct === "function") return await direct.call(store, `${task.accountSpaceId}:chat_reply:${task.taskId}`) ?? undefined;
  return (await store.readEntities("chat_reply") as EntityLike[]).find((entity) => entity.payload.taskId === task.taskId);
}

async function readConversationWorkset(store: CandidateCrmStore, accountSpaceId: string, chatId: string): Promise<EntityLike[]> {
  const indexed = (store as unknown as { readConversationWorkset?: (spaceId: string, currentChatId: string) => Promise<EntityLike[]> }).readConversationWorkset;
  if (typeof indexed === "function") return indexed.call(store, accountSpaceId, chatId);
  // Focused unit-test stores expose only readEntities. The real SQLite store
  // always uses the indexed one-chat path above.
  const [messages, conversations, negotiations, replies] = await Promise.all([
    store.readEntities("message"),
    store.readEntities("conversation"),
    store.readEntities("negotiation"),
    store.readEntities("chat_reply"),
  ]);
  const chatEntities = [...messages, ...conversations, ...replies].filter((entity) => entity.accountSpaceId === accountSpaceId && entity.payload.chatId === chatId) as EntityLike[];
  const conversation = chatEntities.find((entity) => entity.entityType === "conversation");
  const negotiation = negotiationForConversation(negotiations as EntityLike[], conversation);
  return negotiation ? [...chatEntities, negotiation] : chatEntities;
}

function processable(task: ReplyTaskRecord): boolean {
  return !TERMINAL.has(task.status)
    && task.status !== "blocked_by_questionnaire"
    && task.status !== "waiting_recruiter"
    && task.status !== "awaiting_user"
    && task.status !== "sending"
    && task.status !== "reconciling"
    && task.attemptCount < MAX_ATTEMPTS
    && (!task.nextAttemptAt || Date.parse(task.nextAttemptAt) <= Date.now());
}

async function writeAndReturn(store: CandidateCrmStore, task: ReplyTaskRecord): Promise<ReplyTaskRecord> { await writeTask(store, task); return task; }
async function writeTask(store: CandidateCrmStore, task: ReplyTaskRecord): Promise<void> { await store.upsertEntities([taskEntity({ ...task, lastProgressAt: task.updatedAt })]); }
function taskEntity(task: ReplyTaskRecord): CandidateCrmEntityInput { return { entityKey: `${task.accountSpaceId}:chat_reply:${task.taskId}`, entityType: "chat_reply", accountSpaceId: task.accountSpaceId, observedAt: task.updatedAt, payload: { ...task } }; }
function sentMessageEntity(task: ReplyTaskRecord, messageId: string, text: string, observedAt: string): CandidateCrmEntityInput { return { entityKey: `${task.accountSpaceId}:message:${task.chatId}:${messageId}`, entityType: "message", accountSpaceId: task.accountSpaceId, observedAt, payload: { messageId, chatId: task.chatId, createdAt: observedAt, messageType: "SIMPLE", text, actorKind: "candidate", actorName: null, actorId: task.applicantId, automationKind: null, classificationSignal: "candidate_crm_autopilot_confirmed", workflowState: null, resourceIds: {}, structuredResources: [] } }; }
function conversationMessageEntity(task: ReplyTaskRecord, message: HhConversationMessage, observedAt: string): CandidateCrmEntityInput { return { entityKey: `${task.accountSpaceId}:message:${task.chatId}:${message.messageId}`, entityType: "message", accountSpaceId: task.accountSpaceId, observedAt, payload: { ...message } }; }

function boundLatestExternalMessages(task: ReplyTaskRecord, observation: HhCandidateCrmReplyObservation): HhConversationMessage[] {
  const messages = Array.isArray(observation.latestExternalTurnMessages) && observation.latestExternalTurnMessages.length
    ? observation.latestExternalTurnMessages
    : observation.latestExternalMessage ? [observation.latestExternalMessage] : [];
  const ids = new Set<string>();
  for (const message of messages) {
    if (message.chatId !== task.chatId || !/^\d{1,24}$/u.test(message.messageId) || ids.has(message.messageId) || (message.actorKind !== "recruiter" && message.actorKind !== "automation") || !Number.isFinite(Date.parse(message.createdAt))) throw new Error("candidate_crm_reply_superseding_message_unbound");
    ids.add(message.messageId);
  }
  const sorted = [...messages].sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt) || compareHhProviderIds(left.messageId, right.messageId));
  if (!sorted.length || !sameStrings(sorted.map((message) => message.messageId), messages.map((message) => message.messageId)) || sorted.at(-1)?.messageId !== observation.latestExternalMessageId) throw new Error("candidate_crm_reply_superseding_message_unbound");
  return sorted;
}

function parseTask(entity: EntityLike): ReplyTaskRecord {
  const payload = entity.payload;
  if (payload.schemaVersion !== 1 || !STATUSES.has(payload.status as CandidateCrmReplyStatus)) throw new Error("candidate_crm_reply_task_invalid");
  const sourceActor = payload.sourceActor;
  if (sourceActor !== "recruiter" && sourceActor !== "automation") throw new Error("candidate_crm_reply_task_invalid");
  const updatedAt = requiredTimestamp(payload.updatedAt);
  const sourceCreatedAt = requiredTimestamp(payload.sourceCreatedAt);
  const approvedActionHash = optionalText(payload.approvedActionHash);
  if (approvedActionHash && !/^sha256:[a-f0-9]{64}$/u.test(approvedActionHash)) throw new Error("candidate_crm_reply_invalid");
  return { schemaVersion: 1, taskId: requiredText(payload.taskId, 128), accountSpaceId: requiredText(payload.accountSpaceId, 128), chatId: requiredText(payload.chatId, 128), opportunityId: optionalText(payload.opportunityId), applicantId: requiredText(payload.applicantId, 128), sourceMessageId: requiredText(payload.sourceMessageId, 128), sourceCreatedAt, sourceContentHash: optionalSourceContentHash(payload.sourceContentHash), sourceTurnMessageIds: sourceTurnIdArray(payload.sourceTurnMessageIds), sourceTurnContentHash: optionalSourceContentHash(payload.sourceTurnContentHash), sourceTurnStartedAt: payload.sourceTurnStartedAt === undefined ? sourceCreatedAt : requiredTimestamp(payload.sourceTurnStartedAt), sourceActor, status: payload.status as CandidateCrmReplyStatus, detectedAt: requiredTimestamp(payload.detectedAt), updatedAt, phaseStartedAt: optionalTimestamp(payload.phaseStartedAt), lastProgressAt: payload.lastProgressAt === undefined ? updatedAt : requiredTimestamp(payload.lastProgressAt), answerText: optionalText(payload.answerText), factRefs: textArray(payload.factRefs), decisionReasonCode: optionalReplyReason(payload.decisionReasonCode), userQuestion: optionalText(payload.userQuestion), sentMessageId: optionalText(payload.sentMessageId), lastErrorCode: optionalText(payload.lastErrorCode), idempotencyKey: requiredText(payload.idempotencyKey, 128), attemptCount: nonnegativeInteger(payload.attemptCount), nextAttemptAt: optionalTimestamp(payload.nextAttemptAt), controlEpoch: nonnegativeIntegerOr(payload.controlEpoch, 0), conversationRevision: nonnegativeIntegerOr(payload.conversationRevision, 0), opportunityRevision: nonnegativeIntegerOr(payload.opportunityRevision, 0), aiProvenance: parseAiProvenance(payload.aiProvenance), approvedActionHash, evidenceRefs: textArray(payload.evidenceRefs) };
}

function projectTask(task: ReplyTaskRecord): CandidateCrmReplyTask { return { taskId: task.taskId, accountSpaceId: task.accountSpaceId, chatId: task.chatId, opportunityId: task.opportunityId, sourceMessageId: task.sourceMessageId, sourceContentHash: task.sourceContentHash, sourceActor: task.sourceActor, status: task.status, detectedAt: task.detectedAt, updatedAt: task.updatedAt, phaseStartedAt: task.phaseStartedAt, lastProgressAt: task.lastProgressAt, answerText: task.answerText, approvalHash: task.status === "awaiting_user" && task.lastErrorCode === "candidate_crm_reply_review_required" ? replyActionHash(task) : null, factRefs: task.factRefs, decisionReasonCode: task.decisionReasonCode ?? null, userQuestion: task.userQuestion ?? null, sentMessageId: task.sentMessageId, lastErrorCode: task.lastErrorCode, attemptCount: task.attemptCount, nextAttemptAt: task.nextAttemptAt, controlEpoch: task.controlEpoch, conversationRevision: task.conversationRevision, opportunityRevision: task.opportunityRevision, aiProvenance: task.aiProvenance, evidenceRefs: task.evidenceRefs }; }

function replyActionHash(task: ReplyTaskRecord): `sha256:${string}` | null {
  if (!task.answerText || !task.aiProvenance || !task.sourceContentHash || !task.sourceTurnContentHash) return null;
  const canonical = JSON.stringify({
    schemaVersion: 1,
    taskId: task.taskId,
    accountSpaceId: task.accountSpaceId,
    chatId: task.chatId,
    opportunityId: task.opportunityId,
    sourceMessageId: task.sourceMessageId,
    sourceContentHash: task.sourceContentHash,
    sourceTurnMessageIds: task.sourceTurnMessageIds,
    sourceTurnContentHash: task.sourceTurnContentHash,
    answerText: task.answerText,
    factRefs: task.factRefs,
    aiProvenance: task.aiProvenance,
    controlEpoch: task.controlEpoch,
    conversationRevision: task.conversationRevision,
    opportunityRevision: task.opportunityRevision,
  });
  return `sha256:${createHash("sha256").update(canonical).digest("hex")}`;
}
function isConversationActor(value: unknown): boolean { return value === "candidate" || value === "recruiter" || value === "automation"; }
function isExternalActor(value: unknown): value is "recruiter" | "automation" { return value === "recruiter" || value === "automation"; }
function splitKey(key: string): [string, string] { const index = key.lastIndexOf(":"); return [key.slice(0, index), key.slice(index + 1)]; }
function byCreatedAt(left: EntityLike, right: EntityLike): number { return Date.parse(String(left.payload.createdAt ?? left.observedAt)) - Date.parse(String(right.payload.createdAt ?? right.observedAt)) || compareHhProviderIds(optionalText(left.payload.messageId), optionalText(right.payload.messageId)) || left.entityKey.localeCompare(right.entityKey); }
function oldestReplyTaskFirst(left: ReplyTaskRecord, right: ReplyTaskRecord): number { return Date.parse(left.detectedAt) - Date.parse(right.detectedAt) || compareHhProviderIds(left.sourceMessageId, right.sourceMessageId) || left.taskId.localeCompare(right.taskId); }
function shortHash(value: string): string { return createHash("sha256").update(value).digest("hex").slice(0, 24); }
function sourceMessageContentHash(payload: Record<string, unknown>): string {
  return `sha256:${createHash("sha256").update(candidateCrmMessageCanonicalJson(payload)).digest("hex")}`;
}
function isLostIdentityOrLease(error: unknown): boolean { const code = error instanceof Error ? error.message : ""; return /^candidate_crm_(?:hh_identity_changed|reply_lease_lost)$/u.test(code); }
function isSourceContentChanged(error: unknown): boolean { return error instanceof Error && error.message === "candidate_crm_reply_source_changed"; }
function requiredText(value: unknown, max: number): string { if (typeof value !== "string" || !value || value.length > max || /[\u0000-\u001f\u007f]/u.test(value)) throw new Error("candidate_crm_reply_task_invalid"); return value; }
function optionalText(value: unknown): string | null { return typeof value === "string" && value.length <= 100_000 ? value : null; }
function optionalReplyReason(value: unknown): CandidateCrmReplyReasonCode | null { return typeof value === "string" && REPLY_REASON_CODES.has(value as CandidateCrmReplyReasonCode) ? value as CandidateCrmReplyReasonCode : null; }
function optionalSourceContentHash(value: unknown): string | null { if (value === null || value === undefined) return null; if (typeof value === "string" && /^sha256:[a-f0-9]{64}$/u.test(value)) return value; throw new Error("candidate_crm_reply_task_invalid"); }
function sourceTurnIdArray(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 100) throw new Error("candidate_crm_reply_task_invalid");
  const result = value.map((item) => requiredText(item, 128));
  if (result.some((item) => !/^\d{1,24}$/u.test(item)) || new Set(result).size !== result.length) throw new Error("candidate_crm_reply_task_invalid");
  return result;
}
function requiredTimestamp(value: unknown): string { const text = requiredText(value, 80); if (!Number.isFinite(Date.parse(text))) throw new Error("candidate_crm_reply_task_invalid"); return new Date(Date.parse(text)).toISOString(); }
function optionalTimestamp(value: unknown): string | null { return value === null || value === undefined ? null : requiredTimestamp(value); }
function nonnegativeInteger(value: unknown): number { if (!Number.isSafeInteger(value) || Number(value) < 0) throw new Error("candidate_crm_reply_task_invalid"); return Number(value); }
function nonnegativeIntegerOr(value: unknown, fallback: number): number { return Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : fallback; }
function textArray(value: unknown): string[] { return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length > 0 && item.length <= 512).slice(0, 100) : []; }
function parseAiProvenance(value: unknown): CandidateCrmAiProvenance | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const aiInputHash = optionalText(record.aiInputHash);
  const promptHash = optionalText(record.promptHash);
  const answerHash = optionalText(record.answerHash);
  const deepSeekSpaceId = optionalText(record.deepSeekSpaceId);
  const candidateContextRevision = optionalText(record.candidateContextRevision);
  return aiInputHash && promptHash && answerHash && deepSeekSpaceId && candidateContextRevision ? { aiInputHash, promptHash, answerHash, deepSeekSpaceId, candidateContextRevision } : null;
}

function questionnaireBlocksReply(questionnaires: readonly EntityLike[], task: Pick<ReplyTaskRecord, "accountSpaceId" | "chatId" | "sourceMessageId"> & { sourceTurnMessageIds?: readonly string[] }): boolean {
  const sourceIds = new Set(task.sourceTurnMessageIds?.length ? task.sourceTurnMessageIds : [task.sourceMessageId]);
  return questionnaires.some((entity) => entity.accountSpaceId === task.accountSpaceId
    && !questionnaireTerminal(entity.payload.status)
    && entity.payload.chatId === task.chatId
    && sourceIds.has(String(entity.payload.sourceMessageId ?? "")));
}
function questionnaireTerminal(status: unknown): boolean { return status === "submitted" || status === "disabled" || status === "dismissed_stale" || status === "dismissed_by_user"; }
function runEvent(task: ReplyTaskRecord, event: Parameters<typeof recordCandidateCrmAutopilotEvent>[1]["event"], phase: string) { return { runId: task.taskId, workItemId: task.taskId, event, phase, attempt: task.attemptCount, errorCode: task.lastErrorCode, nextAttemptAt: task.nextAttemptAt, accountSpaceId: task.accountSpaceId, provider: null, providerSpaceId: null, webContentsId: null, operationId: null, commandId: null, operationStartedAt: null, operationFinishedAt: null, controlEpoch: task.controlEpoch, conversationRevision: task.conversationRevision, opportunityRevision: task.opportunityRevision, evidenceRefs: task.evidenceRefs }; }
function recordAiOperation(store: CandidateCrmStore, task: ReplyTaskRecord, operation: CandidateCrmAiOperation): Promise<void> { return recordCandidateCrmAutopilotEvent(store, { ...runEvent(task, operation.event, task.status), ...operation }); }
