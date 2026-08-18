import type { CandidateCrmCompanyResearchReport } from "../../domain/candidate-crm/CandidateCrmSnapshot";

export function parseCandidateCrmCompanyResearch(text: string, companyId: string, inputHash: string, generatedAt = new Date().toISOString()): CandidateCrmCompanyResearchReport {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error("candidate_crm_company_research_invalid"); }
  const record = object(value);
  if (record.schemaVersion !== 1 || record.analysisKind !== "candidate_crm_company_research" || record.companyId !== companyId || record.inputHash !== inputHash) throw new Error("candidate_crm_company_research_invalid");
  const headline = bounded(record.headline, 500);
  if (!headline) throw new Error("candidate_crm_company_research_invalid");
  const sources = array(record.sources, 20).map(object).flatMap((source) => {
    const title = bounded(source.title, 500);
    const url = bounded(source.url, 2_000);
    if (!title || !url || !/^https:\/\//iu.test(url)) return [];
    return [{ title, url }];
  });
  return {
    generatedAt,
    headline,
    summary: strings(record.summary, 6, 2_000),
    strengths: strings(record.strengths, 6, 2_000),
    risks: strings(record.risks, 6, 2_000),
    interviewQuestions: strings(record.interviewQuestions, 8, 2_000),
    sources,
  };
}

function object(value: unknown): Record<string, unknown> { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function array(value: unknown, max: number): unknown[] { if (!Array.isArray(value) || value.length > max) throw new Error("candidate_crm_company_research_invalid"); return value; }
function bounded(value: unknown, max: number): string | null { return typeof value === "string" && value.trim() && value.length <= max ? value.trim() : null; }
function strings(value: unknown, maxItems: number, maxLength: number): string[] {
  return array(value, maxItems).map((item) => bounded(item, maxLength)).filter((item): item is string => Boolean(item));
}
