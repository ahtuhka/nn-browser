import { stableHash } from "../../src/prompts/renderPrompt";
import type { SourceInput } from "../../src/domain/source/SourceInput";
import { createInitialRuntimeState, createMemoryRuntimeSessionStore, runDurableLoop, startOrResume } from "../../src/runtime";
import type { AiProviderPort } from "../../src/runtime/ports/AiProviderPort";
import type { HhPort } from "../../src/runtime/ports/HhPort";
import { setCapabilityFlag } from "../../src/runtime/capability/capabilityFlags";
import { createDeepSeekSpacePool } from "../../src/runtime/deepseek-space-pool/DeepSeekSpacePool";

function fail(message: string): never { throw new Error(message); }
const at = "2026-01-01T00:00:00.000Z";
const source = (sourceId: string, type: SourceInput["type"], url: string, vacancyId?: string): SourceInput => ({ sourceId, type, url, originalUrl: url, label: sourceId, enabled: true, notes: "", tags: [], importRowNumber: null, validationState: "valid", sourceAttributionKey: `${sourceId}:attribution`, vacancyId });
const sources = [
  source("direct_1000", "hh_vacancy_url", "https://hh.ru/vacancy/1000?from=share", "1000"),
  source("search_all", "hh_search_url", "https://hh.ru/search/vacancy?text=typescript&page=0"),
  source("direct_1003", "current_hh_vacancy", "https://hh.ru/vacancy/1003", "1003"),
];
const calls: string[] = [];
const candidate = (sourceId: string, vacancyId: string) => ({ sourceId, sourceAttributionKey: `${sourceId}:attribution`, vacancyId, canonicalUrl: `https://hh.ru/vacancy/${vacancyId}`, title: `Vacancy ${vacancyId}`, company: "HH", actionState: "ordinary_apply" as const, queueAdmission: "ai_eligible" as const, diagnostics: [] });
const hh: HhPort = {
  async inspectCurrentContext() { throw new Error("provided source batch must bypass context inspection"); },
  async collectSearchPage(command) {
    calls.push(`search:${command.url}`);
    return { kind: "success", observation: { observationName: "ordinary_response_path_present", candidates: [], ignoredCandidates: [], queueCandidates: [candidate(command.sourceId, "1001")], normalizedPageUrl: command.url, hydrationReadiness: "hydrated", pagination: { currentVisiblePageNumber: 1, currentPageParam: 0, nextPageUrl: "https://hh.ru/search/vacancy?text=typescript&page=1", paginationPathMode: "pager_next" }, diagnostics: [] }, diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" } };
  },
  async collectSearchPagination(command) {
    calls.push(`pagination:${command.url}`);
    return { kind: "success", observation: { observationName: "ordinary_response_path_present", candidates: [], ignoredCandidates: [], queueCandidates: [candidate(command.sourceId, "1002")], normalizedPageUrl: command.url, hydrationReadiness: "hydrated", pagination: { currentVisiblePageNumber: 2, currentPageParam: 1, nextPageUrl: null, paginationPathMode: "final_page" }, diagnostics: [] }, diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" } };
  },
  async scrapeVacancy(command) {
    calls.push(`vacancy:${command.vacancy.vacancyId}`);
    return { kind: "success", observation: { observationName: "ordinary_response_path_present", responseAvailable: true, ordinaryResponsePath: { present: true, dataQa: "vacancy-response-link-top", href: `https://hh.ru/applicant/vacancy_response?vacancyId=${command.vacancy.vacancyId}`, textMatches: true, vacancyIdMatches: true, scopedToMainActionZone: true }, hasNativeTest: false, pageSurface: "ordinary_vacancy", responseState: "ordinary_response_path_present", queueAdmission: "ai_route_eligible", terminalReason: null, diagnostics: [], vacancy: { vacancyId: command.vacancy.vacancyId, sourceId: command.vacancy.sourceId, url: command.vacancy.url, title: command.vacancy.title ?? "Vacancy", company: command.vacancy.company, descriptionText: "TypeScript adapter work", observedAt: at } }, diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" } };
  },
};
let freshChatSetups = 0;
const freshChatOperations: string[] = [];
let aiCalls = 0;
const ai: AiProviderPort = {
  async prepareFreshChat(command) {
    freshChatSetups += 1;
    freshChatOperations.push(command.operationId);
    return { kind: "success", observation: { observationName: "fresh_chat_settings_verified", aiTaskId: command.aiTaskId, operationId: command.operationId, requestedSettings: command.settings, observedSettings: command.settings, composerReady: true, submitReady: false, evidenceRefs: [`fresh_chat:${freshChatSetups}`] }, diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" } };
  },
  async runStage(command) {
    aiCalls += 1;
    const text = "ROUTE_BAD\nFIT_CAPSULE_START\nSHORT: no\nPRIMARY_FACTOR: mismatch\nFIT_CAPSULE_END";
    return { kind: "success", observation: { aiTaskId: command.aiTaskId, operationId: command.operationId, stage: command.stage, attemptNumber: command.attemptNumber, text, answerHash: stableHash(text), bindingEvidence: { promptHash: command.promptHash, assistantAnswerIndex: 1, stable: true } }, diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" } };
  },
};
const sessionId = "runtime_full_source_conveyor";
const initial = {
  ...createInitialRuntimeState(sessionId, at),
  deepSeekSpacePool: createDeepSeekSpacePool(["smoke_deepseek_space"]),
};
const collectReady = setCapabilityFlag(initial.releaseCapabilityFlags, "cap.collect.enabled", true, "ready_for_collect", at, ["smoke:collect"]);
const releaseCapabilityFlags = setCapabilityFlag(collectReady, "cap.ai_processing.enabled", true, "ready_for_ai_processing", at, ["smoke:ai"]);
const started = startOrResume({ ...initial, releaseCapabilityFlags }, { commandId: "start_or_resume", commandInstanceId: "cmd", sessionId, issuedAt: at, payload: { mode: "collect_plus_process", externalAiConsentAccepted: true, candidateProfileContextAccepted: true, finalSelectedSettingsPreviewAccepted: true, sourceBatch: { sourceBatchId: "mixed_sources", sources, createdAt: at } } });
const state = await runDurableLoop(started, { hh, ai }, createMemoryRuntimeSessionStore(), 60);
const freezeIndex = eventIndex("QUEUE_FREEZE_COMPLETED");
const firstVacancyIndex = eventIndex("VACANCY_UNIT_STARTED");
if (state.sessionState !== "done") fail("full source conveyor did not finish after approved prompt assets");
if (freshChatSetups !== 6) fail(`fresh chat setup count drift: expected=6 actual=${freshChatSetups} operations=${freshChatOperations.join(",")}`);
if (aiCalls !== 7) fail(`AI call count drift: expected=7 actual=${aiCalls}`);
if (state.hhVacancyTerminals.length !== 4 || state.hhVacancyTerminals.some((record) => record.terminalKind !== "route_bad")) fail("route_bad terminal coverage drift");
if (state.queue.map((vacancy) => vacancy.vacancyId).join(",") !== "1000,1001,1002,1003") fail("search sources were not fully replaced by vacancy links before freeze");
if (calls.slice(0, 2).join("|") !== "search:https://hh.ru/search/vacancy?text=typescript&page=0|pagination:https://hh.ru/search/vacancy?text=typescript&page=1") fail("search hydration/pagination call order drift");
if (freezeIndex < 0 || firstVacancyIndex <= freezeIndex) fail("vacancy processing started before queue freeze");
if (state.events.some((event, index) => event.type === "HH_SOURCE_COLLECTION_ADVANCED" && index > freezeIndex)) fail("source collection continued after queue freeze");
const processPositions = [eventIndex("VACANCY_UNIT_STARTED", "1000"), eventIndex("VACANCY_OBSERVATION_READY", "1000"), eventIndex("HH_VACANCY_TERMINAL_RECORDED", "1000"), eventIndex("SESSION_DONE")];
if (processPositions.some((position) => position < 0) || processPositions.some((position, index) => index > 0 && position <= processPositions[index - 1])) fail("full source process chronology drift");
if (state.events.some((event) => event.type.includes("RESPONSE") || event.type.includes("SUBMIT"))) fail("response boundary crossed");
console.log(JSON.stringify({ smoke: "runtime_full_source_conveyor", queue: state.queue.map((vacancy) => vacancy.vacancyId), searchPages: 2, promptAssets: "author_approved_assets", freshChatSetups, aiCalls }, null, 2));

function eventIndex(type: string, vacancyId?: string): number {
  return state.events.findIndex((event) => event.type === type && (!vacancyId || event.payload.vacancyId === vacancyId || (event.payload.vacancy as { vacancyId?: string } | undefined)?.vacancyId === vacancyId || (event.payload.record as { vacancyId?: string } | undefined)?.vacancyId === vacancyId));
}
