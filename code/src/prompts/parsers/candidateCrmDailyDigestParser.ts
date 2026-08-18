import type { CandidateCrmSituationSummary } from "../../domain/candidate-crm/CandidateCrmSnapshot";

const ROOT_KEYS = ["schemaVersion", "analysisKind", "inputHash", "headline", "brief", "priorityActionIds", "risks", "evidenceRefs"] as const;

export function parseCandidateCrmDailyDigest(
  text: string,
  expectedInputHash: string,
  allowedActionIds: ReadonlySet<string>,
  allowedEvidenceRefs: ReadonlySet<string>,
  generatedAt = new Date().toISOString(),
): CandidateCrmSituationSummary {
  try {
    const root = exactObject(JSON.parse(stripFence(text)) as unknown, ROOT_KEYS);
    if (root.schemaVersion !== 1 || root.analysisKind !== "crm_daily_digest" || root.inputHash !== expectedInputHash) throw new Error();
    const priorityActionIds = uniqueStringArray(root.priorityActionIds, 5, 256);
    const evidenceRefs = uniqueStringArray(root.evidenceRefs, 20, 512);
    if (priorityActionIds.some((id) => !allowedActionIds.has(id)) || evidenceRefs.some((ref) => !allowedEvidenceRefs.has(ref))) throw new Error();
    return {
      source: "ai",
      generatedAt,
      inputHash: expectedInputHash,
      headline: boundedText(root.headline, 200),
      brief: textArray(root.brief, 4, 500),
      priorityActionIds,
      risks: textArray(root.risks, 5, 500),
      evidenceRefs,
    };
  } catch {
    throw new Error("candidate_crm_daily_digest_invalid");
  }
}

function stripFence(value: string): string {
  const trimmed = value.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(trimmed);
  return match?.[1] ?? trimmed;
}

function exactObject(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
  const result = value as Record<string, unknown>;
  const actual = Object.keys(result).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) throw new Error();
  return result;
}

function boundedText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") throw new Error();
  const result = value.trim();
  if (!result || result.length > maxLength) throw new Error();
  return result;
}

function textArray(value: unknown, maxItems: number, maxLength: number): string[] {
  if (!Array.isArray(value) || value.length > maxItems) throw new Error();
  return value.map((item) => boundedText(item, maxLength));
}

function uniqueStringArray(value: unknown, maxItems: number, maxLength: number): string[] {
  const result = textArray(value, maxItems, maxLength);
  if (new Set(result).size !== result.length) throw new Error();
  return result;
}
