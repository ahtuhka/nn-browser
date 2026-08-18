import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  encryptStringAsync: vi.fn(async (value: string) => Buffer.from(`cipher:${value}`, "utf8")),
  decryptStringAsync: vi.fn(async (value: Buffer) => ({ result: value.toString("utf8").replace(/^cipher:/u, ""), shouldReEncrypt: false })),
}));

vi.mock("electron", () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: vi.fn(async () => true),
    encryptStringAsync: storage.encryptStringAsync,
    decryptStringAsync: storage.decryptStringAsync,
  },
}));

import { CandidateCrmStore } from "./candidateCrmStore";
import { readCandidateCrmActionReceipts, scheduleCandidateCrmActionReceipt, settleCandidateCrmActionReceipt } from "./candidateCrmActionReceipt";

let directory: string;
let store: CandidateCrmStore;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "nn-candidate-crm-receipt-"));
  store = new CandidateCrmStore(directory);
});

afterEach(async () => {
  store.close();
  await rm(directory, { recursive: true, force: true });
});

describe("Candidate CRM action receipts", () => {
  it("persists a self-contained encrypted action receipt", async () => {
    const receipt = await scheduleCandidateCrmActionReceipt(store, receiptInput());

    expect(receipt.status).toBe("scheduled");
    expect(receipt.receiptId).toMatch(/^receipt_[a-f0-9]{32}$/u);
    expect(receipt.action).toEqual({ kind: "reply", text: "Подтверждённый ответ кандидата" });
    expect(receipt.sourceText).toBe("Расскажите об опыте");
    expect(await readCandidateCrmActionReceipts(store)).toEqual([receipt]);
  });

  it("settles only the latest scheduled receipt and keeps provider evidence", async () => {
    await scheduleCandidateCrmActionReceipt(store, receiptInput({ operationId: "operation-old", scheduledAt: "2026-07-14T08:00:00.000Z" }));
    const latest = await scheduleCandidateCrmActionReceipt(store, receiptInput({ operationId: "operation-new", scheduledAt: "2026-07-14T08:01:00.000Z" }));
    const readEntity = vi.spyOn(store, "readEntity");
    const readEntities = vi.spyOn(store, "readEntities");

    const settled = await settleCandidateCrmActionReceipt(store, "hh-1", latest.receiptId, "confirmed", {
      settledAt: "2026-07-14T08:02:00.000Z",
      confirmationKind: "provider_message_id",
      providerResultId: "hh-message-456",
      evidenceRefs: ["hh_chat_message:hh-message-456"],
    });

    expect(settled).toMatchObject({ receiptId: latest.receiptId, status: "confirmed", providerResultId: "hh-message-456" });
    expect(readEntity).toHaveBeenCalledWith(`hh-1:action_receipt:${latest.receiptId}`);
    expect(readEntities).not.toHaveBeenCalled();
    expect(settled?.evidenceRefs).toEqual(["candidate_fact:experience", "hh_chat_message:hh-message-456"]);
    expect((await readCandidateCrmActionReceipts(store)).find((item) => item.operationId === "operation-old")?.status).toBe("scheduled");
  });

  it("sorts newest first and scopes receipts by Account Space", async () => {
    await scheduleCandidateCrmActionReceipt(store, receiptInput({ operationId: "operation-a", scheduledAt: "2026-07-14T08:00:00.000Z" }));
    await scheduleCandidateCrmActionReceipt(store, receiptInput({ accountSpaceId: "hh-2", providerSpaceId: "hh-2", operationId: "operation-b", scheduledAt: "2026-07-14T08:03:00.000Z" }));

    expect((await readCandidateCrmActionReceipts(store)).map((item) => item.operationId)).toEqual(["operation-b", "operation-a"]);
    expect((await readCandidateCrmActionReceipts(store, new Set(["hh-1"]))).map((item) => item.operationId)).toEqual(["operation-a"]);
  });

  it("never confirms an HH message without the provider message id", async () => {
    const receipt = await scheduleCandidateCrmActionReceipt(store, receiptInput());

    await expect(settleCandidateCrmActionReceipt(store, "hh-1", receipt.receiptId, "confirmed", { confirmationKind: "provider_message_id", providerResultId: null })).rejects.toThrow("candidate_crm_action_receipt_provider_result_missing");
    expect((await readCandidateCrmActionReceipts(store))[0]?.status).toBe("scheduled");

    await store.upsertEntities([{ entityKey: `hh-1:action_receipt:${receipt.receiptId}`, entityType: "action_receipt", accountSpaceId: "hh-1", observedAt: "2026-07-14T08:02:00.000Z", payload: { ...receipt, status: "confirmed", settledAt: "2026-07-14T08:02:00.000Z", confirmationKind: "provider_message_id", providerResultId: null } }]);
    await expect(readCandidateCrmActionReceipts(store)).rejects.toThrow("candidate_crm_action_receipt_invalid");
  });
});

function receiptInput(overrides: Partial<Parameters<typeof scheduleCandidateCrmActionReceipt>[1]> = {}): Parameters<typeof scheduleCandidateCrmActionReceipt>[1] {
  return {
    workItemId: "chat_reply_123",
    workKind: "reply",
    accountSpaceId: "hh-1",
    provider: "hh",
    providerSpaceId: "hh-1",
    targetId: "chat-123",
    sourceMessageId: "message-123",
    sourceContentHash: `sha256:${"a".repeat(64)}`,
    sourceText: "Расскажите об опыте",
    sourceObservedAt: "2026-07-14T07:59:00.000Z",
    operationId: "operation-123",
    commandId: "hh.send_candidate_crm_reply",
    aiProvenance: {
      aiInputHash: `sha256:${"b".repeat(64)}`,
      promptHash: `sha256:${"c".repeat(64)}`,
      answerHash: `sha256:${"d".repeat(64)}`,
      deepSeekSpaceId: "deepseek-1",
      candidateContextRevision: `sha256:${"e".repeat(64)}`,
    },
    action: { kind: "reply", text: "Подтверждённый ответ кандидата" },
    executionIdentity: null,
    controlEpoch: 4,
    conversationRevision: 2,
    opportunityRevision: 3,
    scheduledAt: "2026-07-14T08:00:00.000Z",
    evidenceRefs: ["candidate_fact:experience"],
    ...overrides,
  };
}
