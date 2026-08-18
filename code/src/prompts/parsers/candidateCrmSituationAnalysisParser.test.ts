import { describe, expect, it } from "vitest";
import { parseCandidateCrmSituationAnalysis } from "./candidateCrmSituationAnalysisParser";

describe("parseCandidateCrmSituationAnalysis", () => {
  it("accepts only an exact input-bound digest", () => {
    const value = parseCandidateCrmSituationAnalysis(JSON.stringify({ schemaVersion: 1, analysisKind: "candidate_crm_situation_analysis", inputHash: "sha256:abc", headline: "Рынок отвечает", bullets: ["Стало больше живых контактов.", "Главная потеря — до просмотра."] }), "sha256:abc", 80, 60, 12, 2, "2026-07-16T10:00:00.000Z");
    expect(value).toMatchObject({ state: "ready", source: "deepseek", sessionCount: 80, includedSessionCount: 60, detailedSessionCount: 12, excludedSessionCount: 2 });
    expect(() => parseCandidateCrmSituationAnalysis(JSON.stringify({ schemaVersion: 1, analysisKind: "candidate_crm_situation_analysis", inputHash: "sha256:other", headline: "Нет", bullets: ["a", "b"] }), "sha256:abc", 8)).toThrow("candidate_crm_situation_analysis_invalid");
  });
});
