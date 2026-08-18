import { inspectCurrentHhContext } from "../../src/adapters/hh/current-context/inspectCurrentHhContext";
import { classifyHhCurrentContextTabLoss, resolveCurrentHhSource } from "../../src/adapters/hh/current-context";

const now = "2026-06-05T00:00:00.000Z";

const activeSearch = resolveCurrentHhSource({
  sourceBatchId: "source_batch:active_search",
  createdAt: now,
  tabs: [
    {
      tabId: 1,
      url: "https://hh.ru/search/vacancy?text=qa&utm_source=noise",
      title: "QA вакансии",
      active: true,
      windowId: 1,
      index: 0,
      status: "complete",
    },
  ],
});

const fallbackSearch = resolveCurrentHhSource({
  sourceBatchId: "source_batch:fallback_search",
  createdAt: now,
  tabs: [
    {
      tabId: 2,
      url: "https://example.com/not-hh",
      title: "not hh",
      active: true,
      windowId: 1,
      index: 0,
      status: "complete",
    },
    {
      tabId: 3,
      url: "https://spb.hh.ru/search/vacancy?text=developer&area=2",
      title: "hh search fallback",
      active: false,
      windowId: 1,
      index: 1,
      status: "complete",
    },
    {
      tabId: 4,
      url: "https://hh.ru/vacancy/130871893?from=search",
      title: "hh vacancy fallback",
      active: false,
      windowId: 1,
      index: 2,
      status: "complete",
    },
    {
      tabId: 8,
      url: "https://hh.ru/search/vacancy?text=second",
      title: "second hh search fallback",
      active: false,
      windowId: 1,
      index: 3,
      status: "complete",
    },
  ],
});

const fallbackVacancy = resolveCurrentHhSource({
  sourceBatchId: "source_batch:fallback_vacancy",
  createdAt: now,
  tabs: [
    {
      tabId: 5,
      url: "chrome://extensions",
      title: "extensions",
      active: true,
      windowId: 1,
      index: 0,
      status: "complete",
    },
    {
      tabId: 6,
      url: "https://nn.hh.ru/vacancy/130871893?hhtmFrom=search",
      title: "hh vacancy fallback",
      active: false,
      windowId: 1,
      index: 1,
      status: "complete",
    },
  ],
});

const noSource = inspectCurrentHhContext({
  operationId: "operation:inspect:no_source",
  sourceBatchId: "source_batch:no_source",
  createdAt: now,
  tabs: [
    {
      tabId: 7,
      url: "https://example.com/elsewhere",
      title: "example",
      active: true,
      windowId: 1,
      index: 0,
      status: "complete",
    },
  ],
});

const beforeAcceptance = classifyHhCurrentContextTabLoss({ branch: "active_hh_tab", sourceAccepted: false });
const afterAcceptance = classifyHhCurrentContextTabLoss({ branch: "active_hh_tab", sourceAccepted: true });

if (activeSearch.sourceResolutionBranch !== "active_hh_tab") throw new Error("active search branch failed");
if (activeSearch.sourceInput?.type !== "current_hh_search") throw new Error("active search type failed");
if (activeSearch.selectedCandidate?.tabOwnership !== "user_owned_current_tab") throw new Error("current context ownership failed");
if (fallbackSearch.sourceResolutionBranch !== "fallback_open_search_tabs") throw new Error("fallback search branch failed");
if (fallbackSearch.sourceBatch.sources.length !== 2 || fallbackSearch.candidates.length !== 2) throw new Error("fallback search tabs were dropped");
if (!fallbackSearch.diagnostics.includes("active_tab_unusable_fallback_available")) throw new Error("missing fallback diagnostic");
if (fallbackVacancy.sourceResolutionBranch !== "fallback_open_vacancy_tabs") throw new Error("fallback vacancy branch failed");
if (fallbackVacancy.sourceInput?.url !== "https://hh.ru/vacancy/130871893") throw new Error("fallback vacancy canonical url failed");
if (noSource.kind !== "safe_terminal_state") throw new Error("no source should be safe terminal state");
if (beforeAcceptance !== "current_context_lost") throw new Error("pre-acceptance current tab loss policy failed");
if (afterAcceptance !== "runtime_recovery_reopen") throw new Error("post-acceptance stored url reopen policy failed");

console.log(JSON.stringify({
  hhCurrentContextResolver: "passed",
  activeBranch: activeSearch.sourceResolutionBranch,
  fallbackSearchBranch: fallbackSearch.sourceResolutionBranch,
  fallbackVacancyBranch: fallbackVacancy.sourceResolutionBranch,
  noSourceKind: noSource.kind,
  tabLossBeforeAcceptance: beforeAcceptance,
  tabLossAfterAcceptance: afterAcceptance,
}, null, 2));
