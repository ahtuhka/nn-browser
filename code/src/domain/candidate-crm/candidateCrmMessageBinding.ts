import { sha256Hash } from "../../prompts/stableHash";

type CandidateCrmMessageLike = Record<string, unknown>;

export function candidateCrmMessageCanonicalJson(message: CandidateCrmMessageLike): string {
  return canonicalJson({
    actorKind: message.actorKind ?? null,
    automationKind: message.automationKind ?? null,
    messageType: message.messageType ?? "SIMPLE",
    resourceIds: message.resourceIds ?? {},
    structuredResources: message.structuredResources ?? [],
    text: message.text ?? null,
    workflowState: message.workflowState ?? null,
  });
}

export function candidateCrmMessageContentHash(message: CandidateCrmMessageLike): Promise<`sha256:${string}`> {
  return sha256Hash(candidateCrmMessageCanonicalJson(message));
}

export function candidateCrmExternalTurnCanonicalJson(messages: readonly CandidateCrmMessageLike[]): string {
  return canonicalJson(messages.map((message) => ({
    messageId: message.messageId ?? null,
    createdAt: message.createdAt ?? null,
    content: JSON.parse(candidateCrmMessageCanonicalJson(message)) as unknown,
  })));
}

export function candidateCrmExternalTurnContentHash(messages: readonly CandidateCrmMessageLike[]): Promise<`sha256:${string}`> {
  return sha256Hash(candidateCrmExternalTurnCanonicalJson(messages));
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean" || typeof value === "number") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (!value || typeof value !== "object") return "null";
  return `{${Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
    .join(",")}}`;
}
