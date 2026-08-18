import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { compareHhProviderIds } from "../src/adapters/hh/candidate-crm/collectHhCandidateCrm";
import type { HhCandidateCrmObservation } from "../src/adapters/hh/candidate-crm/HhCandidateCrmObservation";
import { HH_COMMAND_IDS } from "../src/adapters/hh/contracts/hhCommandIds";
import type { HhCollectCandidateCrmCommand } from "../src/adapters/hh/contracts/hhCommands";
import {
  GOOGLE_FORMS_COMMAND_IDS,
  googleFormIdFromUrl,
  googleFormUrlsFromText,
  isGoogleFormsBrowserUrl,
  type GoogleFormsAnswer,
  type GoogleFormsCommand,
  type GoogleFormsIdentityDisclosure,
  type GoogleFormsFillObservation,
  type GoogleFormsPageObservation,
  type GoogleFormsAdvanceObservation,
  type GoogleFormsInspectCommand,
  type GoogleFormsFillCurrentPageCommand,
  type GoogleFormsAdvanceCommand,
} from "../src/adapters/google-forms/googleFormsPage";
import type {
  CandidateCrmAiProvenance,
  CandidateCrmAutopilotSnapshot,
  CandidateCrmQuestionnaireClarification,
  CandidateCrmQuestionnaireManualHandoff,
  CandidateCrmQuestionnaireStatus,
  CandidateCrmQuestionnaireTask,
} from "../src/domain/candidate-crm/CandidateCrmSnapshot";
import { CANDIDATE_CRM_FORM_SUBMIT_CONFIRMATION_ID, CANDIDATE_CRM_FORM_SUBMIT_CONFIRMATION_OPTION, candidateCrmQuestionnaireSubmitConfirmation, classifyCandidateCrmQuestionnaireAnswerGroundingRisk, classifyCandidateCrmQuestionnaireRisk } from "../src/domain/candidate-crm/classifyCandidateCrmAutopilotRisk";
import { detectExplicitAiAssistanceProhibition } from "../src/domain/automation/detectExplicitAiAssistanceProhibition";
import { candidateCrmMessageCanonicalJson } from "../src/domain/candidate-crm/candidateCrmMessageBinding";
import { candidateCrmOpportunityId, isCandidateCrmTerminalOpportunitySource } from "../src/domain/candidate-crm/projectCandidateCrm";
import { renderCandidateCrmQuestionnaireAutopilotPrompt } from "../src/prompts/renderCandidateCrmPrompt";
import { parseQuestionnaireAutopilotPlan } from "../src/prompts/parsers/questionnaireAutopilotParser";
import type { BridgeJobEnvelope } from "../src/runtime/contracts/BridgeJobEnvelope";
import type { BridgeJobResultRecord } from "../src/runtime/contracts/BridgeJobResultRecord";
import type { RuntimeSessionStore } from "../src/runtime/storage/RuntimeSessionStore";
import type { CandidateCrmAutopilotConsent } from "../src/desktop/contracts";
import type { BrowserHost } from "./browserHost";
import { CANDIDATE_CRM_AUTOPILOT_SESSION_ID, runCandidateCrmAi, type CandidateCrmAiOperation } from "./candidateCrmAi";
import { buildCandidateCrmAiContext, readCandidateCrmCandidateContextRevision } from "./candidateCrmContext";
import { readCandidateCrmActionReceipts, scheduleCandidateCrmActionReceipt, settleCandidateCrmActionReceipt } from "./candidateCrmActionReceipt";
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
  writeCandidateCrmAutopilotEnabled,
} from "./candidateCrmAutopilotControl";

type EntityLike = {
  entityKey: string;
  entityType: string;
  accountSpaceId: string;
  observedAt: string;
  payload: Record<string, unknown>;
};

type StoredGoogleFormsAnswer = GoogleFormsAnswer & { questionTitle?: string | null };

type QuestionnaireTaskRecord = CandidateCrmQuestionnaireTask & {
  schemaVersion: 1;
  sourceContentHash: string | null;
  sourceFormUrl: string;
  formTabId: number | null;
  clarificationSchemaHash: string | null;
  googleAccountEmail: string | null;
  googleIdentityDisclosure: GoogleFormsIdentityDisclosure | null;
  answers: StoredGoogleFormsAnswer[];
  userClarifications: Record<string, string>;
  manualHandoff: CandidateCrmQuestionnaireManualHandoff | null;
  attemptCount: number;
  nextAttemptAt: string | null;
};

const MAX_TASKS_PER_RUN = 3;
const MAX_FORM_PAGES = 50;
const MAX_ATTEMPTS = 3;
const UNCERTAIN_RECHECK_MS = 15 * 60_000;
const FORM_SOURCE_CONFIRMATION_ID = "__form_submission_confirmation__";
const FORM_SOURCE_CONFIRMATION_OPTION = "Заполнить и отправить";
const GOOGLE_IDENTITY_CONFIRMATION_ID = "__google_identity_confirmation__";
const QUESTIONNAIRE_STATUSES = new Set<CandidateCrmQuestionnaireStatus>(["detected", "reading", "answering", "awaiting_user", "filling", "submitting", "submission_uncertain", "submitted", "disabled", "dismissed_stale", "dismissed_by_user", "retry_wait", "failed"]);
type GoogleFormsCommandInput =
  | Omit<GoogleFormsInspectCommand, "operationId" | "sessionId" | "correlationId">
  | Omit<GoogleFormsFillCurrentPageCommand, "operationId" | "sessionId" | "correlationId">
  | Omit<GoogleFormsAdvanceCommand, "operationId" | "sessionId" | "correlationId">;

export async function readCandidateCrmAutopilotSnapshot(
  store: CandidateCrmStore,
  running = false,
  currentTaskId: string | null = null,
  accountSpaceIds?: ReadonlySet<string>,
): Promise<Omit<CandidateCrmAutopilotSnapshot, "replyTasks" | "agenda" | "runEvents">> {
  const [control, tasks] = await Promise.all([readCandidateCrmAutopilotControl(store), store.readEntities("questionnaire", accountSpaceIds)]);
  const parsedTasks = tasks.map(parseTask).map(projectTask).sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
  return {
    mode: control.mode,
    consentGranted: control.deepSeekConsent !== null,
    enabled: control.enabled,
    armed: control.armed,
    running,
    pausedReason: control.pauseReason,
    controlEpoch: control.controlEpoch,
    nextWakeAt: parsedTasks
      .filter((task) => task.status === "retry_wait" || task.status === "submission_uncertain")
      .map((task) => task.nextAttemptAt)
      .filter((value): value is string => Boolean(value))
      .sort()[0] ?? null,
    currentTaskId,
    tasks: parsedTasks,
  };
}

export async function setCandidateCrmAutopilotEnabled(store: CandidateCrmStore, enabled: boolean, consent?: CandidateCrmAutopilotConsent): Promise<void> {
  await writeCandidateCrmAutopilotEnabled(store, enabled, consent);
}

export function stopCandidateCrmAutopilot(browser: BrowserHost, controlEpoch: number, cancellationKeys?: string[]): Promise<void> {
  return browser.cancelPageAgentJobs({ sessionId: CANDIDATE_CRM_AUTOPILOT_SESSION_ID, controlEpoch, cancellationKeys, reason: "pause_session" });
}

export async function saveCandidateCrmAutopilotClarifications(
  store: CandidateCrmStore,
  taskId: string,
  answers: Record<string, string>,
): Promise<void> {
  const task = await findTask(store, taskId);
  if (task.status !== "awaiting_user") throw new Error("candidate_crm_questionnaire_not_waiting_for_user");
  const allowed = new Set(task.clarifications.map((item) => item.questionId));
  const entries = Object.entries(answers);
  if (!entries.length || entries.some(([questionId, answer]) => {
    const clarification = task.clarifications.find((item) => item.questionId === questionId);
    return !allowed.has(questionId) || !clarification || !answer.trim() || answer.length > 20_000 || !clarificationAnswerValid(clarification, answer);
  })) throw new Error("candidate_crm_questionnaire_clarification_invalid");
  const exactEntries = entries.map(([questionId, answer]) => [questionId, requiredDisplayText(answer, 20_000)] as const);
  const answeredIds = new Set(entries.map(([questionId]) => questionId));
  if (task.clarifications.some((item) => !answeredIds.has(item.questionId))) throw new Error("candidate_crm_questionnaire_clarification_incomplete");
  const updatedTask: QuestionnaireTaskRecord = {
    ...task,
    status: "detected",
    updatedAt: new Date().toISOString(),
    clarifications: [],
    userClarifications: { ...task.userClarifications, ...Object.fromEntries(exactEntries) },
    lastErrorCode: null,
    nextAttemptAt: null,
  };
  await store.upsertEntities([taskEntity(updatedTask)]);
}

export async function retryCandidateCrmQuestionnaire(store: CandidateCrmStore, taskId: string): Promise<void> {
  const task = await findTask(store, taskId);
  if (task.status === "submitting" || task.status === "submission_uncertain") throw new Error("candidate_crm_questionnaire_submission_uncertain");
  if (task.status !== "failed" && task.status !== "retry_wait") throw new Error("candidate_crm_questionnaire_not_retryable");
  await writeTask(store, {
    ...task,
    status: "detected",
    updatedAt: new Date().toISOString(),
    attemptCount: 0,
    nextAttemptAt: null,
    lastErrorCode: manualGoogleFormsHandoffCode(task.lastErrorCode),
  });
}

export async function dismissCandidateCrmQuestionnaire(store: CandidateCrmStore, taskId: string): Promise<void> {
  const task = await findTask(store, taskId);
  if (task.status === "submitted" || task.status === "dismissed_stale" || task.status === "dismissed_by_user") throw new Error("candidate_crm_questionnaire_already_terminal");
  if (task.status === "submitting" || task.status === "submission_uncertain") throw new Error("candidate_crm_questionnaire_submission_uncertain");
  if (task.status !== "awaiting_user" && task.status !== "failed" && task.status !== "retry_wait" && task.status !== "detected" && task.status !== "disabled") throw new Error("candidate_crm_questionnaire_not_dismissible");
  const now = new Date().toISOString();
  const dismissed: QuestionnaireTaskRecord = {
    ...task,
    status: "dismissed_by_user",
    updatedAt: now,
    phaseStartedAt: null,
    lastProgressAt: now,
    nextAttemptAt: null,
    clarifications: [],
    lastErrorCode: null,
  };
  await writeTask(store, dismissed);
  await recordCandidateCrmAutopilotEvent(store, runEvent(dismissed, "dismissed", dismissed.status));
}

export async function syncAndRunCandidateCrmAutopilot(input: {
  browser: BrowserHost;
  store: CandidateCrmStore;
  runtimeStore?: RuntimeSessionStore;
  onCurrentTask?: (taskId: string | null) => void;
  accountSpaceIds?: ReadonlySet<string>;
  shouldContinue?: () => boolean | Promise<boolean>;
}): Promise<void> {
  await syncCandidateCrmQuestionnaireTasks(input.store, input.accountSpaceIds);
  if (input.shouldContinue && !(await input.shouldContinue())) return;
  const snapshot = await readCandidateCrmAutopilotSnapshot(input.store, false, null, input.accountSpaceIds);
  if (!snapshot.enabled || !snapshot.armed) return;
  const tasks = (await input.store.readEntities("questionnaire", input.accountSpaceIds))
    .map(parseTask)
    .filter(isProcessable)
    .sort(oldestQuestionnaireTaskFirst)
    .slice(0, MAX_TASKS_PER_RUN);
  for (const task of tasks) {
    if (input.shouldContinue && !(await input.shouldContinue())) break;
    const control = await readCandidateCrmAutopilotControl(input.store);
    if (!control.enabled || !control.armed) break;
    const [conversation, opportunity] = await Promise.all([
      readCandidateCrmConversationControl(input.store, task.accountSpaceId, task.chatId),
      readCandidateCrmOpportunityControl(input.store, task.accountSpaceId, task.opportunityId),
    ]);
    const leasedTask = { ...task, controlEpoch: control.controlEpoch, conversationRevision: conversation.revision, opportunityRevision: opportunity.revision };
    if (!conversation.enabled || !opportunity.enabled) {
      const now = new Date().toISOString();
      if (task.status === "submitting" || task.status === "submission_uncertain") {
        const parked = { ...leasedTask, status: "submission_uncertain" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null, lastErrorCode: "candidate_crm_questionnaire_reconciliation_disabled_manual_review" };
        await writeTask(input.store, parked);
        await recordCandidateCrmAutopilotEvent(input.store, runEvent(parked, "needs_help", parked.status));
      } else {
        await writeTask(input.store, { ...leasedTask, status: "disabled", updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null });
      }
      continue;
    }
    await writeTask(input.store, leasedTask);
    input.onCurrentTask?.(task.taskId);
    await recordCandidateCrmAutopilotEvent(input.store, runEvent(leasedTask, "started", leasedTask.status));
    await processTask(input.browser, input.store, leasedTask, input.runtimeStore, input.shouldContinue ?? (() => true)).catch(async (error) => {
      if (isQuestionnaireSourceChanged(error)) {
        const latest = await findTask(input.store, task.taskId, task.accountSpaceId).catch(() => null);
        if (latest) detachVisibleWorkSlot(input.browser, latest.formTabId);
        await syncCandidateCrmQuestionnaireTasks(input.store, input.accountSpaceIds);
        const reset = await findTask(input.store, task.taskId, task.accountSpaceId).catch(() => null);
        if (reset) await recordCandidateCrmAutopilotEvent(input.store, runEvent(reset, "phase_changed", reset.status));
        return;
      }
      if (isQuestionnaireSourceSuperseded(error)) {
        const latest = await findTask(input.store, task.taskId, task.accountSpaceId).catch(() => null);
        if (latest && (latest.status === "submitting" || latest.status === "submission_uncertain")) {
          detachVisibleWorkSlot(input.browser, latest.formTabId);
          const now = new Date().toISOString();
          const parked = { ...latest, status: "submission_uncertain" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null, lastErrorCode: "candidate_crm_questionnaire_source_superseded_manual_review" };
          await writeTask(input.store, parked);
          await recordCandidateCrmAutopilotEvent(input.store, runEvent(parked, "needs_help", parked.status));
        } else if (latest && latest.status !== "submitted") {
          const now = new Date().toISOString();
          const dismissed = { ...latest, status: "dismissed_stale" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null, lastErrorCode: "candidate_crm_questionnaire_source_superseded" };
          await writeTask(input.store, dismissed);
          await recordCandidateCrmAutopilotEvent(input.store, runEvent(dismissed, "dismissed", dismissed.status));
        }
        return;
      }
      if (isLostIdentityOrLease(error)) return;
      const latest = await findTask(input.store, task.taskId, task.accountSpaceId).catch(() => task);
      if (latest.status === "submission_uncertain") {
        detachVisibleWorkSlot(input.browser, latest.formTabId);
        return;
      }
      if (latest.status === "submitting" && candidateCrmAutopilotErrorCode(error) !== "candidate_crm_action_receipt_write_failed") {
        detachVisibleWorkSlot(input.browser, latest.formTabId);
        const now = new Date().toISOString();
        const uncertain = { ...latest, status: "submission_uncertain" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: uncertainRecheckAt(), lastErrorCode: "candidate_crm_google_form_submission_unconfirmed" };
        await writeTask(input.store, uncertain);
        await recordCandidateCrmAutopilotEvent(input.store, runEvent(uncertain, "mutation_uncertain", uncertain.status));
        return;
      }
      const failure = classifyCandidateCrmAutopilotFailure(error);
      if (failure.kind === "control") {
        const [conversationControl, opportunityControl] = await Promise.all([
          readCandidateCrmConversationControl(input.store, latest.accountSpaceId, latest.chatId),
          readCandidateCrmOpportunityControl(input.store, latest.accountSpaceId, latest.opportunityId),
        ]);
        const updated = { ...latest, formTabId: null, status: conversationControl.enabled && opportunityControl.enabled ? "detected" as const : "disabled" as const, opportunityRevision: opportunityControl.revision, updatedAt: new Date().toISOString(), phaseStartedAt: null, lastProgressAt: new Date().toISOString(), nextAttemptAt: null, lastErrorCode: null };
        await writeTask(input.store, updated);
        await recordCandidateCrmAutopilotEvent(input.store, runEvent(updated, "control_applied", updated.status));
        return;
      }
      if (failure.kind === "deferred") {
        const updated = { ...latest, formTabId: null, status: "retry_wait" as const, updatedAt: new Date().toISOString(), phaseStartedAt: null, lastProgressAt: new Date().toISOString(), nextAttemptAt: new Date(Date.now() + failure.retryAfterMs).toISOString(), lastErrorCode: failure.code };
        await writeTask(input.store, updated);
        await recordCandidateCrmAutopilotEvent(input.store, runEvent(updated, "retry_scheduled", updated.status));
        return;
      }
      if (failure.kind === "needs_help") {
        const keepWorkTab = failure.code.startsWith("candidate_crm_google_form_");
        if (keepWorkTab) detachVisibleWorkSlot(input.browser, latest.formTabId);
        const updated = { ...latest, formTabId: keepWorkTab ? latest.formTabId : null, status: "failed" as const, updatedAt: new Date().toISOString(), phaseStartedAt: null, lastProgressAt: new Date().toISOString(), nextAttemptAt: null, lastErrorCode: failure.code };
        await writeTask(input.store, updated);
        await recordCandidateCrmAutopilotEvent(input.store, runEvent(updated, "needs_help", updated.status));
        return;
      }
      const attemptCount = latest.attemptCount + 1;
      const retryable = attemptCount < MAX_ATTEMPTS;
      const updated = {
        ...latest,
        formTabId: null,
        status: retryable ? "retry_wait" : "failed",
        updatedAt: new Date().toISOString(),
        phaseStartedAt: null,
        lastProgressAt: new Date().toISOString(),
        attemptCount,
        nextAttemptAt: retryable ? new Date(Date.now() + failure.retryAfterMs).toISOString() : null,
        lastErrorCode: failure.code,
      } as QuestionnaireTaskRecord;
      await writeTask(input.store, updated);
      await recordCandidateCrmAutopilotEvent(input.store, runEvent(updated, retryable ? "retry_scheduled" : "needs_help", updated.status));
    }).finally(() => {
      input.browser.releaseBridgeOwner("hh", ownerKey(task), task.accountSpaceId);
      input.onCurrentTask?.(null);
    });
  }
}

export async function syncCandidateCrmQuestionnaireTasks(store: CandidateCrmStore, accountSpaceIds?: ReadonlySet<string>): Promise<void> {
  await detectQuestionnaires(store, accountSpaceIds);
}

async function detectQuestionnaires(store: CandidateCrmStore, accountSpaceIds?: ReadonlySet<string>): Promise<void> {
  const [messages, existingEntities, control, overrides, opportunityControlEntities, conversations, negotiations] = await Promise.all([
    store.readEntities("message", accountSpaceIds),
    store.readEntities("questionnaire", accountSpaceIds),
    readCandidateCrmAutopilotControl(store),
    store.readEntities("conversation_autopilot", accountSpaceIds),
    store.readEntities("opportunity_autopilot", accountSpaceIds),
    store.readEntities("conversation", accountSpaceIds),
    store.readEntities("negotiation", accountSpaceIds),
  ]);
  const existing = existingEntities.map(parseTask);
  const entities: CandidateCrmEntityInput[] = [];
  const messageByKey = new Map((messages as EntityLike[]).map((message) => [`${message.accountSpaceId}:${optionalText(message.payload.chatId)}:${optionalText(message.payload.messageId)}`, message]));
  const activeSources = activeQuestionnaireSources(messages as EntityLike[]);
  const activeSourceKeys = new Set([...activeSources.values()].map(questionnaireSourceKey));
  const conversationControls = new Map((overrides as EntityLike[]).map((entity) => [`${entity.accountSpaceId}:${optionalText(entity.payload.chatId)}`, { enabled: entity.payload.enabled !== false, revision: nonnegativeIntegerOr(entity.payload.revision, 0) }]));
  const opportunityControls = new Map((opportunityControlEntities as EntityLike[]).map((entity) => [optionalText(entity.payload.opportunityId), { enabled: entity.payload.enabled !== false, revision: nonnegativeIntegerOr(entity.payload.revision, 0) }]));
  for (const task of existing) {
    if (task.status === "submitted" || task.status === "dismissed_stale" || task.status === "dismissed_by_user") continue;
    const key = `${task.accountSpaceId}:${task.chatId}`;
    const conversation = (conversations as EntityLike[]).find((candidate) => candidate.accountSpaceId === task.accountSpaceId && candidate.payload.chatId === task.chatId);
    const negotiation = negotiationForConversation(negotiations as EntityLike[], conversation);
    const terminalOpportunity = isCandidateCrmTerminalOpportunitySource(negotiation?.payload ?? {}, conversation?.payload);
    const conversationControl = conversationControls.get(key) ?? { enabled: true, revision: 0 };
    const opportunityControl = opportunityControls.get(task.opportunityId) ?? { enabled: true, revision: 0 };
    const uncertaintyDisabled = !terminalOpportunity && task.status === "submission_uncertain" && (!conversationControl.enabled || !opportunityControl.enabled);
    const sourceMessage = messageByKey.get(`${key}:${task.sourceMessageId}`);
    const sourceExists = Boolean(sourceMessage);
    const sourceIsLatest = activeSourceKeys.has(questionnaireSourceIdentityKey(task.accountSpaceId, task.chatId, task.sourceMessageId, task.sourceFormUrl));
    const sourceIntent = questionnaireSourceIntent(optionalText(sourceMessage?.payload.text));
    const sourceApproved = task.userClarifications[FORM_SOURCE_CONFIRMATION_ID] === FORM_SOURCE_CONFIRMATION_OPTION;
    const sourceNeedsConfirmation = sourceExists && sourceIsLatest && sourceIntent === "ambiguous" && !sourceApproved;
    const liveSourceContentHash = sourceMessage ? sourceMessageContentHash(sourceMessage.payload) : null;
    const sourceChanged = Boolean(liveSourceContentHash && task.sourceContentHash && liveSourceContentHash !== task.sourceContentHash);
    if (sourceChanged && task.status !== "submitting" && task.status !== "submission_uncertain") {
      const now = new Date().toISOString();
      const status: CandidateCrmQuestionnaireStatus = terminalOpportunity ? "dismissed_stale"
        : !sourceIsLatest ? "dismissed_stale"
          : !conversationControl.enabled || !opportunityControl.enabled ? "disabled"
          : sourceNeedsConfirmation ? "awaiting_user" : "detected";
      entities.push(taskEntity({
        ...task,
        sourceContentHash: liveSourceContentHash,
        formTabId: null,
        googleAccountEmail: null,
        googleIdentityDisclosure: null,
        status,
        updatedAt: now,
        phaseStartedAt: null,
        lastProgressAt: now,
        answers: [],
        userClarifications: {},
        answeredCount: 0,
        clarifications: sourceNeedsConfirmation ? [sourceConfirmationClarification()] : [],
        manualHandoff: null,
        aiProvenance: null,
        attemptCount: 0,
        nextAttemptAt: null,
        lastErrorCode: null,
        conversationRevision: conversationControl.revision,
        opportunityRevision: opportunityControl.revision,
      }));
      continue;
    }
    const status: CandidateCrmQuestionnaireStatus = terminalOpportunity ? "dismissed_stale"
      : task.status === "submitting" || task.status === "submission_uncertain" ? "submission_uncertain"
      : !sourceExists || !sourceIsLatest ? "dismissed_stale"
      : !conversationControl.enabled || !opportunityControl.enabled ? "disabled"
        : sourceNeedsConfirmation ? "awaiting_user"
        : task.status === "disabled" ? "detected"
          : task.status;
    const clarifications = sourceNeedsConfirmation ? [sourceConfirmationClarification()] : task.clarifications.filter((item) => item.questionId !== FORM_SOURCE_CONFIRMATION_ID);
    const clarificationChanged = JSON.stringify(clarifications) !== JSON.stringify(task.clarifications);
    if (status !== task.status || clarificationChanged || liveSourceContentHash !== task.sourceContentHash || task.conversationRevision !== conversationControl.revision || task.opportunityRevision !== opportunityControl.revision) {
      const now = new Date().toISOString();
      entities.push(taskEntity({ ...task, sourceContentHash: task.sourceContentHash ?? liveSourceContentHash, status, clarifications, conversationRevision: conversationControl.revision, opportunityRevision: opportunityControl.revision, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: status === "submission_uncertain" ? (uncertaintyDisabled ? null : uncertainRecheckAt()) : null, lastErrorCode: uncertaintyDisabled ? "candidate_crm_questionnaire_reconciliation_disabled_manual_review" : task.lastErrorCode }));
    }
  }
  for (const message of messages as EntityLike[]) {
    if (message.payload.actorKind !== "recruiter" && message.payload.actorKind !== "automation") continue;
    const chatId = optionalText(message.payload.chatId);
    const sourceMessageId = optionalText(message.payload.messageId);
    if (!chatId || !sourceMessageId) continue;
    for (const formUrl of formUrlsFromMessage(message.payload)) {
      if (!activeSourceKeys.has(questionnaireSourceKey({ message, formUrl }))) continue;
      const formId = googleFormIdFromUrl(formUrl) ?? `url:${shortHash(formUrl)}`;
      if (existing.some((task) => task.accountSpaceId === message.accountSpaceId && task.chatId === chatId && task.sourceMessageId === sourceMessageId && (task.formId === formId || task.sourceFormUrl === formUrl))) continue;
      const now = new Date().toISOString();
      const conversation = (conversations as EntityLike[]).find((candidate) => candidate.accountSpaceId === message.accountSpaceId && candidate.payload.chatId === chatId);
      const negotiationTopicId = optionalText(conversation?.payload.negotiationTopicId);
      const vacancyId = optionalText(conversation?.payload.vacancyId);
      const negotiation = (negotiations as EntityLike[]).find((candidate) => candidate.accountSpaceId === message.accountSpaceId && (candidate.payload.negotiationTopicId === negotiationTopicId || candidate.payload.vacancyId === vacancyId));
      if (isCandidateCrmTerminalOpportunitySource(negotiation?.payload ?? {}, conversation?.payload)) continue;
      const opportunityId = candidateCrmOpportunityId(message.accountSpaceId, {
        vacancyId: optionalText(negotiation?.payload.vacancyId) ?? vacancyId,
        negotiationTopicId: optionalText(negotiation?.payload.negotiationTopicId) ?? negotiationTopicId,
        chatId,
      });
      const conversationControl = conversationControls.get(`${message.accountSpaceId}:${chatId}`) ?? { enabled: true, revision: 0 };
      const opportunityControl = opportunityControls.get(opportunityId) ?? { enabled: true, revision: 0 };
      const sourceNeedsConfirmation = questionnaireSourceIntent(optionalText(message.payload.text)) === "ambiguous";
      const task: QuestionnaireTaskRecord = {
        schemaVersion: 1,
        taskId: `questionnaire_${shortHash(`${message.accountSpaceId}:${chatId}:${sourceMessageId}:${formUrl}`)}`,
        accountSpaceId: message.accountSpaceId,
        chatId,
        opportunityId,
        sourceMessageId,
        sourceContentHash: sourceMessageContentHash(message.payload),
        formId,
        formUrl,
        sourceFormUrl: formUrl,
        formTabId: null,
        clarificationSchemaHash: null,
        googleAccountEmail: null,
        googleIdentityDisclosure: null,
        formTitle: null,
        status: conversationControl.enabled && opportunityControl.enabled ? sourceNeedsConfirmation ? "awaiting_user" : "detected" : "disabled",
        detectedAt: sourceMessageTimestamp(message),
        updatedAt: now,
        phaseStartedAt: null,
        lastProgressAt: now,
        questionCount: 0,
        answeredCount: 0,
        clarifications: sourceNeedsConfirmation ? [sourceConfirmationClarification()] : [],
        manualHandoff: null,
        lastErrorCode: null,
        submittedAt: null,
        answers: [],
        userClarifications: {},
        attemptCount: 0,
        nextAttemptAt: null,
        controlEpoch: control.controlEpoch,
        conversationRevision: conversationControl.revision,
        opportunityRevision: opportunityControl.revision,
        aiProvenance: null,
        evidenceRefs: [message.entityKey],
      };
      entities.push(taskEntity(task));
      existing.push(task);
    }
  }
  await store.upsertEntities(entities);
}

function negotiationForConversation(negotiations: readonly EntityLike[], conversation: EntityLike | undefined): EntityLike | undefined {
  if (!conversation) return undefined;
  const negotiationTopicId = optionalText(conversation.payload.negotiationTopicId);
  const vacancyId = optionalText(conversation.payload.vacancyId);
  return negotiations.find((entity) => entity.accountSpaceId === conversation.accountSpaceId
    && (entity.payload.negotiationTopicId === negotiationTopicId || Boolean(vacancyId && entity.payload.vacancyId === vacancyId)));
}

async function processTask(browser: BrowserHost, store: CandidateCrmStore, original: QuestionnaireTaskRecord, runtimeStore: RuntimeSessionStore | undefined, shouldContinue: () => boolean | Promise<boolean>): Promise<void> {
  await assertExecutionLease(browser, store, original, shouldContinue);
  const sourceMessage = await readSourceMessage(store, original.accountSpaceId, original.chatId, original.sourceMessageId);
  const sourceInstruction = optionalText(sourceMessage?.payload.text)?.replace(/https?:\/\/\S+/giu, " ") ?? null;
  const sourceForbidsAi = detectExplicitAiAssistanceProhibition(sourceInstruction);
  const startedAt = new Date().toISOString();
  let task = original.status === "submission_uncertain"
    ? await writeAndReturn(store, { ...original, updatedAt: startedAt, lastProgressAt: startedAt, nextAttemptAt: new Date(Date.now() + 15 * 60_000).toISOString() })
    : await transition(store, original, "reading");
  const boundTabId = task.formTabId;
  let opened: { observation: GoogleFormsPageObservation; tabId: number };
  try {
    opened = await runGoogleFormsCommand<GoogleFormsPageObservation>(
      browser,
      store,
      task,
      { commandId: GOOGLE_FORMS_COMMAND_IDS.inspect, formId: task.formId },
      boundTabId ?? 0,
      boundTabId === null ? task.formUrl : null,
      shouldContinue,
    );
  } catch (error) {
    if (boundTabId !== null && (original.status === "submitting" || original.status === "submission_uncertain") && isWorkTabUnavailable(error)) {
      const now = new Date().toISOString();
      detachVisibleWorkSlot(browser, boundTabId);
      const uncertain = {
        ...task,
        formTabId: null,
        status: "submission_uncertain" as const,
        updatedAt: now,
        phaseStartedAt: null,
        lastProgressAt: now,
        nextAttemptAt: null,
        lastErrorCode: "candidate_crm_google_form_submission_unconfirmed_manual_review",
      };
      await writeTask(store, uncertain);
      await recordCandidateCrmAutopilotEvent(store, runEvent(uncertain, "needs_help", uncertain.status));
      return;
    }
    const manualCode = manualGoogleFormsHandoffCode(task.lastErrorCode);
    if (boundTabId === null || !manualCode || !isWorkTabUnavailable(error)) throw error;
    const now = new Date().toISOString();
    await writeTask(store, { ...task, formTabId: null, updatedAt: now, lastProgressAt: now, lastErrorCode: manualCode });
    throw new Error(manualCode);
  }
  const formTabId = opened.tabId;
  task = await writeAndReturn(store, { ...task, formTabId, updatedAt: new Date().toISOString(), lastErrorCode: null });
  let page = opened.observation;
  const schemaBoundClarificationIds = Object.keys(task.userClarifications).filter((questionId) => questionId !== FORM_SOURCE_CONFIRMATION_ID && questionId !== GOOGLE_IDENTITY_CONFIRMATION_ID);
  if (page.status === "ready" && schemaBoundClarificationIds.length && task.clarificationSchemaHash !== page.schemaHash) {
    const preserved = Object.fromEntries(Object.entries(task.userClarifications).filter(([questionId]) => questionId === FORM_SOURCE_CONFIRMATION_ID || questionId === GOOGLE_IDENTITY_CONFIRMATION_ID));
    task = await writeAndReturn(store, { ...task, userClarifications: preserved, clarificationSchemaHash: null, answers: [], answeredCount: 0, clarifications: [], aiProvenance: null, updatedAt: new Date().toISOString() });
  }
  const newerCanonicalTask = await findNewerQuestionnaireTaskForForm(store, task, page.formId);
  if (newerCanonicalTask) {
    const now = new Date().toISOString();
    const dismissed = { ...task, formId: page.formId, status: "dismissed_stale" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null, lastErrorCode: "candidate_crm_questionnaire_canonical_form_superseded", manualHandoff: null };
    await writeTask(store, dismissed);
    await recordCandidateCrmAutopilotEvent(store, runEvent(dismissed, "dismissed", dismissed.status));
    return;
  }
  if (page.status === "submitted") {
    const now = new Date().toISOString();
    await settleOnlyUnresolvedQuestionnaireReceipt(store, task.accountSpaceId, task.taskId, "confirmed", "confirmation_page", page.diagnostics ?? []);
    const completed = { ...task, status: "submitted" as const, updatedAt: now, phaseStartedAt: null, submittedAt: now, nextAttemptAt: null, lastErrorCode: null, manualHandoff: null };
    await writeTask(store, completed);
    await recordCandidateCrmAutopilotEvent(store, runEvent(completed, "mutation_confirmed", completed.status));
    return;
  }
  if (page.status !== "ready") throw new Error(`candidate_crm_google_form_${page.status}`);
  if (sourceForbidsAi) {
    const now = new Date().toISOString();
    const parked = { ...task, formTabId, status: "failed" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null, lastErrorCode: "candidate_crm_google_form_manual_assessment_required", manualHandoff: null };
    detachVisibleWorkSlot(browser, formTabId);
    await writeTask(store, parked);
    await recordCandidateCrmAutopilotEvent(store, runEvent(parked, "needs_help", parked.status));
    return;
  }
  if (original.status === "submitting" || original.status === "submission_uncertain") {
    const now = new Date().toISOString();
    const uncertain = { ...task, status: "submission_uncertain" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: uncertainRecheckAt(), lastErrorCode: "candidate_crm_google_form_submission_unconfirmed" };
    await writeTask(store, uncertain);
    await recordCandidateCrmAutopilotEvent(store, runEvent(uncertain, "mutation_uncertain", uncertain.status));
    return;
  }
  const identityBinding = await bindGoogleFormsIdentity(store, task, page, formTabId, browser);
  if (!identityBinding) return;
  task = identityBinding;
  if (await parkQuestionnaireRisk(browser, store, task, page, formTabId)) return;
  if (!page.questions.length) {
    await parkUnrecognizedQuestionnairePage(browser, store, task, page, formTabId);
    return;
  }
  if (
    task.userClarifications[CANDIDATE_CRM_FORM_SUBMIT_CONFIRMATION_ID] === CANDIDATE_CRM_FORM_SUBMIT_CONFIRMATION_OPTION
    && task.clarificationSchemaHash === page.schemaHash
    && task.answers.length > 0
    && task.aiProvenance
  ) {
    task = await writeAndReturn(store, { ...task, status: "filling", updatedAt: new Date().toISOString(), clarifications: [], lastErrorCode: null, manualHandoff: null });
    await fillAndSubmit(browser, store, task, task.answers, formTabId, page.schemaHash, runtimeStore, shouldContinue);
    return;
  }
  task = await writeAndReturn(store, { ...task, formId: page.formId, formUrl: canonicalFormUrl(page, task.formUrl), formTitle: page.title, questionCount: page.questions.length, status: "answering", updatedAt: new Date().toISOString(), lastErrorCode: null, manualHandoff: null });
  const context = await buildCandidateCrmAiContext(browser, store, task, runtimeStore, () => assertExecutionLease(browser, store, task, shouldContinue));
  const questionIds = new Set(page.questions.map((question) => question.questionId));
  const questionUserClarifications = Object.fromEntries(Object.entries(task.userClarifications).filter(([questionId]) => questionIds.has(questionId)));
  assertCandidateCrmPromptSafe(page.title, page.instructions ?? [], page.questions, context.vacancy, context.company, context.conversation, context.messages, context.questionnaires, context.priorAutoApply);
  const prompt = await renderCandidateCrmQuestionnaireAutopilotPrompt({
    taskId: task.taskId,
    formTitle: page.title,
    formInstructions: page.instructions ?? [],
    questions: page.questions,
    candidateContext: context.candidate,
    candidateEvidence: context.candidateEvidence,
    vacancyContext: context.vacancy,
    companyContext: context.company,
    conversationContext: context.messages,
    priorAutoApplyContext: context.priorAutoApply,
    userClarifications: questionUserClarifications,
  });
  if (prompt.disabledReason) throw new Error(prompt.disabledReason);
  const allowedFactRefs = new Set(context.candidateEvidence.map((item) => item.evidenceId));
  const ai = await runCandidateCrmAi(browser, task.taskId, "candidate_crm_questionnaire_autopilot", prompt.text, prompt.promptHash, context.deepSeekSettings, task.controlEpoch, async () => { await assertExecutionLease(browser, store, task, shouldContinue); return true; }, (text) => parseQuestionnaireAutopilotPlan(text, task.taskId, page.questions, questionUserClarifications, allowedFactRefs), (operation) => recordAiOperation(store, task, operation));
  await assertExecutionLease(browser, store, task, shouldContinue);
  if (await readCandidateCrmCandidateContextRevision(browser, store, task.accountSpaceId, runtimeStore) !== context.candidateContextRevision) {
    throw new Error("candidate_crm_candidate_context_changed");
  }
  const plan = ai.value;
  const aiProvenance: CandidateCrmAiProvenance = { aiInputHash: ai.aiInputHash, promptHash: ai.promptHash, answerHash: ai.answerHash, deepSeekSpaceId: ai.deepSeekSpaceId, candidateContextRevision: context.candidateContextRevision };
  const byQuestion = new Map(page.questions.map((question) => [question.questionId, question]));
  const draftAnswers: StoredGoogleFormsAnswer[] = plan.answers.map((answer) => ({ ...answer, questionTitle: byQuestion.get(answer.questionId)?.title ?? null }));
  const groundingNeedsUser = plan.answers.flatMap((answer) => {
    if (questionUserClarifications[answer.questionId]) return [];
    const question = byQuestion.get(answer.questionId);
    if (!question) return [];
    const risk = classifyCandidateCrmQuestionnaireAnswerGroundingRisk(question, questionnaireAnswerValues(answer), plan.factRefsByQuestionId[answer.questionId] ?? [], context.candidateEvidence);
    return risk ? [{ questionId: answer.questionId, prompt: risk.userQuestion, reason: "missing_fact" as const }] : [];
  });
  const needsUser = [...plan.needsUser, ...groundingNeedsUser.filter((item) => !plan.needsUser.some((existing) => existing.questionId === item.questionId))];
  if (needsUser.length) {
    const clarifications: CandidateCrmQuestionnaireClarification[] = needsUser.map((item) => {
      const question = byQuestion.get(item.questionId);
      return { questionId: item.questionId, questionTitle: question?.title ?? "Вопрос анкеты", prompt: item.prompt, answerType: question?.type === "single_choice" || question?.type === "multi_choice" ? question.type : "text", options: [...(question?.options ?? [])] };
    });
    await writeTask(store, { ...task, formTabId: null, clarificationSchemaHash: page.schemaHash, status: "awaiting_user", updatedAt: new Date().toISOString(), answers: plan.answers, answeredCount: plan.answers.length, clarifications, aiProvenance, nextAttemptAt: null, lastErrorCode: null, manualHandoff: null });
    return;
  }
  const control = await readCandidateCrmAutopilotControl(store);
  const source = await readSourceMessage(store, task.accountSpaceId, task.chatId, task.sourceMessageId);
  const sourceAndInstructions = [...(page.instructions ?? []), ...(optionalText(source?.payload.text) ? [optionalText(source?.payload.text)!] : [])];
  const reviewAlreadyApproved = task.userClarifications[CANDIDATE_CRM_FORM_SUBMIT_CONFIRMATION_ID] === CANDIDATE_CRM_FORM_SUBMIT_CONFIRMATION_OPTION;
  const submitConfirmation = control.mode === "review" && !reviewAlreadyApproved
    ? {
      questionId: CANDIDATE_CRM_FORM_SUBMIT_CONFIRMATION_ID,
      questionTitle: "Проверка перед отправкой",
      prompt: `NN подготовил ${plan.answers.length} ${plan.answers.length === 1 ? "ответ" : "ответов"}. Проверьте их: до вашего разрешения NN не вводил значения в Google Forms и не нажимал «Отправить».`,
      answerType: "single_choice" as const,
      options: [CANDIDATE_CRM_FORM_SUBMIT_CONFIRMATION_OPTION],
    }
    : candidateCrmQuestionnaireSubmitConfirmation(page.title, page.questions, task.userClarifications, sourceAndInstructions);
  if (submitConfirmation) {
    const now = new Date().toISOString();
    const parked = { ...task, formTabId, clarificationSchemaHash: page.schemaHash, status: "awaiting_user" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, answers: draftAnswers, answeredCount: draftAnswers.length, clarifications: [submitConfirmation], aiProvenance, nextAttemptAt: null, lastErrorCode: null, manualHandoff: null };
    detachVisibleWorkSlot(browser, formTabId);
    await writeTask(store, parked);
    await recordCandidateCrmAutopilotEvent(store, runEvent(parked, "needs_help", parked.status));
    return;
  }
  task = await writeAndReturn(store, { ...task, status: "filling", updatedAt: new Date().toISOString(), answers: draftAnswers, answeredCount: draftAnswers.length, clarifications: [], aiProvenance, lastErrorCode: null });
  await fillAndSubmit(browser, store, task, draftAnswers, formTabId, page.schemaHash, runtimeStore, shouldContinue);
}

async function bindGoogleFormsIdentity(
  store: CandidateCrmStore,
  original: QuestionnaireTaskRecord,
  page: GoogleFormsPageObservation,
  formTabId: number,
  browser: BrowserHost,
): Promise<QuestionnaireTaskRecord | null> {
  const googleAccountEmail = optionalEmail(page.signedInEmail);
  const googleIdentityDisclosure = parseGoogleIdentityDisclosure(page.identityDisclosure);
  const hadBinding = original.googleAccountEmail !== null || original.googleIdentityDisclosure !== null;
  const identityChanged = hadBinding && (original.googleAccountEmail !== googleAccountEmail || original.googleIdentityDisclosure !== googleIdentityDisclosure);
  const userClarifications = identityChanged
    ? Object.fromEntries(Object.entries(original.userClarifications).filter(([questionId]) => questionId !== GOOGLE_IDENTITY_CONFIRMATION_ID))
    : original.userClarifications;
  let task = await writeAndReturn(store, {
    ...original,
    googleAccountEmail,
    googleIdentityDisclosure,
    userClarifications,
    ...(identityChanged ? { answers: [], answeredCount: 0, clarifications: [], aiProvenance: null } : {}),
    updatedAt: new Date().toISOString(),
  });
  if (!googleAccountEmail) {
    if (googleIdentityDisclosure === null || googleIdentityDisclosure === "not_shared") return task;
    const now = new Date().toISOString();
    const manualHandoff: CandidateCrmQuestionnaireManualHandoff = { kind: "field", questions: [{ questionId: GOOGLE_IDENTITY_CONFIRMATION_ID, questionTitle: "Google-аккаунт формы" }] };
    const parked = { ...task, status: "failed" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null, lastErrorCode: "candidate_crm_google_form_identity_unverified", manualHandoff };
    detachVisibleWorkSlot(browser, formTabId);
    await writeTask(store, parked);
    await recordCandidateCrmAutopilotEvent(store, runEvent(parked, "needs_help", parked.status));
    return null;
  }
  const option = googleIdentityConfirmationOption(googleAccountEmail);
  if (task.userClarifications[GOOGLE_IDENTITY_CONFIRMATION_ID] === option) return task;
  const now = new Date().toISOString();
  const clarification: CandidateCrmQuestionnaireClarification = {
    questionId: GOOGLE_IDENTITY_CONFIRMATION_ID,
    questionTitle: "Google-аккаунт формы",
    prompt: googleIdentityDisclosure === "shared"
      ? `Google сообщает, что форма передаст адрес ${googleAccountEmail}. Разрешить отправку именно с этого аккаунта?`
      : googleIdentityDisclosure === "not_shared"
        ? `Форма открыта под ${googleAccountEmail}. Google сообщает, что адрес не будет напрямую передан, но ответ сохранится от имени этого аккаунта. Разрешить использовать именно его?`
        : `Форма открыта под ${googleAccountEmail}, но NN не смог точно определить, будет ли адрес передан. Проверьте форму и разрешите отправку только если аккаунт выбран верно.`,
    answerType: "single_choice",
    options: [option],
  };
  const parked = { ...task, formTabId: null, clarificationSchemaHash: page.schemaHash, status: "awaiting_user" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, answers: [], answeredCount: 0, clarifications: [clarification], aiProvenance: null, nextAttemptAt: null, lastErrorCode: null, manualHandoff: null };
  detachVisibleWorkSlot(browser, formTabId);
  await writeTask(store, parked);
  await recordCandidateCrmAutopilotEvent(store, runEvent(parked, "needs_help", parked.status));
  return null;
}

async function parkQuestionnaireRisk(
  browser: BrowserHost,
  store: CandidateCrmStore,
  task: QuestionnaireTaskRecord,
  page: GoogleFormsPageObservation,
  formTabId: number,
): Promise<boolean> {
  const sourceMessage = await readSourceMessage(store, task.accountSpaceId, task.chatId, task.sourceMessageId);
  const sourceInstruction = optionalText(sourceMessage?.payload.text);
  const risk = classifyCandidateCrmQuestionnaireRisk(page.title, page.questions, task.userClarifications, [...(page.instructions ?? []), ...(sourceInstruction ? [sourceInstruction] : [])]);
  if (risk.manualReason) {
    const now = new Date().toISOString();
    const manualHandoff = questionnaireManualHandoff(page, risk.manualQuestionIds, "field") ?? {
      kind: "field" as const,
      questions: [{ questionId: "form_level_risk", questionTitle: page.title || "Вся анкета" }],
    };
    const parked = { ...task, formId: page.formId, formUrl: canonicalFormUrl(page, task.formUrl), formTitle: page.title, questionCount: page.questions.length, status: "failed" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null, lastErrorCode: risk.manualReason === "assessment_integrity" ? "candidate_crm_google_form_manual_assessment_required" : risk.manualReason === "external_action" ? "candidate_crm_google_form_manual_external_action_required" : "candidate_crm_google_form_manual_sensitive_data_required", manualHandoff };
    detachVisibleWorkSlot(browser, formTabId);
    await writeTask(store, parked);
    await recordCandidateCrmAutopilotEvent(store, runEvent(parked, "needs_help", parked.status));
    return true;
  }
  if (!risk.clarifications.length) return false;
  const now = new Date().toISOString();
  const parked = { ...task, formId: page.formId, formUrl: canonicalFormUrl(page, task.formUrl), formTitle: page.title, formTabId: null, clarificationSchemaHash: page.schemaHash, questionCount: page.questions.length, status: "awaiting_user" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, answers: [], answeredCount: 0, clarifications: risk.clarifications, aiProvenance: null, nextAttemptAt: null, lastErrorCode: null, manualHandoff: null };
  detachVisibleWorkSlot(browser, formTabId);
  await writeTask(store, parked);
  await recordCandidateCrmAutopilotEvent(store, runEvent(parked, "needs_help", parked.status));
  return true;
}

async function fillAndSubmit(browser: BrowserHost, store: CandidateCrmStore, original: QuestionnaireTaskRecord, answers: GoogleFormsAnswer[], formTabId: number, expectedSchemaHash: string, runtimeStore: RuntimeSessionStore | undefined, shouldContinue: () => boolean | Promise<boolean>): Promise<void> {
  let task = original;
  let pendingReceiptId: string | null = null;
  const executionAnswers: GoogleFormsAnswer[] = answers.map(({ questionTitle: _questionTitle, ...answer }: StoredGoogleFormsAnswer) => answer as GoogleFormsAnswer);
  for (let pageIndex = 0; pageIndex < MAX_FORM_PAGES; pageIndex += 1) {
    const page = (await runGoogleFormsCommand<GoogleFormsPageObservation>(browser, store, task, { commandId: GOOGLE_FORMS_COMMAND_IDS.inspect, formId: task.formId }, formTabId, null, shouldContinue)).observation;
    if (page.status === "submitted") {
      const now = new Date().toISOString();
      if (pendingReceiptId) await settleCandidateCrmActionReceipt(store, task.accountSpaceId, pendingReceiptId, "confirmed", { confirmationKind: "confirmation_page", evidenceRefs: page.diagnostics ?? [] });
      else await settleOnlyUnresolvedQuestionnaireReceipt(store, task.accountSpaceId, task.taskId, "confirmed", "confirmation_page", page.diagnostics ?? []);
      const completed = { ...task, status: "submitted" as const, updatedAt: now, phaseStartedAt: null, submittedAt: now, nextAttemptAt: null, lastErrorCode: null };
      await writeTask(store, completed);
      await recordCandidateCrmAutopilotEvent(store, runEvent(completed, "mutation_confirmed", completed.status));
      return;
    }
    if (page.status !== "ready") throw new Error(`candidate_crm_google_form_${page.status}`);
    if (!googleIdentityMatchesTask(page, task)) throw new Error("candidate_crm_google_form_identity_changed");
    if (task.status === "submission_uncertain") {
      detachVisibleWorkSlot(browser, task.formTabId);
      const now = new Date().toISOString();
      await writeTask(store, { ...task, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: new Date(Date.now() + 15 * 60_000).toISOString(), lastErrorCode: "candidate_crm_google_form_submission_unconfirmed" });
      return;
    }
    if ((page.unboundVisibleQuestionCount ?? 0) > 0) {
      const now = new Date().toISOString();
      const manualHandoff = questionnaireManualHandoff(page, page.questions.map((question) => question.questionId), "field") ?? {
        kind: "field" as const,
        questions: [{ questionId: "unbound_visible_question", questionTitle: "Нераспознанное поле Google Forms" }],
      };
      const parked = { ...task, status: "failed" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null, lastErrorCode: "candidate_crm_google_form_dom_unrecognized", manualHandoff };
      detachVisibleWorkSlot(browser, formTabId);
      await writeTask(store, parked);
      await recordCandidateCrmAutopilotEvent(store, runEvent(parked, "needs_help", parked.status));
      return;
    }
    if (page.schemaHash !== expectedSchemaHash) throw new Error("candidate_crm_google_form_schema_changed");
    if (await parkQuestionnaireRisk(browser, store, task, page, formTabId)) return;
    if (!page.questions.length) {
      await parkUnrecognizedQuestionnairePage(browser, store, task, page, formTabId);
      return;
    }
    if (page.currentQuestionIds.length) {
      await assertExecutionLease(browser, store, task, shouldContinue);
      const fill = (await runGoogleFormsCommand<GoogleFormsFillObservation>(browser, store, task, { commandId: GOOGLE_FORMS_COMMAND_IDS.fillCurrentPage, formId: task.formId, expectedSchemaHash, answers: executionAnswers }, formTabId, null, shouldContinue)).observation;
      const manualQuestionIds = fill.manualQuestionIds ?? [];
      if (manualQuestionIds.length) {
        const manualHandoff = questionnaireManualHandoff(page, manualQuestionIds);
        const fileUploadRequired = manualHandoff?.kind === "file_upload";
        const now = new Date().toISOString();
        const parked = { ...task, status: "failed" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null, lastErrorCode: fileUploadRequired ? "candidate_crm_google_form_manual_file_upload_required" : "candidate_crm_google_form_manual_field_required", manualHandoff };
        detachVisibleWorkSlot(browser, formTabId);
        await writeTask(store, parked);
        await recordCandidateCrmAutopilotEvent(store, runEvent(parked, "needs_help", parked.status));
        return;
      }
      if (!fill.valid || fill.missingAnswerQuestionIds.length || fill.failedQuestionIds.length) throw new Error("candidate_crm_google_form_fill_verification_failed");
    }
    if (!page.availableAction) throw new Error("candidate_crm_google_form_action_missing");
    if (page.availableAction === "submit") {
      const source = await readSourceMessage(store, task.accountSpaceId, task.chatId, task.sourceMessageId);
      const clarification = candidateCrmQuestionnaireSubmitConfirmation(
        page.title,
        page.questions,
        task.userClarifications,
        [...(page.instructions ?? []), ...(optionalText(source?.payload.text) ? [optionalText(source?.payload.text)!] : [])],
      );
      if (clarification) {
        const now = new Date().toISOString();
        const parked = {
          ...task,
          formTabId,
          clarificationSchemaHash: page.schemaHash,
          status: "awaiting_user" as const,
          updatedAt: now,
          phaseStartedAt: null,
          lastProgressAt: now,
          clarifications: [clarification],
          nextAttemptAt: null,
          lastErrorCode: null,
          manualHandoff: null,
        };
        detachVisibleWorkSlot(browser, formTabId);
        await writeTask(store, parked);
        await recordCandidateCrmAutopilotEvent(store, runEvent(parked, "needs_help", parked.status));
        return;
      }
    }
    await assertLiveQuestionnaireTurn(browser, store, task, shouldContinue);
    let submitOperationId: string | undefined;
    if (page.availableAction === "submit") {
      const aiProvenance = task.aiProvenance;
      const sourceContentHash = task.sourceContentHash;
      if (!aiProvenance || !sourceContentHash || await readCandidateCrmCandidateContextRevision(browser, store, task.accountSpaceId, runtimeStore) !== aiProvenance.candidateContextRevision) throw new Error("candidate_crm_candidate_context_changed");
      task = await transition(store, task, "submitting");
      await recordCandidateCrmAutopilotEvent(store, runEvent(task, "mutation_scheduled", task.status));
      submitOperationId = `google_form_${Date.now()}_${randomUUID().slice(0, 8)}`;
      const source = await readSourceMessage(store, task.accountSpaceId, task.chatId, task.sourceMessageId);
      const receipt = await scheduleCandidateCrmActionReceipt(store, {
        workItemId: task.taskId,
        workKind: "questionnaire",
        accountSpaceId: task.accountSpaceId,
        provider: "google_forms",
        providerSpaceId: task.accountSpaceId,
        targetId: task.formId,
        sourceMessageId: task.sourceMessageId,
        sourceContentHash,
        sourceText: optionalText(source?.payload.text),
        sourceObservedAt: source?.observedAt ?? null,
        operationId: submitOperationId,
        commandId: GOOGLE_FORMS_COMMAND_IDS.advance,
        aiProvenance,
        action: { kind: "questionnaire", answers: answers.map((answer) => ({ ...answer, questionTitle: page.questions.find((question) => question.questionId === answer.questionId)?.title ?? null })) },
        executionIdentity: { kind: "google_account", signedInEmail: task.googleAccountEmail, disclosure: task.googleIdentityDisclosure },
        controlEpoch: task.controlEpoch,
        conversationRevision: task.conversationRevision,
        opportunityRevision: task.opportunityRevision,
        evidenceRefs: task.evidenceRefs,
      }).catch(() => { throw new Error("candidate_crm_action_receipt_write_failed"); });
      pendingReceiptId = receipt.receiptId;
    }
    await assertExecutionLease(browser, store, task, shouldContinue);
    let advance: GoogleFormsAdvanceObservation;
    try {
      advance = (await runGoogleFormsCommand<GoogleFormsAdvanceObservation>(browser, store, task, { commandId: GOOGLE_FORMS_COMMAND_IDS.advance, formId: task.formId, expectedSchemaHash, expectedAnswers: executionAnswers, expectedSignedInEmail: task.googleAccountEmail, expectedIdentityDisclosure: task.googleIdentityDisclosure, action: page.availableAction, autopilotEnabled: true }, formTabId, null, shouldContinue, submitOperationId)).observation;
    } catch (error) {
      if (pendingReceiptId) await settleCandidateCrmActionReceipt(store, task.accountSpaceId, pendingReceiptId, "uncertain").catch(() => null);
      throw error;
    }
    if (!advance.scheduled) {
      if (pendingReceiptId) await settleCandidateCrmActionReceipt(store, task.accountSpaceId, pendingReceiptId, "not_executed", { confirmationKind: "live_preflight", evidenceRefs: advance.evidenceRefs });
      if (advance.reason === "identity_changed") {
        const now = new Date().toISOString();
        const parked = { ...task, status: "failed" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null, lastErrorCode: "candidate_crm_google_form_identity_changed", manualHandoff: { kind: "field" as const, questions: [{ questionId: GOOGLE_IDENTITY_CONFIRMATION_ID, questionTitle: "Google-аккаунт формы" }] } };
        detachVisibleWorkSlot(browser, formTabId);
        await writeTask(store, parked);
        await recordCandidateCrmAutopilotEvent(store, runEvent(parked, "needs_help", parked.status));
        return;
      }
      if (advance.reason === "manual_input_changed") {
        const now = new Date().toISOString();
        const changedQuestionIds = advance.evidenceRefs.flatMap((reference) => reference.startsWith("google_form_manual_input_changed:") ? [reference.slice("google_form_manual_input_changed:".length)] : []);
        const parked = { ...task, status: "failed" as const, updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: null, lastErrorCode: "candidate_crm_google_form_manual_field_required", manualHandoff: questionnaireManualHandoff(page, changedQuestionIds.length ? changedQuestionIds : page.currentQuestionIds, "field") };
        detachVisibleWorkSlot(browser, formTabId);
        await writeTask(store, parked);
        await recordCandidateCrmAutopilotEvent(store, runEvent(parked, "needs_help", parked.status));
        return;
      }
      throw new Error("candidate_crm_google_form_advance_failed");
    }
    if (page.availableAction === "submit") {
      const now = new Date().toISOString();
      if (pendingReceiptId) await settleCandidateCrmActionReceipt(store, task.accountSpaceId, pendingReceiptId, "uncertain", { evidenceRefs: advance.evidenceRefs });
      task = await writeAndReturn(store, { ...task, status: "submission_uncertain", updatedAt: now, phaseStartedAt: null, lastProgressAt: now, nextAttemptAt: uncertainRecheckAt(), lastErrorCode: "candidate_crm_google_form_submission_unconfirmed" });
      await recordCandidateCrmAutopilotEvent(store, runEvent(task, "mutation_uncertain", task.status));
    }
    await delay(1_200);
    await assertExecutionLease(browser, store, task, shouldContinue);
  }
  throw new Error("candidate_crm_google_form_page_limit");
}

async function parkUnrecognizedQuestionnairePage(
  browser: BrowserHost,
  store: CandidateCrmStore,
  task: QuestionnaireTaskRecord,
  page: GoogleFormsPageObservation,
  formTabId: number,
): Promise<void> {
  const now = new Date().toISOString();
  const parked = {
    ...task,
    formId: page.formId,
    formUrl: canonicalFormUrl(page, task.formUrl),
    formTitle: page.title,
    questionCount: 0,
    status: "failed" as const,
    updatedAt: now,
    phaseStartedAt: null,
    lastProgressAt: now,
    nextAttemptAt: null,
    lastErrorCode: "candidate_crm_google_form_dom_unrecognized",
    manualHandoff: {
      kind: "field" as const,
      questions: [{ questionId: "unrecognized_form", questionTitle: page.title || "Нераспознанная анкета" }],
    },
  };
  detachVisibleWorkSlot(browser, formTabId);
  await writeTask(store, parked);
  await recordCandidateCrmAutopilotEvent(store, runEvent(parked, "needs_help", parked.status));
}

async function runGoogleFormsCommand<T>(
  browser: BrowserHost,
  store: CandidateCrmStore,
  task: QuestionnaireTaskRecord,
  input: GoogleFormsCommandInput,
  tabId: number,
  targetUrl: string | null,
  shouldContinue: () => boolean | Promise<boolean>,
  operationIdOverride?: string,
): Promise<{ observation: T; tabId: number }> {
  const operationId = operationIdOverride ?? `google_form_${Date.now()}_${randomUUID().slice(0, 8)}`;
  const command = { ...input, operationId, sessionId: CANDIDATE_CRM_AUTOPILOT_SESSION_ID, correlationId: task.taskId, controlEpoch: task.controlEpoch } as GoogleFormsCommand;
  const envelope: BridgeJobEnvelope<GoogleFormsCommand> = {
    bridgeJobId: `google_forms_electron_${operationId}`,
    sessionId: command.sessionId,
    correlationId: command.correlationId,
    commandId: command.commandId,
    tabId,
    executionWorld: "isolated",
    frameMetadata: { tabId, executionWorld: "isolated" },
    timeoutMs: 90_000,
    controlEpoch: task.controlEpoch,
    cancellation: { cancellationKey: task.taskId },
    attempt: 1,
    diagnostics: { target: "google_forms", purpose: "candidate_crm_autopilot" },
    payload: command,
    createdAt: new Date().toISOString(),
  };
  await assertExecutionLease(browser, store, task, shouldContinue);
  let result: BridgeJobResultRecord | null = null;
  let recorded = false;
  try {
    result = await browser.runVisibleBridge("hh", targetUrl, envelope, task.accountSpaceId, "google_forms", "candidate-crm-form");
    const adapter = result.adapterCommandResult as { kind?: unknown; observation?: unknown } | undefined;
    if (result.status !== "succeeded" || adapter?.kind !== "success") throw new Error("candidate_crm_google_form_page_agent_failed");
    const observation = validateGoogleFormsObservation(command, adapter.observation, targetUrl !== null);
    await recordBridgeOperation(store, task, "google_forms", task.accountSpaceId, command, envelope.createdAt, result, null);
    recorded = true;
    await assertExecutionLease(browser, store, task, shouldContinue);
    return { observation: observation as T, tabId: result.frameMetadata?.tabId ?? envelope.tabId };
  } catch (error) {
    if (!recorded) await recordBridgeOperation(store, task, "google_forms", task.accountSpaceId, command, envelope.createdAt, result, error);
    throw error;
  }
}

async function settleOnlyUnresolvedQuestionnaireReceipt(
  store: CandidateCrmStore,
  accountSpaceId: string,
  workItemId: string,
  status: "confirmed" | "uncertain" | "not_executed",
  confirmationKind: "confirmation_page" | "live_preflight" | null,
  evidenceRefs: readonly string[],
): Promise<void> {
  try {
    const unresolved = (await readCandidateCrmActionReceipts(store, new Set([accountSpaceId]))).filter((receipt) => receipt.workItemId === workItemId && (receipt.status === "scheduled" || receipt.status === "uncertain"));
    if (unresolved.length !== 1) return;
    await settleCandidateCrmActionReceipt(store, unresolved[0]!.accountSpaceId, unresolved[0]!.receiptId, status, { confirmationKind, evidenceRefs });
  } catch {
    // Keep the unresolved encrypted receipt instead of weakening the authoritative questionnaire state.
  }
}

function formUrlsFromMessage(payload: Record<string, unknown>): string[] {
  const textParts = [optionalText(payload.text) ?? ""];
  const resources = Array.isArray(payload.structuredResources) ? payload.structuredResources : [];
  for (const resource of resources) collectPrimitiveStrings(resource, textParts, 0);
  const urls = new Set<string>();
  for (const text of textParts) for (const url of googleFormUrlsFromText(text)) urls.add(url);
  return [...urls];
}

function canonicalFormUrl(page: GoogleFormsPageObservation, fallback: string): string {
  return isGoogleFormsBrowserUrl(page.url) && googleFormIdFromUrl(page.url) === page.formId ? page.url : fallback;
}

function collectPrimitiveStrings(value: unknown, result: string[], depth: number): void {
  if (depth > 4 || result.length > 500) return;
  if (typeof value === "string") { result.push(value); return; }
  if (Array.isArray(value)) { for (const item of value) collectPrimitiveStrings(item, result, depth + 1); return; }
  if (!value || typeof value !== "object") return;
  for (const item of Object.values(value as Record<string, unknown>)) collectPrimitiveStrings(item, result, depth + 1);
}

function isProcessable(task: QuestionnaireTaskRecord): boolean {
  if (task.status === "submitted" || task.status === "submitting" || task.status === "awaiting_user" || task.status === "disabled" || task.status === "dismissed_stale" || task.status === "dismissed_by_user" || task.status === "failed" || task.attemptCount >= MAX_ATTEMPTS) return false;
  return !task.nextAttemptAt || Date.parse(task.nextAttemptAt) <= Date.now();
}

function validateGoogleFormsObservation(command: GoogleFormsCommand, value: unknown, allowInitialShortLinkRedirect = false): GoogleFormsPageObservation | GoogleFormsFillObservation | GoogleFormsAdvanceObservation {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("candidate_crm_google_form_observation_unbound");
  const observation = value as Record<string, unknown>;
  const exactForm = observation.formId === command.formId;
  const initialShortLinkRedirect = allowInitialShortLinkRedirect
    && command.commandId === GOOGLE_FORMS_COMMAND_IDS.inspect
    && command.formId.startsWith("short:")
    && typeof observation.url === "string"
    && googleFormIdFromUrl(observation.url) === observation.formId
    && !String(observation.formId).startsWith("short:");
  if ((!exactForm && !initialShortLinkRedirect) || !/^[a-f0-9]{64}$/u.test(String(observation.schemaHash ?? ""))) throw new Error("candidate_crm_google_form_observation_unbound");
  if (command.commandId === GOOGLE_FORMS_COMMAND_IDS.inspect && observation.observationName === "google_form_page_observed") return value as GoogleFormsPageObservation;
  if (command.commandId === GOOGLE_FORMS_COMMAND_IDS.fillCurrentPage && observation.observationName === "google_form_page_filled" && observation.schemaHash === command.expectedSchemaHash) return value as GoogleFormsFillObservation;
  if (command.commandId === GOOGLE_FORMS_COMMAND_IDS.advance && observation.observationName === "google_form_advance_scheduled" && observation.schemaHash === command.expectedSchemaHash && observation.action === command.action) return value as GoogleFormsAdvanceObservation;
  throw new Error("candidate_crm_google_form_observation_unbound");
}

async function transition(store: CandidateCrmStore, task: QuestionnaireTaskRecord, status: CandidateCrmQuestionnaireStatus): Promise<QuestionnaireTaskRecord> {
  const now = new Date().toISOString();
  return writeAndReturn(store, { ...task, status, updatedAt: now, phaseStartedAt: now, lastProgressAt: now });
}

async function writeAndReturn(store: CandidateCrmStore, task: QuestionnaireTaskRecord): Promise<QuestionnaireTaskRecord> {
  await writeTask(store, task);
  return task;
}

async function writeTask(store: CandidateCrmStore, task: QuestionnaireTaskRecord): Promise<void> {
  await store.upsertEntities([taskEntity({ ...task, lastProgressAt: task.updatedAt })]);
}

function taskEntity(task: QuestionnaireTaskRecord): CandidateCrmEntityInput {
  return { entityKey: `${task.accountSpaceId}:questionnaire:${task.taskId}`, entityType: "questionnaire", accountSpaceId: task.accountSpaceId, observedAt: task.updatedAt, payload: { ...task } };
}

async function findTask(store: CandidateCrmStore, taskId: string, accountSpaceId?: string): Promise<QuestionnaireTaskRecord> {
  if (!/^questionnaire_[a-f0-9]{24}$/u.test(taskId)) throw new Error("candidate_crm_questionnaire_id_invalid");
  const direct = (store as unknown as { readEntity?: (entityKey: string) => Promise<EntityLike | null> }).readEntity;
  const entity = accountSpaceId && typeof direct === "function"
    ? await direct.call(store, `${accountSpaceId}:questionnaire:${taskId}`) ?? undefined
    : (await store.readEntities("questionnaire", accountSpaceId ? new Set([accountSpaceId]) : undefined))
      .find((candidate) => candidate.payload.taskId === taskId);
  if (!entity) throw new Error("candidate_crm_questionnaire_not_found");
  const task = parseTask(entity);
  if (task.taskId !== taskId || (accountSpaceId && task.accountSpaceId !== accountSpaceId)) throw new Error("candidate_crm_questionnaire_not_found");
  return task;
}

function parseTask(entity: EntityLike): QuestionnaireTaskRecord {
  const payload = entity.payload;
  const status = payload.status;
  if (!QUESTIONNAIRE_STATUSES.has(status as CandidateCrmQuestionnaireStatus)) throw new Error("candidate_crm_questionnaire_invalid");
  const clarifications: CandidateCrmQuestionnaireClarification[] = Array.isArray(payload.clarifications) ? payload.clarifications.map((item) => {
    const value = object(item);
    const answerType = value.answerType === "single_choice" || value.answerType === "multi_choice" ? value.answerType : "text";
    const options = Array.isArray(value.options) ? value.options.map((option) => requiredDisplayText(option, 10_000)) : [];
    return { questionId: requiredText(value.questionId, 512), questionTitle: requiredDisplayText(value.questionTitle, 100_000), prompt: requiredDisplayText(value.prompt, 1_000), answerType, options };
  }) : [];
  const userClarifications = object(payload.userClarifications, true);
  return {
    schemaVersion: 1,
    taskId: requiredText(payload.taskId, 128),
    accountSpaceId: requiredText(payload.accountSpaceId, 128),
    chatId: requiredText(payload.chatId, 128),
    opportunityId: optionalText(payload.opportunityId),
    sourceMessageId: requiredText(payload.sourceMessageId, 128),
    sourceContentHash: optionalSourceContentHash(payload.sourceContentHash),
    formId: requiredText(payload.formId, 512),
    formUrl: requiredText(payload.formUrl, 4_096),
    sourceFormUrl: payload.sourceFormUrl === undefined
      ? requiredText(payload.formUrl, 4_096)
      : requiredText(payload.sourceFormUrl, 4_096),
    formTabId: payload.formTabId === null || payload.formTabId === undefined ? null : nonnegativeInteger(payload.formTabId),
    clarificationSchemaHash: optionalSha256(payload.clarificationSchemaHash),
    googleAccountEmail: optionalEmail(payload.googleAccountEmail),
    googleIdentityDisclosure: parseGoogleIdentityDisclosure(payload.googleIdentityDisclosure),
    formTitle: optionalText(payload.formTitle),
    status: status as CandidateCrmQuestionnaireStatus,
    detectedAt: requiredTimestamp(payload.detectedAt),
    updatedAt: requiredTimestamp(payload.updatedAt),
    phaseStartedAt: optionalTimestamp(payload.phaseStartedAt),
    lastProgressAt: payload.lastProgressAt === undefined ? requiredTimestamp(payload.updatedAt) : requiredTimestamp(payload.lastProgressAt),
    questionCount: nonnegativeInteger(payload.questionCount),
    answeredCount: nonnegativeInteger(payload.answeredCount),
    clarifications,
    manualHandoff: parseManualHandoff(payload.manualHandoff),
    lastErrorCode: optionalText(payload.lastErrorCode),
    submittedAt: optionalTimestamp(payload.submittedAt),
    answers: Array.isArray(payload.answers) ? payload.answers as StoredGoogleFormsAnswer[] : [],
    userClarifications: Object.fromEntries(Object.entries(userClarifications).map(([key, value]) => [requiredText(key, 512), requiredDisplayText(value, 20_000)])),
    attemptCount: nonnegativeInteger(payload.attemptCount),
    nextAttemptAt: optionalTimestamp(payload.nextAttemptAt),
    controlEpoch: nonnegativeIntegerOr(payload.controlEpoch, 0),
    conversationRevision: nonnegativeIntegerOr(payload.conversationRevision, 0),
    opportunityRevision: nonnegativeIntegerOr(payload.opportunityRevision, 0),
    aiProvenance: parseAiProvenance(payload.aiProvenance),
    evidenceRefs: textArray(payload.evidenceRefs),
  };
}

function projectTask(task: QuestionnaireTaskRecord): CandidateCrmQuestionnaireTask {
  return {
    taskId: task.taskId,
    accountSpaceId: task.accountSpaceId,
    chatId: task.chatId,
    opportunityId: task.opportunityId,
    sourceMessageId: task.sourceMessageId,
    sourceContentHash: task.sourceContentHash,
    formId: task.formId,
    formUrl: task.formUrl,
    formTabId: task.formTabId,
    googleAccountEmail: task.googleAccountEmail,
    googleIdentityDisclosure: task.googleIdentityDisclosure,
    formTitle: task.formTitle,
    status: task.status,
    detectedAt: task.detectedAt,
    updatedAt: task.updatedAt,
    phaseStartedAt: task.phaseStartedAt,
    lastProgressAt: task.lastProgressAt,
    questionCount: task.questionCount,
    answeredCount: task.answeredCount,
    draftAnswers: task.answers.map((answer) => ({ ...answer, questionTitle: answer.questionTitle ?? null })),
    clarifications: task.clarifications,
    manualHandoff: task.manualHandoff,
    lastErrorCode: task.lastErrorCode,
    submittedAt: task.submittedAt,
    attemptCount: task.attemptCount,
    nextAttemptAt: task.nextAttemptAt,
    controlEpoch: task.controlEpoch,
    conversationRevision: task.conversationRevision,
    opportunityRevision: task.opportunityRevision,
    aiProvenance: task.aiProvenance,
    evidenceRefs: task.evidenceRefs,
  };
}

function questionnaireManualHandoff(
  page: GoogleFormsPageObservation,
  questionIds: readonly string[],
  forcedKind?: CandidateCrmQuestionnaireManualHandoff["kind"],
): CandidateCrmQuestionnaireManualHandoff | null {
  const selected = page.questions.filter((question) => questionIds.includes(question.questionId));
  const fileQuestions = selected.filter((question) => question.type === "file_upload");
  const kind = forcedKind ?? (fileQuestions.length ? "file_upload" : "field");
  const questions = (kind === "file_upload" ? fileQuestions : selected).map((question) => ({ questionId: question.questionId, questionTitle: question.title || "Поле анкеты" }));
  return questions.length ? { kind, questions } : null;
}

function questionnaireAnswerValues(answer: GoogleFormsAnswer): string[] {
  if (answer.answerType === "text") return [answer.text];
  if (answer.answerType === "single_choice") return [answer.option];
  return answer.options;
}

function parseManualHandoff(value: unknown): CandidateCrmQuestionnaireManualHandoff | null {
  if (value === null || value === undefined) return null;
  const input = object(value);
  if (input.kind !== "file_upload" && input.kind !== "field") throw new Error("candidate_crm_questionnaire_invalid");
  if (!Array.isArray(input.questions)) throw new Error("candidate_crm_questionnaire_invalid");
  const questions = input.questions.map((item) => {
    const question = object(item);
    return { questionId: requiredText(question.questionId, 512), questionTitle: requiredDisplayText(question.questionTitle, 100_000) };
  });
  return questions.length ? { kind: input.kind, questions } : null;
}

async function assertTaskLease(browser: BrowserHost, store: CandidateCrmStore, task: QuestionnaireTaskRecord): Promise<void> {
  await assertCandidateCrmAutopilotControl({ store, controlEpoch: task.controlEpoch, accountSpaceId: task.accountSpaceId, chatId: task.chatId, conversationRevision: task.conversationRevision, opportunityId: task.opportunityId, opportunityRevision: task.opportunityRevision });
  const current = await findTask(store, task.taskId, task.accountSpaceId).catch(() => null);
  if (!current || current.sourceMessageId !== task.sourceMessageId || current.sourceContentHash !== task.sourceContentHash || current.formId !== task.formId || current.controlEpoch !== task.controlEpoch || current.conversationRevision !== task.conversationRevision || current.opportunityRevision !== task.opportunityRevision) throw new Error("candidate_crm_questionnaire_lease_lost");
  if (!task.sourceContentHash) throw new Error("candidate_crm_questionnaire_lease_lost");
  const source = await readSourceMessage(store, task.accountSpaceId, task.chatId, task.sourceMessageId);
  if (!source || sourceMessageContentHash(source.payload) !== task.sourceContentHash) throw new Error("candidate_crm_questionnaire_source_changed");
  const active = activeQuestionnaireSources((await readConversationWorkset(store, task.accountSpaceId, task.chatId)).filter((entity) => entity.entityType === "message"));
  const sourceKey = questionnaireSourceIdentityKey(task.accountSpaceId, task.chatId, task.sourceMessageId, task.sourceFormUrl);
  if (![...active.values()].some((source) => questionnaireSourceKey(source) === sourceKey)) throw new Error("candidate_crm_questionnaire_source_superseded");
  await assertLiveHhSubject(browser, store, task.accountSpaceId);
}

async function assertLiveQuestionnaireTurn(browser: BrowserHost, store: CandidateCrmStore, task: QuestionnaireTaskRecord, shouldContinue: () => boolean | Promise<boolean>): Promise<void> {
  await assertExecutionLease(browser, store, task, shouldContinue);
  const conversation = (await readConversationWorkset(store, task.accountSpaceId, task.chatId))
    .find((entity) => entity.entityType === "conversation");
  const applicantId = optionalText(conversation?.payload.currentParticipantId);
  if (!applicantId) throw new Error("candidate_crm_questionnaire_live_preflight_unavailable");
  const operationId = `candidate_crm_form_preflight_${Date.now()}_${randomUUID().slice(0, 8)}`;
  const command: HhCollectCandidateCrmCommand = {
    commandId: HH_COMMAND_IDS.collectCandidateCrm,
    operationId,
    sessionId: CANDIDATE_CRM_AUTOPILOT_SESSION_ID,
    correlationId: task.taskId,
    controlEpoch: task.controlEpoch,
    surface: "chat",
    cutoffAt: new Date(0).toISOString(),
    chatId: task.chatId,
    applicantId,
  };
  const envelope: BridgeJobEnvelope<HhCollectCandidateCrmCommand> = {
    bridgeJobId: `hh_electron_${operationId}`,
    sessionId: command.sessionId,
    correlationId: command.correlationId,
    commandId: command.commandId,
    tabId: 0,
    executionWorld: "isolated",
    frameMetadata: { tabId: 0, executionWorld: "isolated" },
    timeoutMs: 120_000,
    controlEpoch: task.controlEpoch,
    cancellation: { cancellationKey: task.taskId },
    attempt: task.attemptCount + 1,
    diagnostics: { target: "hh", purpose: "candidate_crm_questionnaire_preflight" },
    payload: command,
    createdAt: new Date().toISOString(),
  };
  let result: BridgeJobResultRecord | null = null;
  let observation: Partial<HhCandidateCrmObservation> | undefined;
  let recorded = false;
  try {
    result = await browser.runVisibleBridge("hh", `https://hh.ru/chat/${encodeURIComponent(task.chatId)}`, envelope, task.accountSpaceId, "hh", "candidate-crm-hh");
    const adapter = result.adapterCommandResult as { kind?: unknown; observation?: unknown } | undefined;
    observation = adapter?.observation as Partial<HhCandidateCrmObservation> | undefined;
    if (result.status !== "succeeded" || adapter?.kind !== "success" || observation?.observationName !== "candidate_crm_observed" || observation.surface !== "chat" || observation.status !== "ready" || observation.chatId !== task.chatId || !Array.isArray(observation.messages)) throw new Error("candidate_crm_questionnaire_live_preflight_unavailable");
    await recordBridgeOperation(store, task, "hh", task.accountSpaceId, command, envelope.createdAt, result, null);
    recorded = true;
    await assertExecutionLease(browser, store, task, shouldContinue);
  } catch (error) {
    if (!recorded) await recordBridgeOperation(store, task, "hh", task.accountSpaceId, command, envelope.createdAt, result, error);
    throw error;
  }
  if (!observation || !Array.isArray(observation.messages)) throw new Error("candidate_crm_questionnaire_live_preflight_unavailable");
  const liveMessages: EntityLike[] = observation.messages.map((message) => ({
    entityKey: `${task.accountSpaceId}:message:${task.chatId}:${message.messageId}`,
    entityType: "message",
    accountSpaceId: task.accountSpaceId,
    observedAt: observation.observedAt ?? new Date().toISOString(),
    payload: { ...message },
  }));
  // The live preflight is also our freshest evidence. Persist it before making
  // any semantic decision so an edited/cancelled recruiter turn is visible in
  // CRM even when that decision deliberately aborts the submission.
  await store.upsertEntities(liveMessages.map((message) => ({ ...message, entityType: "message" as const })));
  const sourceExists = liveMessages.some((message) => optionalText(message.payload.messageId) === task.sourceMessageId);
  if (!sourceExists) throw new Error("candidate_crm_questionnaire_live_preflight_unavailable");
  const currentMessage = liveMessages.find((message) => optionalText(message.payload.messageId) === task.sourceMessageId);
  if (!currentMessage) throw new Error("candidate_crm_questionnaire_live_preflight_unavailable");
  if (!task.sourceContentHash || sourceMessageContentHash(currentMessage.payload) !== task.sourceContentHash) {
    throw new Error("candidate_crm_questionnaire_source_changed");
  }
  const sourceKey = questionnaireSourceIdentityKey(task.accountSpaceId, task.chatId, task.sourceMessageId, task.sourceFormUrl);
  const activeSources = [...activeQuestionnaireSources(liveMessages).values()];
  if (!activeSources.some((source) => questionnaireSourceKey(source) === sourceKey)) throw new Error("candidate_crm_questionnaire_source_superseded");
  for (const source of activeSources) {
    if (questionnaireSourceKey(source) === sourceKey) continue;
    let siblingFormId = googleFormIdFromUrl(source.formUrl);
    if (siblingFormId?.startsWith("short:")) {
      const sibling = (await runGoogleFormsCommand<GoogleFormsPageObservation>(browser, store, task, { commandId: GOOGLE_FORMS_COMMAND_IDS.inspect, formId: siblingFormId }, 0, source.formUrl, shouldContinue)).observation;
      if (sibling.status !== "ready" && sibling.status !== "submitted") throw new Error("candidate_crm_questionnaire_live_preflight_unavailable");
      siblingFormId = sibling.formId;
    }
    if (siblingFormId === task.formId && compareQuestionnaireMessageOrder(currentMessage, source.message) < 0) throw new Error("candidate_crm_questionnaire_source_superseded");
  }
  await assertExecutionLease(browser, store, task, shouldContinue);
}

async function assertExecutionLease(browser: BrowserHost, store: CandidateCrmStore, task: QuestionnaireTaskRecord, shouldContinue: () => boolean | Promise<boolean>): Promise<void> {
  if (!await shouldContinue()) throw new Error("page_agent_pause_session");
  await assertTaskLease(browser, store, task);
  if (!await shouldContinue()) throw new Error("page_agent_pause_session");
}

type ActiveQuestionnaireSource = { message: EntityLike; formUrl: string };

function activeQuestionnaireSources(messages: readonly EntityLike[]): Map<string, ActiveQuestionnaireSource> {
  const grouped = new Map<string, EntityLike[]>();
  for (const message of messages) {
    if (message.payload.actorKind === "system") continue;
    const chatId = optionalText(message.payload.chatId);
    const messageId = optionalText(message.payload.messageId);
    if (!chatId || !messageId) continue;
    const key = `${message.accountSpaceId}:${chatId}`;
    const group = grouped.get(key) ?? [];
    group.push(message);
    grouped.set(key, group);
  }
  const active = new Map<string, ActiveQuestionnaireSource>();
  for (const [chatKey, group] of grouped) {
    const ordered = group.sort(compareQuestionnaireMessageOrder);
    for (const [index, message] of ordered.entries()) {
      if (message.payload.actorKind !== "recruiter" && message.payload.actorKind !== "automation") continue;
      if (questionnaireSourceIntent(optionalText(message.payload.text)) === "cancelled") continue;
      for (const formUrl of formUrlsFromMessage(message.payload)) {
        const explicitlyClosed = ordered.slice(index + 1).some((later) => candidateClosesQuestionnaire(optionalText(later.payload.text)) || questionnaireSourceIntent(optionalText(later.payload.text)) === "cancelled");
        if (explicitlyClosed) continue;
        const formKey = googleFormIdFromUrl(formUrl) ?? formUrl;
        active.set(`${chatKey}:${formKey}`, { message, formUrl });
      }
    }
  }
  return active;
}

function candidateClosesQuestionnaire(text: string | null): boolean {
  if (!text) return false;
  const normalized = text.replace(/\s+/gu, " ").trim();
  return /(?:анкета.{0,50}(?:не актуаль|не нужн|заполнен|отправлен)|(?:заполнил|заполнила|отправил|отправила).{0,50}анкет|не (?:буду|нужно|надо).{0,50}заполня|не отправля|не продолжа|^уже не нужно[.!]?$|^(?:готово|сделано)[.!]?$)/iu.test(normalized);
}

function questionnaireSourceIntent(text: string | null): "explicit" | "ambiguous" | "cancelled" {
  if (!text) return "ambiguous";
  const normalized = text.replace(/\s+/gu, " ").trim();
  if (/(?:не (?:заполня|отправля|проход|переход)|(?:заполнять|отправлять|проходить) не (?:нужно|надо|следует)|ссылка.{0,60}(?:для примера|пример|справочн)|(?:анкета|форма|ссылка).{0,60}(?:не актуаль|отменен|отменён)|wait before (?:fill|submit)|do not (?:fill|submit|complete)|don['’]?t (?:fill|submit|complete)|for (?:example|reference) only)/iu.test(normalized)) return "cancelled";
  if (/(?:(?:заполн(?:ите|и|ить)|пройд(?:ите|и|ти)).{0,80}(?:анкет|форм|опрос)|(?:анкет|форм|опрос).{0,80}(?:заполн(?:ите|и|ить)|пройд(?:ите|и|ти))|(?:please\s+)?(?:fill out|complete|submit).{0,80}(?:form|questionnaire|survey)|(?:form|questionnaire|survey).{0,80}(?:fill out|complete|submit))/iu.test(normalized)) return "explicit";
  if (googleFormUrlsFromText(normalized).length && /(?:заполн(?:ите|и|ить)|пройд(?:ите|и|ти)|отправ(?:ьте|ить)|fill\s*out|complete|submit)/iu.test(normalized)) return "explicit";
  return "ambiguous";
}

function sourceConfirmationClarification(): CandidateCrmQuestionnaireClarification {
  return {
    questionId: FORM_SOURCE_CONFIRMATION_ID,
    questionTitle: "Отправка анкеты",
    prompt: "В сообщении есть ссылка на Google Forms, но нет явной просьбы её отправить. Заполнять и отправлять эту анкету?",
    answerType: "single_choice",
    options: [FORM_SOURCE_CONFIRMATION_OPTION],
  };
}

function questionnaireSourceKey(source: ActiveQuestionnaireSource): string {
  return questionnaireSourceIdentityKey(source.message.accountSpaceId, optionalText(source.message.payload.chatId) ?? "", optionalText(source.message.payload.messageId) ?? "", source.formUrl);
}

function questionnaireSourceIdentityKey(accountSpaceId: string, chatId: string, messageId: string, formUrl: string): string {
  return `${accountSpaceId}:${chatId}:${messageId}:${formUrl}`;
}

function compareQuestionnaireMessageOrder(left: EntityLike, right: EntityLike): number {
  const leftAt = Date.parse(optionalText(left.payload.createdAt) ?? left.observedAt);
  const rightAt = Date.parse(optionalText(right.payload.createdAt) ?? right.observedAt);
  return leftAt - rightAt
    || compareHhProviderIds(optionalText(left.payload.messageId), optionalText(right.payload.messageId))
    || left.entityKey.localeCompare(right.entityKey);
}

async function findNewerQuestionnaireTaskForForm(store: CandidateCrmStore, task: QuestionnaireTaskRecord, formId: string): Promise<QuestionnaireTaskRecord | null> {
  const candidates = (await store.readEntities("questionnaire", new Set([task.accountSpaceId])))
    .map(parseTask)
    .filter((candidate) => candidate.taskId !== task.taskId
      && candidate.accountSpaceId === task.accountSpaceId
      && candidate.chatId === task.chatId
      && candidate.formId === formId
      && newestQuestionnaireTaskFirst(candidate, task) < 0);
  return candidates.sort(newestQuestionnaireTaskFirst)[0] ?? null;
}

function newestQuestionnaireTaskFirst(left: QuestionnaireTaskRecord, right: QuestionnaireTaskRecord): number {
  return Date.parse(right.detectedAt) - Date.parse(left.detectedAt)
    || compareHhProviderIds(right.sourceMessageId, left.sourceMessageId)
    || right.taskId.localeCompare(left.taskId);
}

function oldestQuestionnaireTaskFirst(left: QuestionnaireTaskRecord, right: QuestionnaireTaskRecord): number {
  return Date.parse(left.detectedAt) - Date.parse(right.detectedAt)
    || compareHhProviderIds(left.sourceMessageId, right.sourceMessageId)
    || left.taskId.localeCompare(right.taskId);
}

function sourceMessageTimestamp(message: EntityLike): string {
  const createdAt = optionalText(message.payload.createdAt);
  return createdAt && Number.isFinite(Date.parse(createdAt)) ? new Date(Date.parse(createdAt)).toISOString() : message.observedAt;
}

async function readSourceMessage(store: CandidateCrmStore, accountSpaceId: string, chatId: string, messageId: string): Promise<EntityLike | undefined> {
  const direct = (store as unknown as { readEntity?: (entityKey: string) => Promise<EntityLike | null> }).readEntity;
  if (typeof direct === "function") return await direct.call(store, `${accountSpaceId}:message:${chatId}:${messageId}`) ?? undefined;
  // Structural in-memory stores in focused unit tests intentionally implement
  // only the old broad reader. Production always takes the indexed key lookup.
  return (await store.readEntities("message", new Set([accountSpaceId])) as EntityLike[])
    .find((message) => message.accountSpaceId === accountSpaceId && optionalText(message.payload.chatId) === chatId && optionalText(message.payload.messageId) === messageId);
}

async function readConversationWorkset(store: CandidateCrmStore, accountSpaceId: string, chatId: string): Promise<EntityLike[]> {
  const indexed = (store as unknown as { readConversationWorkset?: (spaceId: string, currentChatId: string) => Promise<EntityLike[]> }).readConversationWorkset;
  if (typeof indexed === "function") return indexed.call(store, accountSpaceId, chatId);
  const [messages, conversations] = await Promise.all([
    store.readEntities("message", new Set([accountSpaceId])),
    store.readEntities("conversation", new Set([accountSpaceId])),
  ]);
  return [...messages, ...conversations].filter((entity) => entity.accountSpaceId === accountSpaceId && entity.payload.chatId === chatId) as EntityLike[];
}

async function assertLiveHhSubject(browser: BrowserHost, store: CandidateCrmStore, accountSpaceId: string): Promise<void> {
  const inspect = (browser as BrowserHost & { hhSubjectKey?: BrowserHost["hhSubjectKey"] }).hhSubjectKey;
  const readBound = (store as CandidateCrmStore & { readBoundHhSubject?: CandidateCrmStore["readBoundHhSubject"] }).readBoundHhSubject;
  if (typeof inspect !== "function" || typeof readBound !== "function") return;
  const [live, bound] = await Promise.all([inspect.call(browser, accountSpaceId), readBound.call(store, accountSpaceId)]);
  if (!live || !bound || live !== bound) throw new Error("candidate_crm_hh_identity_changed");
}

function runEvent(task: QuestionnaireTaskRecord, event: Parameters<typeof recordCandidateCrmAutopilotEvent>[1]["event"], phase: string) {
  return { runId: task.taskId, workItemId: task.taskId, event, phase, attempt: task.attemptCount, errorCode: task.lastErrorCode, nextAttemptAt: task.nextAttemptAt, accountSpaceId: task.accountSpaceId, provider: null, providerSpaceId: null, webContentsId: null, operationId: null, commandId: null, operationStartedAt: null, operationFinishedAt: null, controlEpoch: task.controlEpoch, conversationRevision: task.conversationRevision, opportunityRevision: task.opportunityRevision, evidenceRefs: task.evidenceRefs };
}

function recordAiOperation(store: CandidateCrmStore, task: QuestionnaireTaskRecord, operation: CandidateCrmAiOperation): Promise<void> {
  return recordCandidateCrmAutopilotEvent(store, { ...runEvent(task, operation.event, task.status), ...operation });
}

function recordBridgeOperation(store: CandidateCrmStore, task: QuestionnaireTaskRecord, provider: "hh" | "google_forms", providerSpaceId: string, command: { operationId: string; commandId: string }, createdAt: string, result: BridgeJobResultRecord | null, error: unknown): Promise<void> {
  const errorCode = error ? candidateCrmAutopilotErrorCode(error) : null;
  return recordCandidateCrmAutopilotEvent(store, {
    ...runEvent(task, errorCode ? "operation_failed" : "operation_finished", task.status),
    errorCode,
    provider,
    providerSpaceId,
    webContentsId: result?.frameMetadata?.tabId ?? null,
    operationId: command.operationId,
    commandId: command.commandId,
    operationStartedAt: result?.startedAt ?? createdAt,
    operationFinishedAt: result?.finishedAt ?? new Date().toISOString(),
  });
}

function ownerKey(task: Pick<QuestionnaireTaskRecord, "taskId">): string { return `candidate-crm-questionnaire:${task.taskId}`; }
function googleIdentityConfirmationOption(email: string): string { return `Разрешаю отправку с ${email}`; }
function googleIdentityMatchesTask(page: GoogleFormsPageObservation, task: QuestionnaireTaskRecord): boolean {
  return optionalEmail(page.signedInEmail) === task.googleAccountEmail
    && parseGoogleIdentityDisclosure(page.identityDisclosure) === task.googleIdentityDisclosure;
}
function uncertainRecheckAt(): string { return new Date(Date.now() + UNCERTAIN_RECHECK_MS).toISOString(); }
function shortHash(value: string): string { return createHash("sha256").update(value).digest("hex").slice(0, 24); }
function sourceMessageContentHash(payload: Record<string, unknown>): string { return `sha256:${createHash("sha256").update(candidateCrmMessageCanonicalJson(payload)).digest("hex")}`; }
function optionalSourceContentHash(value: unknown): string | null { return typeof value === "string" && /^sha256:[a-f0-9]{64}$/u.test(value) ? value : null; }
function optionalSha256(value: unknown): string | null { return typeof value === "string" && /^[a-f0-9]{64}$/u.test(value) ? value : null; }
function isQuestionnaireSourceChanged(error: unknown): boolean { return error instanceof Error && error.message === "candidate_crm_questionnaire_source_changed"; }
function isQuestionnaireSourceSuperseded(error: unknown): boolean { return error instanceof Error && error.message === "candidate_crm_questionnaire_source_superseded"; }
function isLostIdentityOrLease(error: unknown): boolean { const code = error instanceof Error ? error.message : ""; return /^candidate_crm_(?:hh_identity_changed|questionnaire_lease_lost)$/u.test(code); }
function manualGoogleFormsHandoffCode(code: string | null): string | null { return code && /^candidate_crm_google_form_manual_(?:field|file_upload|sensitive_data|assessment|external_action)_required$/u.test(code) ? code : null; }
function isWorkTabUnavailable(error: unknown): boolean { return error instanceof Error && /^(?:page_agent_)?tab_not_found$/u.test(error.message); }
function detachVisibleWorkSlot(browser: BrowserHost, webContentsId: number | null): void {
  if (webContentsId === null) return;
  const detach = (browser as BrowserHost & { detachVisibleWorkSlot?: BrowserHost["detachVisibleWorkSlot"] }).detachVisibleWorkSlot;
  detach?.call(browser, webContentsId);
}
function object(value: unknown, optional = false): Record<string, unknown> { if (value === null || value === undefined) { if (optional) return {}; throw new Error("candidate_crm_questionnaire_invalid"); } if (typeof value !== "object" || Array.isArray(value)) throw new Error("candidate_crm_questionnaire_invalid"); return value as Record<string, unknown>; }
function requiredText(value: unknown, max: number): string { if (typeof value !== "string" || !value || value.length > max || /[\u0000-\u001f\u007f]/u.test(value)) throw new Error("candidate_crm_questionnaire_invalid"); return value; }
function requiredDisplayText(value: unknown, max: number): string { if (typeof value !== "string" || !value.trim() || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) throw new Error("candidate_crm_questionnaire_invalid"); return value; }
function optionalText(value: unknown): string | null { return typeof value === "string" && value.length <= 100_000 ? value : null; }
function optionalEmail(value: unknown): string | null { return typeof value === "string" && value.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(value) ? value.toLocaleLowerCase("en-US") : null; }
function parseGoogleIdentityDisclosure(value: unknown): GoogleFormsIdentityDisclosure | null { return value === "not_shared" || value === "shared" || value === "unknown" ? value : null; }
function clarificationAnswerValid(clarification: CandidateCrmQuestionnaireClarification, rawAnswer: string): boolean {
  if (clarification.answerType === "single_choice") return Boolean(clarification.options?.includes(rawAnswer.trim()));
  if (clarification.answerType !== "multi_choice") return true;
  try {
    const selected = JSON.parse(rawAnswer) as unknown;
    return Array.isArray(selected) && selected.length > 0 && new Set(selected).size === selected.length
      && selected.every((option) => typeof option === "string" && clarification.options?.includes(option));
  } catch {
    return false;
  }
}
function requiredTimestamp(value: unknown): string { const result = requiredText(value, 80); if (!Number.isFinite(Date.parse(result))) throw new Error("candidate_crm_questionnaire_invalid"); return new Date(Date.parse(result)).toISOString(); }
function optionalTimestamp(value: unknown): string | null { return value === null || value === undefined ? null : requiredTimestamp(value); }
function nonnegativeInteger(value: unknown): number { if (!Number.isSafeInteger(value) || Number(value) < 0) throw new Error("candidate_crm_questionnaire_invalid"); return Number(value); }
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
