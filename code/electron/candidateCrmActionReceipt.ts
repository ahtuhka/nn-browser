import { createHash } from "node:crypto";
import type { GoogleFormsAnswer, GoogleFormsIdentityDisclosure } from "../src/adapters/google-forms/googleFormsPage";
import type { CandidateCrmAiProvenance } from "../src/domain/candidate-crm/CandidateCrmSnapshot";
import type { CandidateCrmEntityInput, CandidateCrmStore } from "./candidateCrmStore";

export type CandidateCrmActionReceiptStatus = "scheduled" | "confirmed" | "uncertain" | "not_executed";
export type CandidateCrmActionReceiptConfirmationKind = "provider_message_id" | "confirmation_page" | "live_preflight";

type ReceiptQuestionnaireAnswer = GoogleFormsAnswer & { questionTitle: string | null };

export type CandidateCrmActionReceiptAction =
  | { kind: "reply"; text: string }
  | { kind: "questionnaire"; answers: ReceiptQuestionnaireAnswer[] };

export type CandidateCrmActionReceiptIdentity = {
  kind: "google_account";
  signedInEmail: string | null;
  disclosure: GoogleFormsIdentityDisclosure | null;
} | null;

export type CandidateCrmActionReceipt = {
  schemaVersion: 1;
  receiptId: string;
  workItemId: string;
  workKind: "reply" | "questionnaire";
  accountSpaceId: string;
  provider: "hh" | "google_forms";
  providerSpaceId: string;
  targetId: string;
  sourceMessageId: string;
  sourceContentHash: string;
  sourceText: string | null;
  sourceObservedAt: string | null;
  operationId: string;
  commandId: string;
  aiProvenance: CandidateCrmAiProvenance;
  action: CandidateCrmActionReceiptAction;
  executionIdentity: CandidateCrmActionReceiptIdentity;
  controlEpoch: number;
  conversationRevision: number;
  opportunityRevision: number;
  status: CandidateCrmActionReceiptStatus;
  scheduledAt: string;
  settledAt: string | null;
  confirmationKind: CandidateCrmActionReceiptConfirmationKind | null;
  providerResultId: string | null;
  evidenceRefs: string[];
};

export async function scheduleCandidateCrmActionReceipt(
  store: CandidateCrmStore,
  input: Omit<CandidateCrmActionReceipt, "schemaVersion" | "receiptId" | "status" | "scheduledAt" | "settledAt" | "confirmationKind" | "providerResultId" | "evidenceRefs"> & { scheduledAt?: string; evidenceRefs?: readonly string[] },
): Promise<CandidateCrmActionReceipt> {
  const scheduledAt = input.scheduledAt ?? new Date().toISOString();
  const receipt: CandidateCrmActionReceipt = {
    schemaVersion: 1,
    receiptId: actionReceiptId(input.workItemId, input.commandId, input.operationId),
    workItemId: boundedText(input.workItemId, 160),
    workKind: input.workKind,
    accountSpaceId: boundedText(input.accountSpaceId, 128),
    provider: input.provider,
    providerSpaceId: boundedText(input.providerSpaceId, 128),
    targetId: boundedText(input.targetId, 512),
    sourceMessageId: boundedText(input.sourceMessageId, 128),
    sourceContentHash: sha256(input.sourceContentHash),
    sourceText: optionalDisplayText(input.sourceText, 20_000),
    sourceObservedAt: optionalTimestamp(input.sourceObservedAt),
    operationId: boundedText(input.operationId, 160),
    commandId: boundedText(input.commandId, 160),
    aiProvenance: parseAiProvenance(input.aiProvenance),
    action: parseAction(input.action),
    executionIdentity: parseIdentity(input.executionIdentity),
    controlEpoch: nonnegative(input.controlEpoch),
    conversationRevision: nonnegative(input.conversationRevision),
    opportunityRevision: nonnegative(input.opportunityRevision),
    status: "scheduled",
    scheduledAt: timestamp(scheduledAt),
    settledAt: null,
    confirmationKind: null,
    providerResultId: null,
    evidenceRefs: boundedRefs(input.evidenceRefs ?? []),
  };
  await store.upsertEntities([receiptEntity(receipt)]);
  return receipt;
}

export async function settleCandidateCrmActionReceipt(
  store: CandidateCrmStore,
  accountSpaceId: string,
  receiptId: string,
  status: Exclude<CandidateCrmActionReceiptStatus, "scheduled">,
  input: { settledAt?: string; confirmationKind?: CandidateCrmActionReceiptConfirmationKind | null; providerResultId?: string | null; evidenceRefs?: readonly string[] } = {},
): Promise<CandidateCrmActionReceipt | null> {
  if (!/^receipt_[a-f0-9]{32}$/u.test(receiptId)) return null;
  const spaceId = boundedText(accountSpaceId, 128);
  const entityKey = `${spaceId}:action_receipt:${receiptId}`;
  const direct = (store as unknown as { readEntity?: CandidateCrmStore["readEntity"] }).readEntity;
  const entity = typeof direct === "function"
    ? await direct.call(store, entityKey)
    : (await store.readEntities("action_receipt", new Set([spaceId]))).find((candidate) => candidate.entityKey === entityKey) ?? null;
  if (!entity || entity.entityType !== "action_receipt" || entity.accountSpaceId !== spaceId) return null;
  const current = parseReceipt(entity.payload);
  if (current.receiptId !== receiptId || current.accountSpaceId !== spaceId || (current.status !== "scheduled" && current.status !== "uncertain")) return null;
  const confirmationKind = parseConfirmationKind(input.confirmationKind ?? null);
  if (status === "confirmed" && confirmationKind === null) throw new Error("candidate_crm_action_receipt_confirmation_missing");
  const providerResultId = input.providerResultId ? boundedText(input.providerResultId, 512) : null;
  if (status === "confirmed" && confirmationKind === "provider_message_id" && providerResultId === null) throw new Error("candidate_crm_action_receipt_provider_result_missing");
  const settled: CandidateCrmActionReceipt = {
    ...current,
    status,
    settledAt: timestamp(input.settledAt ?? new Date().toISOString()),
    confirmationKind,
    providerResultId,
    evidenceRefs: boundedRefs([...current.evidenceRefs, ...(input.evidenceRefs ?? [])]),
  };
  await store.upsertEntities([receiptEntity(settled)]);
  return settled;
}

export async function readCandidateCrmActionReceipts(store: CandidateCrmStore, accountSpaceIds?: ReadonlySet<string>): Promise<CandidateCrmActionReceipt[]> {
  const entities = await store.readEntities("action_receipt", accountSpaceIds);
  return entities.map((entity) => parseReceipt(entity.payload)).sort((left, right) => Date.parse(right.scheduledAt) - Date.parse(left.scheduledAt));
}

function receiptEntity(receipt: CandidateCrmActionReceipt): CandidateCrmEntityInput {
  return { entityKey: `${receipt.accountSpaceId}:action_receipt:${receipt.receiptId}`, entityType: "action_receipt", accountSpaceId: receipt.accountSpaceId, observedAt: receipt.settledAt ?? receipt.scheduledAt, payload: { ...receipt } };
}

function parseReceipt(value: Record<string, unknown>): CandidateCrmActionReceipt {
  if (value.schemaVersion !== 1 || (value.workKind !== "reply" && value.workKind !== "questionnaire") || (value.provider !== "hh" && value.provider !== "google_forms")) throw new Error("candidate_crm_action_receipt_invalid");
  const status = value.status;
  if (status !== "scheduled" && status !== "confirmed" && status !== "uncertain" && status !== "not_executed") throw new Error("candidate_crm_action_receipt_invalid");
  const confirmationKind = parseConfirmationKind(value.confirmationKind);
  if (status === "confirmed" && confirmationKind === null) throw new Error("candidate_crm_action_receipt_invalid");
  const providerResultId = value.providerResultId === null ? null : boundedText(value.providerResultId, 512);
  if (status === "confirmed" && confirmationKind === "provider_message_id" && providerResultId === null) throw new Error("candidate_crm_action_receipt_invalid");
  return {
    schemaVersion: 1,
    receiptId: boundedText(value.receiptId, 128),
    workItemId: boundedText(value.workItemId, 160),
    workKind: value.workKind,
    accountSpaceId: boundedText(value.accountSpaceId, 128),
    provider: value.provider,
    providerSpaceId: boundedText(value.providerSpaceId, 128),
    targetId: boundedText(value.targetId, 512),
    sourceMessageId: boundedText(value.sourceMessageId, 128),
    sourceContentHash: sha256(value.sourceContentHash),
    sourceText: optionalDisplayText(value.sourceText, 20_000),
    sourceObservedAt: optionalTimestamp(value.sourceObservedAt),
    operationId: boundedText(value.operationId, 160),
    commandId: boundedText(value.commandId, 160),
    aiProvenance: parseAiProvenance(value.aiProvenance),
    action: parseAction(value.action),
    executionIdentity: parseIdentity(value.executionIdentity),
    controlEpoch: nonnegative(value.controlEpoch),
    conversationRevision: nonnegative(value.conversationRevision),
    opportunityRevision: nonnegative(value.opportunityRevision),
    status,
    scheduledAt: timestamp(value.scheduledAt),
    settledAt: value.settledAt === null ? null : timestamp(value.settledAt),
    confirmationKind,
    providerResultId,
    evidenceRefs: boundedRefs(Array.isArray(value.evidenceRefs) ? value.evidenceRefs : []),
  };
}

function actionReceiptId(workItemId: string, commandId: string, operationId: string): string {
  return `receipt_${createHash("sha256").update(`${workItemId}\u0000${commandId}\u0000${operationId}`).digest("hex").slice(0, 32)}`;
}

function parseAction(value: unknown): CandidateCrmActionReceiptAction {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("candidate_crm_action_receipt_invalid");
  const record = value as Record<string, unknown>;
  if (record.kind === "reply") return { kind: "reply", text: boundedDisplayText(record.text, 20_000) };
  if (record.kind !== "questionnaire" || !Array.isArray(record.answers) || record.answers.length > 200) throw new Error("candidate_crm_action_receipt_invalid");
  const answers = record.answers.map((answer): ReceiptQuestionnaireAnswer => {
    if (!answer || typeof answer !== "object" || Array.isArray(answer)) throw new Error("candidate_crm_action_receipt_invalid");
    const item = answer as Record<string, unknown>;
    const questionId = boundedText(item.questionId, 512);
    const questionTitle = optionalDisplayText(item.questionTitle, 10_000);
    if (item.answerType === "text") return { questionId, questionTitle, answerType: "text", text: boundedDisplayText(item.text, 20_000) };
    if (item.answerType === "single_choice") return { questionId, questionTitle, answerType: "single_choice", option: boundedDisplayText(item.option, 10_000) };
    if (item.answerType === "multi_choice" && Array.isArray(item.options) && item.options.length <= 100) return { questionId, questionTitle, answerType: "multi_choice", options: item.options.map((option) => boundedDisplayText(option, 10_000)) };
    throw new Error("candidate_crm_action_receipt_invalid");
  });
  if (Buffer.byteLength(JSON.stringify(answers), "utf8") > 250_000) throw new Error("candidate_crm_action_receipt_invalid");
  return { kind: "questionnaire", answers };
}

function parseAiProvenance(value: unknown): CandidateCrmAiProvenance {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("candidate_crm_action_receipt_invalid");
  const record = value as Record<string, unknown>;
  return {
    aiInputHash: sha256(record.aiInputHash),
    promptHash: sha256(record.promptHash),
    answerHash: sha256(record.answerHash),
    deepSeekSpaceId: boundedText(record.deepSeekSpaceId, 128),
    candidateContextRevision: sha256(record.candidateContextRevision),
  };
}

function parseIdentity(value: unknown): CandidateCrmActionReceiptIdentity {
  if (value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("candidate_crm_action_receipt_invalid");
  const record = value as Record<string, unknown>;
  if (record.kind !== "google_account") throw new Error("candidate_crm_action_receipt_invalid");
  const signedInEmail = record.signedInEmail === null ? null : boundedText(record.signedInEmail, 320).toLocaleLowerCase("en-US");
  if (signedInEmail !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(signedInEmail)) throw new Error("candidate_crm_action_receipt_invalid");
  const disclosure = record.disclosure;
  if (disclosure !== null && disclosure !== "not_shared" && disclosure !== "shared" && disclosure !== "unknown") throw new Error("candidate_crm_action_receipt_invalid");
  return { kind: "google_account", signedInEmail, disclosure };
}

function parseConfirmationKind(value: unknown): CandidateCrmActionReceiptConfirmationKind | null {
  if (value === null) return null;
  if (value !== "provider_message_id" && value !== "confirmation_page" && value !== "live_preflight") throw new Error("candidate_crm_action_receipt_invalid");
  return value;
}

function boundedRefs(values: readonly unknown[]): string[] { return [...new Set(values.map((value) => boundedText(value, 512)))].slice(0, 100); }
function boundedText(value: unknown, max: number): string { if (typeof value !== "string" || !value || value.length > max || /[\u0000-\u001f\u007f]/u.test(value)) throw new Error("candidate_crm_action_receipt_invalid"); return value; }
function boundedDisplayText(value: unknown, max: number): string { if (typeof value !== "string" || !value.trim() || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) throw new Error("candidate_crm_action_receipt_invalid"); return value; }
function optionalDisplayText(value: unknown, max: number): string | null { return value === null || value === undefined ? null : boundedDisplayText(value, max); }
function sha256(value: unknown): string { const text = boundedText(value, 80); if (!/^sha256:[a-f0-9]{64}$/u.test(text)) throw new Error("candidate_crm_action_receipt_invalid"); return text; }
function nonnegative(value: unknown): number { if (!Number.isSafeInteger(value) || Number(value) < 0) throw new Error("candidate_crm_action_receipt_invalid"); return Number(value); }
function timestamp(value: unknown): string { const text = boundedText(value, 64); const milliseconds = Date.parse(text); if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString() !== text) throw new Error("candidate_crm_action_receipt_invalid"); return text; }
function optionalTimestamp(value: unknown): string | null { return value === null || value === undefined ? null : timestamp(value); }
