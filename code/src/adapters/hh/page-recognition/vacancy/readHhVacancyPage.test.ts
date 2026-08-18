import { parseHTML } from "linkedom";
import { describe, expect, it, vi } from "vitest";
import { readHhVacancyPage, readHhVacancyPageWithContacts } from "./readHhVacancyPage";

const HH_RESPONSE_LABELS = [
  ["ru", "Откликнуться"],
  ["en-vacancy", "Respond"],
  ["en-search", "Apply"],
  ["kk", "Жауап беру"],
  ["uz-vacancy", "Javob berirish"],
  ["uz-search", "Javob berish"],
  ["ky", "Жооп берүү"],
] as const;

describe("readHhVacancyPage", () => {
  it.each(HH_RESPONSE_LABELS)("accepts the %s ordinary-response label", (_locale, label) => {
    const { document } = parseHTML(`
      <html><head><link rel="canonical" href="https://hh.ru/vacancy/123456"></head><body>
        <main>
          <h1 data-qa="vacancy-title">Role</h1>
          <div data-qa="vacancy-description">The words deleted, archive and rejected are ordinary vacancy content here.</div>
          <a data-qa="vacancy-response-link-top" href="/applicant/vacancy_response?vacancyId=123456">${label}</a>
        </main>
      </body></html>
    `);

    const observation = readHhVacancyPage(document);

    expect(observation).toMatchObject({
      observationName: "ordinary_response_path_present",
      responseAvailable: true,
      queueAdmission: "ai_route_eligible",
      ordinaryResponsePath: { textMatches: true, vacancyIdMatches: true, scopedToMainActionZone: true },
    });
  });

  it("does not let a future locale break a structurally verified HH response path", () => {
    const { document } = parseHTML(`
      <html><head><link rel="canonical" href="https://hh.ru/vacancy/123456"></head><body>
        <main>
          <h1 data-qa="vacancy-title">Role</h1>
          <div data-qa="vacancy-description">Description</div>
          <a data-qa="vacancy-response-link-top" href="/applicant/vacancy_response?vacancyId=123456">Unknown future translation</a>
        </main>
      </body></html>
    `);

    const observation = readHhVacancyPage(document);

    expect(observation.responseAvailable).toBe(true);
    expect(observation.ordinaryResponsePath.textMatches).toBe(false);
    expect(observation.observationName).toBe("ordinary_response_path_present");
  });
});

describe("readHhVacancyPageWithContacts", () => {
  it("keeps employer identity and best-effort authenticated contact facts on the vacancy snapshot", async () => {
    const { document } = parseHTML(`
      <html><head><link rel="canonical" href="https://hh.ru/vacancy/123456"></head><body>
        <main>
          <h1 data-qa="vacancy-title">Head of Sales</h1>
          <a data-qa="vacancy-company-name" href="/employer/42">Acme</a>
          <div data-qa="vacancy-description">Build a sales team</div>
          <a data-qa="vacancy-response-link-top" href="/applicant/vacancy_response?vacancyId=123456">Откликнуться</a>
        </main>
      </body></html>
    `);
    const fetcher = vi.fn(async () => ({
      ok: true,
      json: async () => ({ fio: "Анна Иванова", email: "anna@example.com", phones: [{ country: "7", city: "999", number: "1234567" }] }),
    }));

    const observation = await readHhVacancyPageWithContacts(document, { observedAt: "2026-07-13T12:00:00.000Z" }, fetcher);

    expect(fetcher).toHaveBeenCalledWith("https://hh.ru/shards/vacancy/contact_info?employer_id=42&id=123456", { credentials: "include" });
    expect(observation.vacancy).toMatchObject({
      vacancyId: "123456",
      employerId: "42",
      employerUrl: "https://hh.ru/employer/42",
      employerContacts: [{ name: "Анна Иванова", email: "anna@example.com", phones: ["+79991234567"] }],
    });
  });

  it("does not fail vacancy scraping when the optional contacts endpoint is unavailable", async () => {
    const { document } = parseHTML(`<html><head><link rel="canonical" href="https://hh.ru/vacancy/123456"></head><body><main><h1 data-qa="vacancy-title">Role</h1><a data-qa="vacancy-company-name" href="/employer/42">Acme</a><div data-qa="vacancy-description">Description</div></main></body></html>`);
    const observation = await readHhVacancyPageWithContacts(document, {}, async () => { throw new Error("offline"); });
    expect(observation.vacancy).toMatchObject({ vacancyId: "123456", employerId: "42", employerContacts: [] });
  });
});
