import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import { readHhVacancyPage } from "../../src/adapters/hh/page-recognition/vacancy/readHhVacancyPage";
import { readHhSearchPageTypedObservation } from "../../src/adapters/hh/page-recognition/search/readHhSearchPage";

const at = "2026-01-01T00:00:00.000Z";
const active = vacancy("fixtures/hh/dom/vacancy-active-response-button-present.html");
const related = vacancy("fixtures/hh/dom/vacancy-with-related-search-cards.html");
const relatedAsSearch = search("fixtures/hh/dom/vacancy-with-related-search-cards.html");
const archived = vacancy("fixtures/hh/dom/vacancy-archived.html");

const report = {
  active: pick(active),
  related: pick(related),
  relatedAsSearchCards: relatedAsSearch.observation.previewRecords.length,
  archived: pick(archived),
};

console.log(JSON.stringify(report, null, 2));
if (
  report.active.vacancyId !== "900" ||
  report.active.queueAdmission !== "ai_route_eligible" ||
  report.related.vacancyId !== "700" ||
  report.relatedAsSearchCards !== 0 ||
  report.archived.terminalReason !== "archived"
) process.exitCode = 1;

function vacancy(file: string) {
  const { document } = parseHTML(readFileSync(file, "utf8"));
  return readHhVacancyPage(document, { observedAt: at, sourceId: file });
}

function search(file: string) {
  const { document } = parseHTML(readFileSync(file, "utf8"));
  return readHhSearchPageTypedObservation(document, { observedAt: at, evidenceRef: file });
}

function pick(observation: ReturnType<typeof readHhVacancyPage>) {
  return { vacancyId: observation.vacancy.vacancyId, name: observation.observationName, queueAdmission: observation.queueAdmission, terminalReason: observation.terminalReason, title: observation.vacancy.title };
}
