import { parseHTML } from "linkedom";
import { classifyHhGlobalBlockerCandidate } from "../../src/adapters/hh/blockers/classifyHhGlobalBlockerCandidate";
import { classifyHhLocalSourceFailure } from "../../src/adapters/hh/blockers/classifyHhLocalSourceFailure";
import { classifyHhVacancySpecificPermission } from "../../src/adapters/hh/blockers/classifyHhVacancySpecificPermission";
import { confirmHhGlobalBlocker } from "../../src/adapters/hh/blockers/confirmHhGlobalBlocker";
import type { HhPageSurfaceSnapshot } from "../../src/adapters/hh/page-recognition/live-dom/HhPageSurfaceSnapshot";
import { readHhResumeInventory } from "../../src/adapters/hh/page-recognition/resume/readHhResumeInventory";
import { classifyHhResumeUpkeepState } from "../../src/adapters/hh/resume/classifyHhResumeUpkeepState";

function fail(message: string): never { throw new Error(message); }
function doc(html: string): Document { return parseHTML(html).document; }
function surface(pageKind: HhPageSurfaceSnapshot["pageKind"], riskState: HhPageSurfaceSnapshot["riskState"] = "ordinary_readable"): HhPageSurfaceSnapshot {
  return { provider: "hh", pageKind, riskState, observedUrl: "https://hh.ru/check", title: pageKind, signals: { dataQa: [], forms: [], buttons: [], vacancyIds: [], responseMarkers: [], resumeMarkers: [], captchaOrLoginMarkers: [], modalMarkers: [] }, pageGlobals: { pageName: null, luxPageName: null, documentTitle: pageKind, canonicalUrl: null, ogUrl: null } };
}

const inventory = readHhResumeInventory(doc(`<main>
  <div data-qa="resume" data-resume-id="r1"><a data-qa="resume-card-link-r1" href="/resume/r1">Main CV</a><button data-qa="resume-update-button">Поднять в поиске</button></div>
  <div data-qa="resume" data-resume-id="r2"><a data-qa="resume-card-link-r2" href="/resume/r2">Archived CV</a><span data-qa="resume-status-blocked">Резюме заблокировано модератором</span></div>
</main>`));
if (inventory.totalCount !== 2 || inventory.usableForResponseCount !== 1 || classifyHhResumeUpkeepState(inventory) !== "raise_available") fail("resume inventory observation drift");
if (readHhResumeInventory(doc('<main data-qa="resume-profile-screen"><div data-qa="resume_professional_role"></div></main>')).observationName !== "zero_resume_wizard") fail("zero resume wizard not observed");
if (readHhResumeInventory(doc('<form data-qa="account-login-form"></form>')).pageKind !== "auth_or_captcha") fail("resume auth blocker not observed");

const login = classifyHhGlobalBlockerCandidate(surface("global_login", "global_blocker_candidate"))!;
if (classifyHhGlobalBlockerCandidate(surface("search")) !== null) fail("readable header login must not become global blocker");
if (confirmHhGlobalBlocker([login, login]).confirmed) fail("global blocker confirmed before three checks");
if (!confirmHhGlobalBlocker([{ ...login, checkId: "1" }, { ...login, checkId: "2" }, { ...login, checkId: "3" }]).confirmed) fail("global blocker not confirmed after three distinct checks");
if (!classifyHhLocalSourceFailure(surface("archived_deleted_unavailable", "local_unavailable"), "source1")) fail("local source failure missing");
if (!classifyHhVacancySpecificPermission(surface("vacancy_specific_permission_or_login", "local_unavailable"), "v1")) fail("vacancy-specific permission missing");

console.log(JSON.stringify({ smoke: "hh_resume_blocker", resumeOptions: inventory.totalCount, globalBlockerChecks: 3 }, null, 2));
