import { collectHhSearchSourceFromObservations, buildHhSourceCollectionState } from "../../src/adapters/hh/search/collectHhSearchSourceFromObservations";
import { buildHhSearchPreviewRecord } from "../../src/adapters/hh/search/HhSearchPreviewRecord";
import type { HhSearchSourcePageObservation } from "../../src/adapters/hh/search/HhSearchSourceState";
import { buildHhSourceBatch } from "../../src/adapters/hh/source/buildHhSourceBatch";

const now = "2026-06-05T00:00:00.000Z";
const batch = buildHhSourceBatch({
  sourceBatchId: "source_batch:search_collection_smoke",
  createdAt: now,
  drafts: [
    { rawUrl: "https://hh.ru/search/vacancy?text=qa&area=1" },
    { rawUrl: "https://hh.ru/search/vacancy?text=empty&area=1" },
    { rawUrl: "https://hh.ru/search/vacancy?text=duplicates&area=1" },
  ],
});

const [actionableSource, emptySource, duplicateSource] = batch.sourceBatch.sources;
if (!actionableSource || !emptySource || !duplicateSource) throw new Error("source setup failed");

const firstPage: HhSearchSourcePageObservation = {
  sourceId: actionableSource.sourceId,
  sourceAttributionKey: actionableSource.sourceAttributionKey,
  normalizedPageUrl: "https://hh.ru/search/vacancy?text=qa&area=1&page=0",
  pageOrdinal: 0,
  observedAt: now,
  reliableEmpty: false,
  previewRecords: [
    buildHhSearchPreviewRecord({
      sourceId: actionableSource.sourceId,
      sourceAttributionKey: actionableSource.sourceAttributionKey,
      vacancyId: "100",
      canonicalUrl: "https://hh.ru/vacancy/100",
      title: "QA Engineer",
      company: "Example",
      actionState: "ordinary_apply",
    }),
    buildHhSearchPreviewRecord({
      sourceId: actionableSource.sourceId,
      sourceAttributionKey: actionableSource.sourceAttributionKey,
      vacancyId: "101",
      canonicalUrl: "https://hh.ru/vacancy/101",
      title: "Already applied role",
      company: "Example",
      actionState: "already_applied",
    }),
  ],
  pagination: {
    currentVisiblePageNumber: 1,
    currentPageParam: 0,
    nextPageUrl: "https://hh.ru/search/vacancy?text=qa&area=1&page=1",
    paginationPathMode: "pager_next",
  },
  diagnostics: [],
};

const secondPage: HhSearchSourcePageObservation = {
  ...firstPage,
  normalizedPageUrl: "https://hh.ru/search/vacancy?text=qa&area=1&page=1",
  pageOrdinal: 1,
  previewRecords: [],
  pagination: { currentVisiblePageNumber: 2, currentPageParam: 1, nextPageUrl: null, paginationPathMode: "final_page" },
};

const actionableState = collectHhSearchSourceFromObservations({
  sourceInput: actionableSource,
  startedAt: now,
  completedAt: now,
  pageObservations: [firstPage, secondPage],
});

const emptyPage: HhSearchSourcePageObservation = {
  sourceId: emptySource.sourceId,
  sourceAttributionKey: emptySource.sourceAttributionKey,
  normalizedPageUrl: emptySource.url,
  pageOrdinal: 0,
  observedAt: now,
  reliableEmpty: true,
  previewRecords: [],
  pagination: { currentVisiblePageNumber: null, currentPageParam: null, nextPageUrl: null, paginationPathMode: "final_page" },
  diagnostics: [],
};

const emptyState = collectHhSearchSourceFromObservations({
  sourceInput: emptySource,
  startedAt: now,
  completedAt: now,
  pageObservations: [emptyPage],
});

const duplicatePage: HhSearchSourcePageObservation = {
  sourceId: duplicateSource.sourceId,
  sourceAttributionKey: duplicateSource.sourceAttributionKey,
  normalizedPageUrl: duplicateSource.url,
  pageOrdinal: 0,
  observedAt: now,
  reliableEmpty: false,
  previewRecords: [
    buildHhSearchPreviewRecord({
      sourceId: duplicateSource.sourceId,
      sourceAttributionKey: duplicateSource.sourceAttributionKey,
      vacancyId: "100",
      canonicalUrl: "https://hh.ru/vacancy/100",
      title: "Duplicate QA",
      company: "Example",
      actionState: "ordinary_apply",
    }),
  ],
  pagination: { currentVisiblePageNumber: null, currentPageParam: null, nextPageUrl: null, paginationPathMode: "final_page" },
  diagnostics: [],
};

const duplicateState = collectHhSearchSourceFromObservations({
  sourceInput: duplicateSource,
  startedAt: now,
  completedAt: now,
  pageObservations: [duplicatePage],
  knownVacancyIdsBeforeSource: ["100"],
});

const collection = buildHhSourceCollectionState([actionableState, emptyState, duplicateState]);

if (actionableState.terminalObservation?.outcome !== "completed_with_actionable") throw new Error("actionable outcome failed");
if (!actionableState.previewRecords.some((record) => record.queueAdmission === "ai_eligible")) throw new Error("actionable admission failed");
if (!actionableState.previewRecords.some((record) => record.actionState === "already_applied" && record.queueAdmission === "diagnostic_only")) throw new Error("non-apply diagnostic failed");
if (emptyState.terminalObservation?.outcome !== "completed_empty_results") throw new Error("empty outcome failed");
if (duplicateState.terminalObservation?.outcome !== "completed_no_new_after_dedupe") throw new Error("dedupe outcome failed");
if (!collection.allSourcesTerminal || !collection.queueFreezeAllowed || collection.sessionParkingRequired) throw new Error("collection readiness failed");
if (actionableState.visitedNormalizedPageUrls.length !== 2) throw new Error("pagination visits failed");

console.log(JSON.stringify({
  hhSearchCollectionModel: "passed",
  actionableOutcome: actionableState.terminalObservation.outcome,
  emptyOutcome: emptyState.terminalObservation.outcome,
  duplicateOutcome: duplicateState.terminalObservation.outcome,
  allSourcesTerminal: collection.allSourcesTerminal,
  queueFreezeAllowed: collection.queueFreezeAllowed,
  firstSourceVisitedPages: actionableState.visitedNormalizedPageUrls.length,
}, null, 2));
