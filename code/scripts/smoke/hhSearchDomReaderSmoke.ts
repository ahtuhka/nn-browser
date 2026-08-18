import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import { readHhSearchPageTypedObservation } from "../../src/adapters/hh/page-recognition/search/readHhSearchPage";

const at = "2026-01-01T00:00:00.000Z";
const next = read("fixtures/hh/dom/search-results-with-next-page.html", "next");
const mixed = read("fixtures/hh/dom/search-results-mixed-states.html", "mixed");
const vacancyRelated = read("fixtures/hh/dom/vacancy-with-related-search-cards.html", "vacancy_related");

const report = {
  nextCards: next.observation.previewRecords.length,
  nextEligible: next.observation.previewRecords.filter((record) => record.queueAdmission === "ai_eligible").length,
  nextMode: next.observation.pagination.paginationPathMode,
  nextUrl: next.observation.pagination.nextPageUrl,
  mixedStates: Object.fromEntries(mixed.observation.previewRecords.map((record) => [record.vacancyId, `${record.actionState}:${record.queueAdmission}`])),
  vacancyRelatedCards: vacancyRelated.observation.previewRecords.length,
  vacancyRelatedDiagnostics: vacancyRelated.observation.diagnostics,
  evidenceKinds: next.evidence.map((item) => item.evidenceKind),
};

console.log(JSON.stringify(report, null, 2));

if (
  report.nextCards !== 1 ||
  report.nextEligible !== 1 ||
  report.nextMode !== "pager_next" ||
  !report.nextUrl ||
  report.mixedStates["100"] !== "ordinary_apply:ai_eligible" ||
  report.mixedStates["101"] !== "already_applied:diagnostic_only" ||
  report.mixedStates["102"] !== "discard_or_rejected:diagnostic_only" ||
  report.mixedStates["103"] !== "invited:diagnostic_only" ||
  report.mixedStates["104"] !== "chat_or_contacts_only:diagnostic_only" ||
  report.mixedStates["105"] !== "unknown:diagnostic_only" ||
  report.vacancyRelatedCards !== 0 ||
  !report.vacancyRelatedDiagnostics.includes("local_source_unavailable")
) process.exitCode = 1;

function read(file: string, label: string) {
  const { document } = parseHTML(readFileSync(file, "utf8"));
  return readHhSearchPageTypedObservation(document, { sourceId: `source_${label}`, sourceAttributionKey: `source_${label}`, observedAt: at, evidenceRef: file });
}
