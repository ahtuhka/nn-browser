import { parseHTML } from "linkedom";
import { readHhSearchCards } from "../../src/adapters/hh/page-recognition/search/readHhSearchPage";
import { classifyHhPageSurface } from "../../src/adapters/hh/page-recognition/live-dom/classifyHhPageSurface";
import { freezeHhVacancyQueue, type RuntimeHhQueueCandidate } from "../../src/runtime/hh-queue/freezeHhVacancyQueue";
import { matchHhSavedFilters } from "../../src/runtime/hh-queue/matchHhSavedFilters";

const promoted = readHhSearchCards(parseHTML(`<main>
  <div data-qa="vacancy-serp__vacancy-promoted">
    <a data-qa="serp-item__title" href="/click?ad=1">Promoted Role</a>
    <a data-qa="vacancy-serp__vacancy-employer" href="/employer/77">Acme</a>
    <span data-qa="vacancy-serp__vacancy-address">Moscow</span>
    <a data-qa="vacancy-serp__vacancy_response" href="/applicant/vacancy_response?vacancyId=555">Откликнуться</a>
  </div>
</main>`).document)[0];
const localAccess = classifyHhPageSurface(parseHTML(`<html><head><link rel="canonical" href="https://hh.ru/vacancy/99"></head><body>
  <p>Вам недоступна эта вакансия. Войдите как пользователь, у которого есть доступ</p><form data-qa="account-login-form"></form>
</body></html>`).document);
const candidates: RuntimeHhQueueCandidate[] = [
  candidate("1", "Acme", "Moscow"),
  candidate("2", "Other", "Moscow"),
  candidate("3", "Other", "Kazan"),
];
const snapshot = freezeHhVacancyQueue({
  sessionId: "foundation",
  frozenAt: "2026-06-07T00:00:00.000Z",
  candidates,
  savedFilterSettings: { updatedAt: "2026-06-07T00:00:00.000Z", unwantedKeywordRules: [], unwantedEmployerRules: { mode: "simple", employerIdRules: ["77"], employerNameTokenRules: [], booleanQuery: "" } },
  duplicateResponsePolicy: "one_representative_per_duplicate_group",
});
const advancedFilter = matchHhSavedFilters(candidate("4", "Other Labs", "Perm"), {
  updatedAt: "2026-06-07T00:00:00.000Z",
  unwantedKeywordRules: [],
  unwantedEmployerRules: { mode: "advanced", employerIdRules: [], employerNameTokenRules: [], booleanQuery: `"Other Labs" AND NOT "Acme"` },
});
const sharedSnapshot = freezeHhVacancyQueue({
  sessionId: "foundation-shared",
  frozenAt: "2026-06-07T00:00:00.000Z",
  candidates: [candidate("2", "Other", "Moscow"), candidate("3", "Other", "Kazan")],
  duplicateResponsePolicy: "respond_to_all_duplicate_locations",
});
const report = {
  promotedVacancyId: promoted?.vacancyId,
  promotedIdSource: promoted?.vacancyIdSource,
  localAccessKind: localAccess.pageKind,
  filtered: snapshot.excludedCandidates.filter((item) => item.exclusionReason === "locally_filtered").map((item) => item.vacancyId),
  duplicateGroups: snapshot.duplicateGroups.length,
  frozen: snapshot.queue.map((item) => item.vacancyId),
  advancedFilter: advancedFilter?.ruleKind,
  sharedQueue: sharedSnapshot.queue.map((item) => item.vacancyId),
  sharedPending: sharedSnapshot.duplicateGroups[0]?.pendingSharedCount,
  sharedCopied: sharedSnapshot.duplicateGroups[0]?.copiedCount,
};
console.log(JSON.stringify(report, null, 2));
if (
  report.promotedVacancyId !== "555" ||
  report.promotedIdSource !== "quick_response_href" ||
  report.localAccessKind !== "vacancy_specific_permission_or_login" ||
  report.filtered[0] !== "1" ||
  report.duplicateGroups !== 1 ||
  report.frozen.length !== 1 ||
  report.advancedFilter !== "employer_boolean" ||
  report.sharedQueue.length !== 1 ||
  report.sharedPending !== 1 ||
  report.sharedCopied !== 0
) process.exitCode = 1;

function candidate(vacancyId: string, company: string, address: string): RuntimeHhQueueCandidate {
  return {
    sourceId: "source",
    sourceAttributionKey: `source:${vacancyId}`,
    vacancyId,
    canonicalUrl: `https://hh.ru/vacancy/${vacancyId}`,
    title: "Engineer",
    company,
    employerId: company === "Acme" ? "77" : "88",
    address,
    actionState: "ordinary_apply",
    queueAdmission: "ai_eligible",
  };
}
