import { HH_COMMAND_IDS } from "../contracts/hhCommandIds";
import type { HhCollectCandidateCrmCommand, HhSendCandidateCrmReplyCommand } from "../contracts/hhCommands";
import { collectHhCandidateCrm, type HhCandidateCrmFetch } from "./collectHhCandidateCrm";
import type { HhChatObservation, HhConversationMessage } from "./HhCandidateCrmObservation";
import { candidateCrmExternalTurnContentHash, candidateCrmMessageContentHash } from "../../../domain/candidate-crm/candidateCrmMessageBinding";

const CHAT_SEND_API = "https://chatik.hh.ru/chatik/api/send";
const CONFIRM_ATTEMPTS = 5;

export type HhCandidateCrmReplyFetch = HhCandidateCrmFetch;

export type HhCandidateCrmReplyObservation = {
  observationName: "candidate_crm_reply_observed";
  status: "sent" | "already_satisfied" | "superseded" | "unconfirmed";
  chatId: string;
  replyToMessageId: string;
  latestExternalMessageId: string | null;
  latestExternalMessage: HhConversationMessage | null;
  latestExternalTurnMessages: HhConversationMessage[];
  sentMessageId: string | null;
  observedAt: string;
  evidenceRefs: string[];
};

export async function sendHhCandidateCrmReply(
  documentRef: Document,
  command: HhSendCandidateCrmReplyCommand,
  fetchOverride?: HhCandidateCrmReplyFetch,
  assertNotCancelled: () => void = () => undefined,
): Promise<HhCandidateCrmReplyObservation> {
  const fetcher = fetchOverride ?? browserFetch(documentRef);
  if (!fetcher || command.commandId !== HH_COMMAND_IDS.sendCandidateCrmReply || command.autopilotEnabled !== true) throw new Error("candidate_crm_reply_not_authorized");

  const before = await observeConversation(documentRef, command, fetcher);
  const preflight = classify(before.messages, command.replyToMessageId);
  if (preflight.status !== "ready") return observation(command, preflight.status, externalById(before.messages, preflight.latestExternalMessageId), preflight.candidateMessageId, latestExternalTurn(before.messages));
  const liveTarget = externalById(before.messages, command.replyToMessageId);
  const liveTurn = latestExternalTurn(before.messages);
  const liveTurnIds = liveTurn.map((message) => message.messageId);
  if (!liveTarget
    || await candidateCrmMessageContentHash(liveTarget as unknown as Record<string, unknown>) !== command.expectedSourceContentHash
    || liveTurnIds.length !== command.expectedExternalTurnMessageIds.length
    || liveTurnIds.some((messageId, index) => messageId !== command.expectedExternalTurnMessageIds[index])
    || await candidateCrmExternalTurnContentHash(liveTurn as unknown as Record<string, unknown>[]) !== command.expectedExternalTurnContentHash) {
    return observation(command, "superseded", liveTarget ?? latestExternal(before.messages) ?? null, null, liveTurn);
  }
  assertNoManualComposerDraft(documentRef);

  assertNotCancelled();
  const response = await fetcher(CHAT_SEND_API, {
    credentials: "include",
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chatId: command.chatId, idempotencyKey: command.idempotencyKey, text: command.text }),
  });
  if (!response.ok) throw new Error(`candidate_crm_reply_http_${response.status}`);
  await response.json();

  for (let attempt = 0; attempt < CONFIRM_ATTEMPTS; attempt += 1) {
    if (attempt) await delay(250 * attempt);
    const after = await observeConversation(documentRef, command, fetcher);
    const sent = after.messages.find((message) => message.actorKind === "candidate"
      && message.text.trim() === command.text.trim()
      && Date.parse(message.createdAt) >= Date.parse(command.replyToCreatedAt));
    if (sent) return observation(command, "sent", latestExternal(after.messages) ?? null, sent.messageId, latestExternalTurn(after.messages));
  }
  return observation(command, "unconfirmed", externalById(before.messages, preflight.latestExternalMessageId), null, latestExternalTurn(before.messages));
}

function assertNoManualComposerDraft(documentRef: Document): void {
  const composers = [...documentRef.querySelectorAll<HTMLTextAreaElement | HTMLElement>('textarea, [contenteditable="true"][role="textbox"]')]
    .filter((node) => !node.hidden && !node.closest('[hidden], [aria-hidden="true"], [inert]'));
  const hasHumanDraft = composers.some((node) => {
    const value = node.tagName === "TEXTAREA" ? (node as HTMLTextAreaElement).value : node.textContent ?? "";
    return documentRef.activeElement === node || value.trim().length > 0;
  });
  if (hasHumanDraft) throw new Error("candidate_crm_reply_manual_draft_present");
  if (composers.length !== 1) throw new Error("candidate_crm_reply_composer_unavailable");
}

async function observeConversation(documentRef: Document, command: HhSendCandidateCrmReplyCommand, fetcher: HhCandidateCrmReplyFetch): Promise<HhChatObservation> {
  const collectCommand: HhCollectCandidateCrmCommand = {
    commandId: HH_COMMAND_IDS.collectCandidateCrm,
    operationId: `${command.operationId}_verify`,
    sessionId: command.sessionId,
    correlationId: command.correlationId,
    controlEpoch: command.controlEpoch,
    surface: "chat",
    cutoffAt: new Date(Math.max(0, Date.parse(command.expectedExternalTurnStartedAt) - 1_000)).toISOString(),
    chatId: command.chatId,
    applicantId: command.applicantId,
  };
  const result = await collectHhCandidateCrm(documentRef, collectCommand, fetcher);
  if (result.surface !== "chat" || result.status !== "ready" || result.diagnostics.includes("chat_api_unavailable_dom_fallback")) throw new Error("candidate_crm_reply_chat_unavailable");
  return result;
}

function classify(messages: HhConversationMessage[], replyToMessageId: string): {
  status: "ready" | "already_satisfied" | "superseded";
  latestExternalMessageId: string | null;
  candidateMessageId: string | null;
} {
  const relevant = messages.filter((message) => message.actorKind !== "system");
  const targetIndex = relevant.findIndex((message) => message.messageId === replyToMessageId);
  const latest = latestExternal(relevant);
  if (targetIndex < 0) return { status: "superseded", latestExternalMessageId: latest?.messageId ?? null, candidateMessageId: null };
  const after = relevant.slice(targetIndex + 1);
  const latestMeaningful = after.at(-1);
  if (latestMeaningful?.actorKind === "candidate") return { status: "already_satisfied", latestExternalMessageId: latest?.messageId ?? null, candidateMessageId: latestMeaningful.messageId };
  if (latestMeaningful && isExternal(latestMeaningful)) return { status: "superseded", latestExternalMessageId: latestMeaningful.messageId, candidateMessageId: null };
  return { status: "ready", latestExternalMessageId: latest?.messageId ?? null, candidateMessageId: null };
}

function latestExternal(messages: HhConversationMessage[]): HhConversationMessage | undefined {
  return [...messages].reverse().find(isExternal);
}

function isExternal(message: HhConversationMessage): boolean {
  return message.actorKind === "recruiter" || message.actorKind === "automation";
}

function observation(
  command: HhSendCandidateCrmReplyCommand,
  status: HhCandidateCrmReplyObservation["status"],
  latestExternalMessage: HhConversationMessage | null,
  sentMessageId: string | null,
  latestExternalTurnMessages: HhConversationMessage[],
): HhCandidateCrmReplyObservation {
  return {
    observationName: "candidate_crm_reply_observed",
    status,
    chatId: command.chatId,
    replyToMessageId: command.replyToMessageId,
    latestExternalMessageId: latestExternalMessage?.messageId ?? null,
    latestExternalMessage,
    latestExternalTurnMessages,
    sentMessageId,
    observedAt: new Date().toISOString(),
    evidenceRefs: [
      `hh_chat_reply_target:${command.chatId}:${command.replyToMessageId}`,
      ...(sentMessageId ? [`hh_chat_reply_outgoing:${command.chatId}:${sentMessageId}`] : []),
    ],
  };
}

function latestExternalTurn(messages: HhConversationMessage[]): HhConversationMessage[] {
  const relevant = messages.filter((message) => message.actorKind !== "system");
  let lastCandidateIndex = -1;
  for (let index = relevant.length - 1; index >= 0; index -= 1) {
    if (relevant[index]?.actorKind === "candidate") {
      lastCandidateIndex = index;
      break;
    }
  }
  return relevant.slice(lastCandidateIndex + 1).filter(isExternal);
}

function externalById(messages: HhConversationMessage[], messageId: string | null): HhConversationMessage | null {
  return messageId ? messages.find((message) => message.messageId === messageId && isExternal(message)) ?? null : null;
}

function browserFetch(documentRef: Document): HhCandidateCrmReplyFetch | undefined {
  const fetcher = documentRef.defaultView?.fetch;
  return fetcher ? fetcher.bind(documentRef.defaultView) as HhCandidateCrmReplyFetch : undefined;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
