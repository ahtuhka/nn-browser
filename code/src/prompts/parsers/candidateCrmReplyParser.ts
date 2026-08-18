import { isModelClarificationPlaceholder, isModelSelfReferenceOrRefusal } from "./modelMetaAnswer";
import type { CandidateCrmReplyReasonCode } from "../../domain/candidate-crm/CandidateCrmSnapshot";

type CandidateCrmReplyPlanBase = {
  schemaVersion: 3;
  analysisKind: "candidate_crm_chat_reply";
  taskId: string;
  replyToMessageId: string;
};

export type CandidateCrmReplyPlan =
  | (CandidateCrmReplyPlanBase & { decision: "reply"; text: string; factRefs: string[] })
  | (CandidateCrmReplyPlanBase & { decision: "no_reply"; reasonCode: CandidateCrmReplyReasonCode })
  | (CandidateCrmReplyPlanBase & { decision: "needs_user"; reasonCode: CandidateCrmReplyReasonCode; question: string });

const NO_REPLY_REASONS = new Set<CandidateCrmReplyReasonCode>(["acknowledgement_only", "recruiter_will_follow_up", "conversation_closed", "automated_status", "duplicate_or_non_actionable"]);
const NEEDS_USER_REASONS = new Set<CandidateCrmReplyReasonCode>(["high_stakes_commitment", "missing_candidate_fact", "ambiguous_request", "sensitive_information", "conflicting_context", "structured_action_required", "automation_loop_guard"]);

export function parseCandidateCrmReplyPlan(text: string, expectedTaskId: string, expectedMessageId: string, allowedFactRefs: ReadonlySet<string> = new Set()): CandidateCrmReplyPlan {
  try {
    const parsed = JSON.parse(stripFence(text)) as unknown;
    const discriminator = object(parsed);
    const decision = discriminator.decision;
    const root = decision === "reply"
      ? exactObject(parsed, ["schemaVersion", "analysisKind", "taskId", "replyToMessageId", "decision", "text", "factRefs"])
      : decision === "no_reply"
        ? exactObject(parsed, ["schemaVersion", "analysisKind", "taskId", "replyToMessageId", "decision", "reasonCode"])
        : decision === "needs_user"
          ? exactObject(parsed, ["schemaVersion", "analysisKind", "taskId", "replyToMessageId", "decision", "reasonCode", "question"])
          : (() => { throw new Error(); })();
    const taskId = boundedText(root.taskId, 128, false);
    const replyToMessageId = boundedText(root.replyToMessageId, 128, false);
    if (root.schemaVersion !== 3 || root.analysisKind !== "candidate_crm_chat_reply" || taskId !== expectedTaskId || replyToMessageId !== expectedMessageId) throw new Error();
    const base: CandidateCrmReplyPlanBase = { schemaVersion: 3, analysisKind: "candidate_crm_chat_reply", taskId, replyToMessageId };
    if (decision === "reply") {
      const replyText = boundedText(root.text, 4_000, true);
      if (isModelClarificationPlaceholder(replyText) || isModelSelfReferenceOrRefusal(replyText)) throw new Error();
      return { ...base, decision, text: replyText, factRefs: parseFactRefs(root.factRefs, allowedFactRefs) };
    }
    const reasonCode = boundedText(root.reasonCode, 80, false) as CandidateCrmReplyReasonCode;
    if (decision === "no_reply") {
      if (!NO_REPLY_REASONS.has(reasonCode)) throw new Error();
      return { ...base, decision, reasonCode };
    }
    if (!NEEDS_USER_REASONS.has(reasonCode)) throw new Error();
    return { ...base, decision, reasonCode, question: boundedText(root.question, 1_000, true) };
  } catch {
    throw new Error("candidate_crm_reply_ai_response_invalid");
  }
}

function parseFactRefs(value: unknown, allowed: ReadonlySet<string>): string[] {
  if (!Array.isArray(value) || value.length > 20) throw new Error();
  const refs = value.map((item) => boundedText(item, 512, false));
  if (new Set(refs).size !== refs.length || refs.some((ref) => !allowed.has(ref))) throw new Error();
  return refs;
}

function stripFence(value: string): string {
  const trimmed = value.trim();
  return /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(trimmed)?.[1] ?? trimmed;
}

function exactObject(value: unknown, keys: readonly string[]): Record<string, unknown> {
  const result = object(value);
  const actual = Object.keys(result).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) throw new Error();
  return result;
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
  return value as Record<string, unknown>;
}

function boundedText(value: unknown, max: number, allowNewline: boolean): string {
  if (typeof value !== "string") throw new Error();
  const result = value.replace(/\r\n?/gu, "\n").trim();
  const forbidden = allowNewline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u : /[\u0000-\u001f\u007f]/u;
  if (!result || result.length > max || forbidden.test(result)) throw new Error();
  return result;
}
