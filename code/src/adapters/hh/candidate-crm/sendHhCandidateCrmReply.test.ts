import { createHash } from "node:crypto";
import { parseHTML } from "linkedom";
import { describe, expect, it, vi } from "vitest";
import { HH_COMMAND_IDS } from "../contracts/hhCommandIds";
import type { HhSendCandidateCrmReplyCommand } from "../contracts/hhCommands";
import { candidateCrmExternalTurnCanonicalJson, candidateCrmMessageCanonicalJson } from "../../../domain/candidate-crm/candidateCrmMessageBinding";
import { sendHhCandidateCrmReply, type HhCandidateCrmReplyFetch } from "./sendHhCandidateCrmReply";

const NOW = "2026-07-13T12:00:00.000Z";
const LATER = "2026-07-13T12:01:00.000Z";
const LATEST = "2026-07-13T12:02:00.000Z";

describe("HH Candidate CRM reply submit", () => {
  it("posts once with a stable idempotency key and confirms the outgoing message", async () => {
    const { document } = chatDocument();
    let sent = false;
    const fetcher = vi.fn<HhCandidateCrmReplyFetch>(async (_url, init) => {
      if (init?.method === "POST") {
        sent = true;
        expect(JSON.parse(String(init.body))).toEqual({ chatId: "42", idempotencyKey: "reply-42-8", text: "Да, готов созвониться завтра." });
        return response({ id: 9 });
      }
      return response(chatPayload(sent ? [incoming(), outgoing()] : [incoming()]));
    });

    const result = await sendHhCandidateCrmReply(document, command(), fetcher);

    expect(result).toMatchObject({ observationName: "candidate_crm_reply_observed", status: "sent", chatId: "42", replyToMessageId: "8", sentMessageId: "9" });
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it("does not send when the candidate has already replied", async () => {
    const { document } = chatDocument();
    const fetcher = vi.fn<HhCandidateCrmReplyFetch>(async () => response(chatPayload([incoming(), outgoing()])));

    const result = await sendHhCandidateCrmReply(document, command(), fetcher);

    expect(result).toMatchObject({ status: "already_satisfied", sentMessageId: "9" });
    expect(fetcher.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("does not send a stale draft when a newer recruiter or bot message arrived", async () => {
    const { document } = chatDocument();
    const newer = { ...incoming(), id: 10, creationTime: LATER, text: "И ещё один вопрос" };
    const fetcher = vi.fn<HhCandidateCrmReplyFetch>(async () => response(chatPayload([incoming(), newer])));

    const result = await sendHhCandidateCrmReply(document, command(), fetcher);

    expect(result).toMatchObject({ status: "superseded", latestExternalMessageId: "10" });
    expect(fetcher.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("does not send when the recruiter edits the target message without changing its provider ID", async () => {
    const { document } = chatDocument();
    const edited = { ...incoming(), text: "Вопрос изменён после подготовки ответа" };
    const fetcher = vi.fn<HhCandidateCrmReplyFetch>(async () => response(chatPayload([edited])));

    await expect(sendHhCandidateCrmReply(document, command(), fetcher)).resolves.toMatchObject({
      status: "superseded",
      latestExternalMessageId: "8",
      latestExternalMessage: { text: "Вопрос изменён после подготовки ответа" },
    });

    expect(fetcher.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("does not send when an earlier message in the same recruiter turn changes", async () => {
    const { document } = chatDocument();
    const second = { ...incoming(), id: 10, creationTime: LATER, text: "Ок?" };
    const expectedFirst = expectedIncomingMessage();
    const expectedSecond = { ...expectedIncomingMessage(), messageId: "10", createdAt: LATER, text: "Ок?" };
    const turnCommand: HhSendCandidateCrmReplyCommand = {
      ...command(),
      replyToMessageId: "10",
      replyToCreatedAt: LATER,
      expectedSourceContentHash: messageContentHash(expectedSecond),
      expectedExternalTurnMessageIds: ["8", "10"],
      expectedExternalTurnContentHash: turnContentHash([expectedFirst, expectedSecond]),
      expectedExternalTurnStartedAt: NOW,
    };
    const editedFirst = { ...incoming(), text: "Подтвердите обязательство из договора" };
    const fetcher = vi.fn<HhCandidateCrmReplyFetch>(async () => response(chatPayload([editedFirst, second])));

    await expect(sendHhCandidateCrmReply(document, turnCommand, fetcher)).resolves.toMatchObject({ status: "superseded", latestExternalMessageId: "10" });
    expect(fetcher.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("orders numeric provider IDs correctly when messages share a timestamp", async () => {
    const { document } = chatDocument();
    const target = { ...incoming(), id: 9, creationTime: NOW };
    const newer = { ...incoming(), id: 10, creationTime: NOW, text: "Новый вопрос в ту же секунду" };
    const fetcher = vi.fn<HhCandidateCrmReplyFetch>(async () => response(chatPayload([newer, target])));

    const result = await sendHhCandidateCrmReply(document, { ...command(), replyToMessageId: "9" }, fetcher);

    expect(result).toMatchObject({ status: "superseded", latestExternalMessageId: "10" });
    expect(fetcher.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("treats the latest recruiter turn as superseding an older candidate reply", async () => {
    const { document } = chatDocument();
    const newest = { ...incoming(), id: 10, creationTime: LATEST, text: "Уточните ещё один момент" };
    const fetcher = vi.fn<HhCandidateCrmReplyFetch>(async () => response(chatPayload([incoming(), outgoing(), newest])));

    const result = await sendHhCandidateCrmReply(document, command(), fetcher);

    expect(result).toMatchObject({ status: "superseded", latestExternalMessageId: "10", sentMessageId: null });
    expect(fetcher.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("checks cancellation after preflight and immediately before POST", async () => {
    const { document } = chatDocument();
    const fetcher = vi.fn<HhCandidateCrmReplyFetch>(async () => response(chatPayload([incoming()])));

    await expect(sendHhCandidateCrmReply(document, command(), fetcher, () => {
      throw new Error("user_control_cancelled_bridge_job");
    })).rejects.toThrow("user_control_cancelled_bridge_job");

    expect(fetcher.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("does not POST over a human draft in the visible HH composer", async () => {
    const { document } = chatDocument();
    const composer = document.createElement("textarea");
    composer.value = "Я уже пишу ответ вручную";
    document.querySelector('[data-qa="chatik-layout"]')?.append(composer);
    const fetcher = vi.fn<HhCandidateCrmReplyFetch>(async () => response(chatPayload([incoming()])));

    await expect(sendHhCandidateCrmReply(document, command(), fetcher)).rejects.toThrow("candidate_crm_reply_manual_draft_present");

    expect(composer.value).toBe("Я уже пишу ответ вручную");
    expect(fetcher.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("does not POST over a human draft when HH changes the composer wrapper", async () => {
    const { document } = parseHTML("<html><body><main><textarea>Я уже отвечаю вручную</textarea></main></body></html>");
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/chat") });
    const fetcher = vi.fn<HhCandidateCrmReplyFetch>(async () => response(chatPayload([incoming()])));

    await expect(sendHhCandidateCrmReply(document, command(), fetcher)).rejects.toThrow("candidate_crm_reply_manual_draft_present");

    expect(fetcher.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("finds a moved composer even while HH leaves the old wrapper mounted", async () => {
    const { document } = chatDocument();
    const moved = document.createElement("textarea");
    moved.value = "Ручной ответ в новом контейнере";
    document.querySelector("main")?.append(moved);
    const fetcher = vi.fn<HhCandidateCrmReplyFetch>(async () => response(chatPayload([incoming()])));

    await expect(sendHhCandidateCrmReply(document, command(), fetcher)).rejects.toThrow("candidate_crm_reply_manual_draft_present");
    expect(fetcher.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });
});

function command(): HhSendCandidateCrmReplyCommand {
  return {
    commandId: HH_COMMAND_IDS.sendCandidateCrmReply,
    operationId: "reply_operation",
    sessionId: "candidate_crm_autopilot",
    correlationId: "chat_reply_task",
    chatId: "42",
    applicantId: "7",
    replyToMessageId: "8",
    replyToCreatedAt: NOW,
    expectedSourceContentHash: messageContentHash({
      actorKind: "recruiter",
      automationKind: null,
      messageType: "SIMPLE",
      resourceIds: {},
      structuredResources: [],
      text: "Когда удобно созвониться?",
      workflowState: null,
    }),
    expectedExternalTurnMessageIds: ["8"],
    expectedExternalTurnContentHash: turnContentHash([expectedIncomingMessage()]),
    expectedExternalTurnStartedAt: NOW,
    text: "Да, готов созвониться завтра.",
    idempotencyKey: "reply-42-8",
    autopilotEnabled: true,
  };
}

function messageContentHash(message: Record<string, unknown>): `sha256:${string}` {
  return `sha256:${createHash("sha256").update(candidateCrmMessageCanonicalJson(message)).digest("hex")}`;
}

function turnContentHash(messages: Record<string, unknown>[]): `sha256:${string}` {
  return `sha256:${createHash("sha256").update(candidateCrmExternalTurnCanonicalJson(messages)).digest("hex")}`;
}

function expectedIncomingMessage(): Record<string, unknown> {
  return { messageId: "8", createdAt: NOW, actorKind: "recruiter", automationKind: null, messageType: "SIMPLE", resourceIds: {}, structuredResources: [], text: "Когда удобно созвониться?", workflowState: null };
}

function chatDocument() {
  const parsed = parseHTML("<html><body><div data-qa='chatik-layout'><textarea data-qa='chatik-new-message-text'></textarea></div><main></main></body></html>");
  Object.defineProperty(parsed.document, "location", { value: new URL("https://hh.ru/chat") });
  return parsed;
}

function incoming() {
  return { id: 8, creationTime: NOW, text: "Когда удобно созвониться?", type: "SIMPLE", participantId: "10", participantDisplay: { name: "Рекрутер", isBot: false }, resources: {} };
}

function outgoing() {
  return { id: 9, creationTime: LATER, text: "Да, готов созвониться завтра.", type: "SIMPLE", participantId: "7", participantDisplay: { name: "Кандидат", isBot: false }, resources: {} };
}

function chatPayload(items: unknown[]) {
  return {
    chat: { id: 42, type: "NEGOTIATION", resources: {}, messages: { hasMore: false, items } },
    resources: { participants: {
      "7": { type: "APPLICANT_USER", isCurrentUser: true, display: { name: "Кандидат" } },
      "10": { type: "EMPLOYER_USER", isCurrentUser: false, display: { name: "Рекрутер" } },
    } },
  };
}

function response(value: unknown) {
  return { ok: true, status: 200, json: async () => value };
}
