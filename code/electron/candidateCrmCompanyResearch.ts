import { createHash } from "node:crypto";
import type { CandidateCrmCompany, CandidateCrmCompanyResearchReport, CandidateCrmSnapshot } from "../src/domain/candidate-crm/CandidateCrmSnapshot";
import type { DeepSeekSettings } from "../src/domain/settings/DeepSeekSettings";
import { parseCandidateCrmCompanyResearch } from "../src/prompts/parsers/candidateCrmCompanyResearchParser";
import { renderCandidateCrmCompanyResearchPrompt } from "../src/prompts/renderCandidateCrmPrompt";
import type { BrowserHost } from "./browserHost";
import { runCandidateCrmAi, type CandidateCrmAiResult } from "./candidateCrmAi";
import type { CandidateCrmEntityInput } from "./candidateCrmStore";
import { assertCandidateCrmPromptSafe } from "./candidateCrmPromptSafety";

export type CandidateCrmCompanyResearchPacket = {
  schemaVersion: 1;
  analysisKind: "candidate_crm_company_research";
  companyId: string;
  inputHash: `sha256:${string}`;
  company: Record<string, unknown>;
  opportunities: Record<string, unknown>[];
  evaluatedVacancies: Record<string, unknown>[];
  recentMessages: Record<string, unknown>[];
  currentCompanyVacancies: Record<string, unknown>[];
};

export function buildCandidateCrmCompanyResearchPacket(crm: CandidateCrmSnapshot, company: CandidateCrmCompany, entities: readonly CandidateCrmEntityInput[]): CandidateCrmCompanyResearchPacket {
  const opportunities = crm.opportunities.filter((item) => item.accountSpaceId === company.accountSpaceId && item.employerId === company.employerId);
  const chatIds = new Set(opportunities.map((item) => item.chatId).filter((value): value is string => Boolean(value)));
  const evaluationEntities = entities.filter((entity) => entity.accountSpaceId === company.accountSpaceId && entity.entityType === "vacancy_evaluation" && object(entity.payload.vacancySnapshot).employerId === company.employerId);
  const control = entities.find((entity) => entity.entityKey === `${company.accountSpaceId}:company_intelligence:${company.employerId}`);
  const withoutHash = {
    schemaVersion: 1 as const,
    analysisKind: "candidate_crm_company_research" as const,
    companyId: company.companyId,
    company: {
      employerId: company.employerId,
      employerName: company.employerName,
      employerUrl: company.employerUrl,
      siteUrl: company.siteUrl,
      descriptionText: bounded(control?.payload.descriptionText, 50_000) ?? bounded(company.descriptionText, 50_000),
      detailsText: bounded(control?.payload.detailsText, 50_000) ?? bounded(company.detailsText, 50_000),
      address: company.address,
      industries: company.industries,
      category: company.category,
      rating: company.rating,
      reviewCount: company.reviewCount,
      recommendation: company.recommendation,
      vacancyCount: company.vacancyCount,
      badges: company.badges,
      resumeViews14d: company.resumeViews14d,
      humanRecruiterMessages: company.humanRecruiterMessages,
      automationMessages: company.automationMessages,
      representatives: company.representatives,
    },
    opportunities: opportunities.slice(0, 100).map((item) => ({
      opportunityId: item.opportunityId,
      vacancyId: item.vacancyId,
      vacancyTitle: item.vacancyTitle,
      hiringStage: item.hiringStage,
      waitingParty: item.waitingParty,
      requiredAction: item.requiredAction,
      isTerminal: item.isTerminal,
      lastActivityAt: item.lastActivityAt,
      engagement: item.engagement,
      evidenceRefs: item.evidenceRefs,
    })),
    evaluatedVacancies: evaluationEntities.slice(0, 100).map((entity) => {
      const vacancy = object(entity.payload.vacancySnapshot);
      return {
        vacancyId: entity.payload.vacancyId,
        title: vacancy.title,
        url: vacancy.url,
        descriptionText: bounded(vacancy.descriptionText, 30_000),
        route: entity.payload.route,
        fitCapsule: entity.payload.fitCapsule,
        directCompanyRepresentativeContacts: entity.payload.directCompanyRepresentativeContacts,
        employerContacts: vacancy.employerContacts,
        evaluatedAt: entity.payload.recordedAt,
      };
    }),
    recentMessages: entities.filter((entity) => entity.accountSpaceId === company.accountSpaceId && entity.entityType === "message" && chatIds.has(String(entity.payload.chatId ?? "")))
      .sort((left, right) => Date.parse(String(left.payload.createdAt ?? left.observedAt)) - Date.parse(String(right.payload.createdAt ?? right.observedAt)))
      .slice(-100)
      .map((entity) => ({ messageId: entity.payload.messageId, chatId: entity.payload.chatId, actorKind: entity.payload.actorKind, createdAt: entity.payload.createdAt, text: bounded(entity.payload.text, 4_000) })),
    currentCompanyVacancies: Array.isArray(control?.payload.currentVacancies) ? control.payload.currentVacancies.slice(0, 1_000).map(object) : [],
  };
  const inputHash = sha256(withoutHash);
  return { ...withoutHash, inputHash };
}

export async function runCandidateCrmCompanyResearch(
  browser: BrowserHost,
  packet: CandidateCrmCompanyResearchPacket,
  settings: DeepSeekSettings,
  controlEpoch: number,
  shouldContinue: () => boolean,
): Promise<{ report: CandidateCrmCompanyResearchReport; promptHash: string; ai: CandidateCrmAiResult }> {
  assertCandidateCrmPromptSafe(packet);
  const prompt = await renderCandidateCrmCompanyResearchPrompt(packet);
  if (prompt.disabledReason) throw new Error("candidate_crm_company_research_prompt_disabled");
  const taskId = `crm_company_research_${packet.inputHash.slice(-24)}`;
  const ai = await runCandidateCrmAi(browser, taskId, "candidate_crm_company_research", prompt.text, prompt.promptHash, settings, controlEpoch, shouldContinue);
  if (!shouldContinue()) throw new Error("page_agent_pause_session");
  return { report: parseCandidateCrmCompanyResearch(ai.text, packet.companyId, packet.inputHash), promptHash: prompt.promptHash, ai };
}

function object(value: unknown): Record<string, unknown> { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function bounded(value: unknown, max: number): string | null { return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null; }
function sha256(value: unknown): `sha256:${string}` { return `sha256:${createHash("sha256").update(canonical(value)).digest("hex")}`; }
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
