import { describe, expect, it } from "vitest";
import { parseHTML } from "linkedom";
import { readHhSearchPage } from "./readHhSearchPage";
import { HH_CURRENT_DOM_SIGNATURES } from "../../dom-signatures/hhCurrentDomSignatures";

describe("readHhSearchPage", () => {
  it.each(HH_CURRENT_DOM_SIGNATURES.response.responseLinkTexts)("admits an ordinary search card labelled %s", (label) => {
    const { document } = parseHTML(`
      <main>
        <div data-qa="vacancy-serp__vacancy" data-vacancy-id="123456">
          <a data-qa="serp-item__title" href="/vacancy/123456">Role</a>
          <a data-qa="vacancy-serp__vacancy_response" href="/applicant/vacancy_response?vacancyId=123456">${label}</a>
        </div>
      </main>
    `);

    const observation = readHhSearchPage(document);

    expect(observation.candidates).toHaveLength(1);
    expect(observation.queueCandidates).toMatchObject([{ vacancyId: "123456", actionState: "ordinary_apply", queueAdmission: "ai_eligible" }]);
  });

  it("uses HH state markers before stale localized response controls", () => {
    const cards = [
      ["1", "vacancy-serp__vacancy_responded", "already_applied"],
      ["2", "vacancy-serp__vacancy_discard", "discard_or_rejected"],
      ["3", "vacancy-serp__vacancy_invited", "invited"],
    ] as const;
    const { document } = parseHTML(`<main>${cards.map(([id, marker]) => `
      <div data-qa="vacancy-serp__vacancy" data-vacancy-id="12345${id}">
        <a data-qa="serp-item__title" href="/vacancy/12345${id}">Role ${id}</a>
        <a data-qa="vacancy-serp__vacancy_response" href="/applicant/vacancy_response?vacancyId=12345${id}">Apply</a>
        <span data-qa="${marker}">localized state text</span>
      </div>`).join("")}</main>`);

    const observation = readHhSearchPage(document);

    expect(observation.candidates).toEqual([]);
    expect((observation.queueCandidates ?? []).map(({ vacancyId, actionState, queueAdmission }) => ({ vacancyId, actionState, queueAdmission }))).toEqual(
      cards.map(([id, , actionState]) => ({ vacancyId: `12345${id}`, actionState, queueAdmission: "diagnostic_only" })),
    );
  });

  it("does not admit an already-applied search card when stale response controls are still present", () => {
    const { document } = parseHTML(`
      <main>
        <div data-qa="vacancy-serp__vacancy" data-vacancy-id="123456">
          <a data-qa="serp-item__title" href="/vacancy/123456">Role</a>
          <span data-qa="vacancy-serp__vacancy-employer-text">Company</span>
          <a data-qa="vacancy-serp__vacancy_response" href="/applicant/vacancy_response?vacancyId=123456">Откликнуться</a>
          <span data-qa="vacancy-serp__vacancy_responded">Вы откликнулись</span>
        </div>
        <a data-qa="pager-page" aria-current="page" href="/search/vacancy?page=0">1</a>
      </main>
    `);

    const observation = readHhSearchPage(document, {
      sourceId: "source_1",
      sourceAttributionKey: "source_1",
      observedAt: "2026-01-01T00:00:00.000Z",
    });

    expect(observation.candidates).toEqual([]);
    expect(observation.ignoredCandidates).toEqual([{ vacancyId: "123456", reason: "already_applied" }]);
    expect(observation.queueCandidates).toMatchObject([
      {
        vacancyId: "123456",
        actionState: "already_applied",
        queueAdmission: "diagnostic_only",
      },
    ]);
  });
});
