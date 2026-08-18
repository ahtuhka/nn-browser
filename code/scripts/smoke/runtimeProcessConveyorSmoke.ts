import { stableHash } from "../../src/prompts/renderPrompt";
import { createInitialRuntimeState, createMemoryRuntimeSessionStore, runDurableLoop, startOrResume } from "../../src/runtime";
import type { AiProviderPort } from "../../src/runtime/ports/AiProviderPort";
import type { HhPort } from "../../src/runtime/ports/HhPort";
import { setCapabilityFlag } from "../../src/runtime/capability/capabilityFlags";

function fail(message: string): never { throw new Error(message); }

const at = "2026-01-01T00:00:00.000Z";
const sessionId = "runtime_process_conveyor";
const hh: HhPort = {
  async inspectCurrentContext(command) {
    return { kind: "success", observation: { observationName: "ordinary_response_path_present", resolution: "active_hh_tab", sourceType: "hh_search", sourceBatchId: "batch", url: "https://hh.ru/search/vacancy", diagnostics: { inspectedOpenSearchTabs: 1, inspectedOpenVacancyTabs: 0 } }, diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" } };
  },
  async collectSearchPage(command) {
    const candidate = (vacancyId: string) => ({ sourceId: command.sourceId, sourceAttributionKey: "search:1", vacancyId, canonicalUrl: `https://hh.ru/vacancy/${vacancyId}`, title: `Vacancy ${vacancyId}`, company: "HH", actionState: "ordinary_apply" as const, queueAdmission: "ai_eligible" as const, diagnostics: [] });
    return { kind: "success", observation: { observationName: "ordinary_response_path_present", candidates: [], ignoredCandidates: [], queueCandidates: [candidate("1001"), candidate("1002")], normalizedPageUrl: command.url, hydrationReadiness: "hydrated", pagination: { currentVisiblePageNumber: 1, currentPageParam: 0, nextPageUrl: null, paginationPathMode: "final_page" }, diagnostics: [] }, diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" } };
  },
  async collectSearchPagination(command) {
    return { kind: "success", observation: { observationName: "ordinary_response_path_absent", candidates: [], ignoredCandidates: [], queueCandidates: [], normalizedPageUrl: command.url, hydrationReadiness: "empty_verified", pagination: { currentVisiblePageNumber: null, currentPageParam: null, nextPageUrl: null, paginationPathMode: "final_page" }, diagnostics: [] }, diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" } };
  },
  async scrapeVacancy(command) {
    return { kind: "success", observation: { observationName: "ordinary_response_path_present", responseAvailable: true, ordinaryResponsePath: { present: true, dataQa: "vacancy-response-link-top", href: `https://hh.ru/applicant/vacancy_response?vacancyId=${command.vacancy.vacancyId}`, textMatches: true, vacancyIdMatches: true, scopedToMainActionZone: true }, hasNativeTest: false, pageSurface: "ordinary_vacancy", responseState: "ordinary_response_path_present", queueAdmission: "ai_route_eligible", terminalReason: null, diagnostics: [], vacancy: { vacancyId: command.vacancy.vacancyId, sourceId: command.vacancy.sourceId, url: command.vacancy.url, title: command.vacancy.title ?? "Vacancy", company: command.vacancy.company, descriptionText: "TypeScript adapter work", observedAt: at } }, diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" } };
  },
};

let freshChatSetups = 0;
let aiCalls = 0;
const ai: AiProviderPort = {
  async prepareFreshChat(command) {
    freshChatSetups += 1;
    return { kind: "success", observation: { observationName: "fresh_chat_settings_verified", aiTaskId: command.aiTaskId, operationId: command.operationId, requestedSettings: command.settings, observedSettings: command.settings, composerReady: true, submitReady: false, evidenceRefs: [`fresh_chat:${freshChatSetups}`] }, diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" } };
  },
  async runStage(command) {
    aiCalls += 1;
    const route = command.stage === "stage1_route_fit_capsule" && aiCalls === 1 ? "ROUTE_BAD" : "ROUTE_GOOD";
    const text = command.stage === "stage1_route_fit_capsule" ? `${route}\nFIT_CAPSULE_START\nSHORT: ok\nPRIMARY_FACTOR: strong_match\nFIT_CAPSULE_END` : command.stage === "stage2_response_plan" ? "Use fixed resume." : "COVER_LETTER_START\nHello\nCOVER_LETTER_FINISH";
    return { kind: "success", observation: { aiTaskId: command.aiTaskId, operationId: command.operationId, stage: command.stage, attemptNumber: command.attemptNumber, text, answerHash: stableHash(text), bindingEvidence: { promptHash: command.promptHash, assistantAnswerIndex: 1, stable: true } }, diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" } };
  },
};

const initial = createInitialRuntimeState(sessionId, at);
const collectReady = setCapabilityFlag(initial.releaseCapabilityFlags, "cap.collect.enabled", true, "ready_for_collect", at, ["smoke:collect"]);
const releaseCapabilityFlags = setCapabilityFlag(collectReady, "cap.ai_processing.enabled", true, "ready_for_ai_processing", at, ["smoke:ai"]);
const started = startOrResume({ ...initial, releaseCapabilityFlags }, { commandId: "start_or_resume", commandInstanceId: "cmd", sessionId, issuedAt: at, payload: { mode: "collect_plus_process", externalAiConsentAccepted: true, candidateProfileContextAccepted: true, finalSelectedSettingsPreviewAccepted: true } });
const state = await runDurableLoop(started, { hh, ai }, createMemoryRuntimeSessionStore(), 40);
const events = state.events.map((event) => event.type);
if (state.sessionState !== "done") fail("process conveyor did not finish after approved prompt assets");
if (freshChatSetups !== 2) fail("fresh chat setup count drift");
if (aiCalls !== 4) fail("AI call count drift");
if (state.hhVacancyTerminals.length !== 2) fail("vacancy terminals missing after AI processing");
if (state.hhVacancyTerminals[0]?.terminalKind !== "route_bad") fail("first vacancy route_bad terminal missing");
if (state.hhVacancyTerminals[1]?.terminalKind !== "letter_ready") fail("second vacancy letter_ready terminal missing");
if (state.plannedActions.length || state.responseLedger.records.length || events.includes("PLANNED_HH_RESPONSE_ACTION_CREATED")) fail("read-only process conveyor crossed response boundary");
const positions = [
  eventIndex("QUEUE_FREEZE_COMPLETED"),
  eventIndex("VACANCY_UNIT_STARTED", "1001"),
  eventIndex("VACANCY_OBSERVATION_READY", "1001"),
  eventIndex("HH_VACANCY_TERMINAL_RECORDED", "1001"),
  eventIndex("VACANCY_UNIT_STARTED", "1002"),
  eventIndex("AI_STAGE3_ACCEPTED", "1002"),
  eventIndex("SESSION_DONE"),
];
if (positions.some((position) => position < 0) || positions.some((position, index) => index > 0 && position <= positions[index - 1])) fail("process chronology drift");

console.log(JSON.stringify({ smoke: "runtime_process_conveyor", promptAssets: "author_approved_assets", freshChatSetups, aiCalls, responseMutationEvents: 0, terminals: state.hhVacancyTerminals.map((record) => record.terminalKind) }, null, 2));

function eventIndex(type: string, vacancyId?: string): number {
  return state.events.findIndex((record) => record.type === type && (!vacancyId || record.payload.vacancyId === vacancyId || (record.payload.vacancy as { vacancyId?: string } | undefined)?.vacancyId === vacancyId || (record.payload.record as { vacancyId?: string } | undefined)?.vacancyId === vacancyId));
}
