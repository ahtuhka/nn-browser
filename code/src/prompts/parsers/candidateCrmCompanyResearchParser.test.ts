import { describe, expect, it } from "vitest";
import { parseCandidateCrmCompanyResearch } from "./candidateCrmCompanyResearchParser";

describe("candidate CRM company research parser", () => {
  it("accepts only a task-bound report with real https sources", () => {
    const report = parseCandidateCrmCompanyResearch(JSON.stringify({
      schemaVersion: 1,
      analysisKind: "candidate_crm_company_research",
      companyId: "hh-1:company:70",
      inputHash: "sha256:packet",
      headline: "Стоит готовиться к интервью",
      summary: ["Есть встречный интерес"],
      strengths: ["Роль совпадает с опытом"],
      risks: ["Неясна структура команды"],
      interviewQuestions: ["Кому подчиняется роль?"],
      sources: [{ title: "Официальный сайт", url: "https://example.com/about" }, { title: "unsafe", url: "javascript:alert(1)" }],
    }), "hh-1:company:70", "sha256:packet", "2026-07-15T00:00:00.000Z");

    expect(report).toMatchObject({ generatedAt: "2026-07-15T00:00:00.000Z", headline: "Стоит готовиться к интервью", sources: [{ title: "Официальный сайт", url: "https://example.com/about" }] });
    expect(() => parseCandidateCrmCompanyResearch("{}", "hh-1:company:70", "sha256:packet")).toThrow("candidate_crm_company_research_invalid");
  });
});
