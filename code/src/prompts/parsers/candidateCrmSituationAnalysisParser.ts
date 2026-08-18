import type { CandidateCrmSituationAnalytics } from "../../domain/candidate-crm/CandidateCrmSituationAnalytics";

const KEYS = ["schemaVersion", "analysisKind", "inputHash", "headline", "bullets"] as const;

export function parseCandidateCrmSituationAnalysis(
  text: string,
  expectedInputHash: string,
  sessionCount: number,
  includedSessionCount = sessionCount,
  detailedSessionCount = includedSessionCount,
  excludedSessionCount = 0,
  generatedAt = new Date().toISOString(),
): CandidateCrmSituationAnalytics["marketBrief"] {
  try {
    const value = JSON.parse(stripFence(text)) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    const root = value as Record<string, unknown>;
    const actual = Object.keys(root).sort(); const expected = [...KEYS].sort();
    if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) throw new Error();
    if (root.schemaVersion !== 1 || root.analysisKind !== "candidate_crm_situation_analysis" || root.inputHash !== expectedInputHash) throw new Error();
    if (typeof root.headline !== "string" || !root.headline.trim() || root.headline.length > 240) throw new Error();
    if (!Array.isArray(root.bullets) || root.bullets.length < 2 || root.bullets.length > 5 || root.bullets.some((item) => typeof item !== "string" || !item.trim() || item.length > 600)) throw new Error();
    return { state: "ready", generatedAt, inputHash: expectedInputHash, headline: root.headline.trim(), bullets: root.bullets.map((item) => (item as string).trim()), sessionCount, includedSessionCount, detailedSessionCount, excludedSessionCount, source: "deepseek" };
  } catch {
    throw new Error("candidate_crm_situation_analysis_invalid");
  }
}

function stripFence(value: string): string { const trimmed = value.trim(); return /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(trimmed)?.[1] ?? trimmed; }
