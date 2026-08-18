import { describe, expect, it } from "vitest";
import type { CandidateCrmCompany, CandidateCrmSnapshot } from "../src/domain/candidate-crm/CandidateCrmSnapshot";
import { buildCandidateCrmCompanyResearchPacket } from "./candidateCrmCompanyResearch";
import type { CandidateCrmEntityInput } from "./candidateCrmStore";

const observedAt = "2026-07-22T10:00:00.000Z";

describe("Candidate CRM company research packet", () => {
  it("keeps employer description and details as separate L3 inputs", () => {
    const packet = buildCandidateCrmCompanyResearchPacket(crm(), company(), [companyIntelligence("LEGAL_AND_STRUCTURED_FACTS")]);
    const changed = buildCandidateCrmCompanyResearchPacket(crm(), company(), [companyIntelligence("DIFFERENT_STRUCTURED_FACTS")]);

    expect(packet.company).toMatchObject({
      descriptionText: "PUBLIC_ABOUT_COMPANY",
      detailsText: "LEGAL_AND_STRUCTURED_FACTS",
    });
    expect(changed.inputHash).not.toBe(packet.inputHash);
  });

  it("falls back to the projected description when the L2 snapshot has only structured details", () => {
    const packet = buildCandidateCrmCompanyResearchPacket(crm(), company(), [companyIntelligence("LEGAL_AND_STRUCTURED_FACTS", "")]);

    expect(packet.company).toMatchObject({
      descriptionText: "PROJECTED_FALLBACK_MUST_NOT_HIDE_SOURCE_FIELDS",
      detailsText: "LEGAL_AND_STRUCTURED_FACTS",
    });
  });

  it("falls back to projected structured details when the production L2 control has no copied text", () => {
    const packet = buildCandidateCrmCompanyResearchPacket(crm(), { ...company(), detailsText: "PROJECTED_LEGAL_FACTS" }, [companyIntelligence("", "")]);

    expect(packet.company).toMatchObject({
      descriptionText: "PROJECTED_FALLBACK_MUST_NOT_HIDE_SOURCE_FIELDS",
      detailsText: "PROJECTED_LEGAL_FACTS",
    });
  });
});

function crm(): CandidateCrmSnapshot {
  return { opportunities: [] } as unknown as CandidateCrmSnapshot;
}

function company(): CandidateCrmCompany {
  return {
    companyId: "hh-1:company:42",
    accountSpaceId: "hh-1",
    employerId: "42",
    employerName: "Acme",
    employerUrl: "https://hh.ru/employer/42",
    descriptionText: "PROJECTED_FALLBACK_MUST_NOT_HIDE_SOURCE_FIELDS",
    representatives: [],
  } as unknown as CandidateCrmCompany;
}

function companyIntelligence(detailsText: string, descriptionText = "PUBLIC_ABOUT_COMPANY"): CandidateCrmEntityInput {
  return {
    entityKey: "hh-1:company_intelligence:42",
    entityType: "company_intelligence",
    accountSpaceId: "hh-1",
    observedAt,
    payload: {
      employerId: "42",
      descriptionText,
      detailsText,
    },
  };
}
