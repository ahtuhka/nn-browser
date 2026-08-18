import { parseHTML } from "linkedom";
import { readHhSearchPagination } from "../../src/adapters/hh/page-recognition/search/readHhSearchPagination";
import { evaluateHhSearchHydration } from "../../src/adapters/hh/search/HhSearchHydrationState";
import { advanceHhSearchPaginationState } from "../../src/adapters/hh/search/advanceHhSearchPaginationState";
import { emptyHhSearchPaginationState } from "../../src/adapters/hh/search/HhSearchPaginationState";
import type { HhSearchSourcePageObservation } from "../../src/adapters/hh/search/HhSearchSourceState";

const sample = (cardCount: number, reliableEmpty = false, scrollStable = true) => ({ observedAt: "2026-01-01T00:00:00.000Z", pageKind: "search" as const, cardCount, reliableEmpty, scrollStable, diagnostics: [] });
const hydrated = evaluateHhSearchHydration({ samples: [sample(3)], elapsedMs: 100, timeoutMs: 1000 });
const empty = evaluateHhSearchHydration({ samples: [sample(0, true)], elapsedMs: 100, timeoutMs: 1000 });
const waiting = evaluateHhSearchHydration({ samples: [sample(0, false, false)], elapsedMs: 100, timeoutMs: 1000 });
const timeout = evaluateHhSearchHydration({ samples: [sample(0, false, false)], elapsedMs: 1000, timeoutMs: 1000 });
const fallback = readHhSearchPagination(parseHTML('<a data-qa="pager-page" href="https://hh.ru/search/vacancy?page=1">2</a>').document);
const loop = advanceHhSearchPaginationState({ current: { ...emptyHhSearchPaginationState(), visitedNormalizedPageUrls: ["https://hh.ru/search/vacancy?page=1"] }, page: page("https://hh.ru/search/vacancy?page=1") });
const report = { hydrated: hydrated.readiness, empty: empty.readiness, waiting: waiting.readiness, timeout: timeout.readiness, fallbackMode: fallback.paginationPathMode, loopDiagnostics: loop.diagnostics };

console.log(JSON.stringify(report, null, 2));
if (report.hydrated !== "hydrated" || report.empty !== "empty_verified" || report.waiting !== "waiting_for_cards" || report.timeout !== "parser_drift_or_hydration_timeout" || report.fallbackMode !== "pager_page" || !report.loopDiagnostics.includes("pagination_loop_guard")) process.exitCode = 1;

function page(nextPageUrl: string): HhSearchSourcePageObservation {
  return { sourceId: "source", sourceAttributionKey: "source", normalizedPageUrl: "https://hh.ru/search/vacancy?page=0", pageOrdinal: 0, observedAt: "2026-01-01T00:00:00.000Z", previewRecords: [], reliableEmpty: false, pagination: { currentVisiblePageNumber: 1, currentPageParam: 0, nextPageUrl, paginationPathMode: "pager_next" }, diagnostics: [] };
}
