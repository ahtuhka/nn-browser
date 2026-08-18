import type { RuntimeEventRecord } from "../../src/runtime/contracts/RuntimeEventRecord";
import { createInitialRuntimeState, createMemoryRuntimeSessionStore, planNextEffect, runDurableLoop, startOrResume } from "../../src/runtime";
import { executeEffect } from "../../src/runtime/workflow/executeEffect";
import { reduceRuntime } from "../../src/runtime/workflow/reducer";
import type { AiProviderPort } from "../../src/runtime/ports/AiProviderPort";
import type { HhPort } from "../../src/runtime/ports/HhPort";
import type { RuntimeState } from "../../src/runtime/state/RuntimeState";

function fail(message: string): never { throw new Error(message); }
const at = "2026-01-01T00:00:00.000Z";
const initial = createInitialRuntimeState("chronology", at);
if (planNextEffect({ ...initial, queue: [{ vacancyId: "seeded", sourceId: "seed", sourceAttributionKey: "seed", url: "https://hh.ru/vacancy/seeded" }] })?.type !== "HH_INSPECT_CURRENT_CONTEXT") fail("seeded queue bypassed source collection");

const unavailable = async () => { throw new Error("port must not be called"); };
const aiUnavailable: AiProviderPort = { prepareFreshChat: unavailable, runStage: unavailable };
const blocked = await executeEffect(initial, { type: "HH_SCRAPE_VACANCY" }, { hh: { inspectCurrentContext: unavailable, collectSearchPage: unavailable, collectSearchPagination: unavailable, scrapeVacancy: unavailable } as HhPort, ai: aiUnavailable });
if (blocked.type !== "RUNTIME_BLOCKED" || blocked.payload.reason !== "vacancy_scrape_before_vacancy_unit_start") fail("direct out-of-order scrape did not fail closed");
const vacancy = { vacancyId: "1001", sourceId: "s", sourceAttributionKey: "s", url: "https://hh.ru/vacancy/1001", title: "Vacancy" };
let responseState = {
  ...initial,
  mode: "collect_plus_process_plus_respond",
  sourceBatch: { sourceBatchId: "batch", sources: [], createdAt: at },
  hhSourceCollection: { status: "completed" },
  queueFreeze: { queue: [vacancy] },
  queue: [vacancy],
  activeVacancyUnit: { vacancyId: "1001", queueCursor: 0, startedAt: at },
  currentVacancy: { ...vacancy, descriptionText: "Observed", observedAt: at },
  vacancyUnitState: "letter_accepted",
  stage1: { route: "ROUTE_GOOD", fitCapsule: { strengths: [], risks: [], missingFacts: [], evidence: [] } },
  stage2PlanningText: "plan",
  coverLetterText: "prepared",
  events: [
    { eventId: "source_done", eventSeq: 1, sessionId: initial.sessionId, correlationId: initial.correlationId, type: "HH_SOURCE_COLLECTION_COMPLETED", occurredAt: at, payload: {} },
    { eventId: "freeze_start", eventSeq: 2, sessionId: initial.sessionId, correlationId: initial.correlationId, type: "QUEUE_FREEZE_STARTED", occurredAt: at, payload: {} },
    { eventId: "freeze_done", eventSeq: 3, sessionId: initial.sessionId, correlationId: initial.correlationId, type: "QUEUE_FREEZE_COMPLETED", occurredAt: at, payload: {} },
    { eventId: "vacancy_started", eventSeq: 4, sessionId: initial.sessionId, correlationId: initial.correlationId, type: "VACANCY_UNIT_STARTED", occurredAt: at, payload: { vacancyId: "1001" } },
  ],
} as unknown as RuntimeState;
const apply = (state: RuntimeState, next: RuntimeEventRecord) => reduceRuntime({ ...state, events: [...state.events, next] }, next);
if (planNextEffect(responseState)?.type !== "CREATE_PLANNED_HH_RESPONSE_ACTION") fail("prepared response did not enter planned-action chronology");
responseState = apply(responseState, await executeEffect(responseState, { type: "CREATE_PLANNED_HH_RESPONSE_ACTION" }, { hh: {} as HhPort, ai: {} as AiProviderPort }));
if (planNextEffect(responseState)?.type !== "HH_SCRAPE_VACANCY") fail("planned response skipped response-time vacancy refresh");
const refreshPort = {
  scrapeVacancy: async (command: Parameters<HhPort["scrapeVacancy"]>[0]) => ({
    kind: "success" as const,
    observation: {
      observationName: "ordinary_response_path_present" as const,
      responseAvailable: true,
      ordinaryResponsePath: { present: true, dataQa: "vacancy-response-link-top", href: `https://hh.ru/applicant/vacancy_response?vacancyId=${command.vacancy.vacancyId}`, textMatches: true, vacancyIdMatches: true, scopedToMainActionZone: true },
      hasNativeTest: false,
      pageSurface: "ordinary_vacancy" as const,
      responseState: "ordinary_response_path_present",
      queueAdmission: "ai_route_eligible" as const,
      terminalReason: null,
      diagnostics: [],
      vacancy: { ...command.vacancy, descriptionText: "Observed", observedAt: new Date().toISOString() },
    },
    diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" as const },
  }),
} as unknown as HhPort;
const refreshEvent = await executeEffect(responseState, { type: "HH_SCRAPE_VACANCY" }, { hh: refreshPort, ai: {} as AiProviderPort });
responseState = apply(responseState, refreshEvent);
const afterRefreshEffect = planNextEffect(responseState);
if (afterRefreshEffect?.type !== "HH_READ_NATIVE_TEST") fail(`planned response skipped native-test preflight: ${afterRefreshEffect?.type ?? "none"}; refresh=${refreshEvent.type}:${String(refreshEvent.payload.reason ?? "ok")}; observed=${responseState.currentVacancyObservation?.vacancy.observedAt}; planned=${responseState.plannedActions[0]?.createdAt}; violation=${responseState.hhConveyorViolation ?? "none"}`);
const nativeTestPort = {
  readNativeTest: async () => ({
    kind: "success" as const,
    observation: { responseFormSnapshotId: null, formIdentity: null, testRequired: false, questions: [], hiddenMetadata: [], support: "absent" as const, submitAttempted: false, diagnostics: [], evidenceRefs: [] },
    diagnostics: { operationId: "op", commandId: "hh.read_native_test", confidence: "high" as const },
  }),
} as unknown as HhPort;
responseState = apply(responseState, await executeEffect(responseState, { type: "HH_READ_NATIVE_TEST" }, { hh: nativeTestPort, ai: {} as AiProviderPort }));
if (planNextEffect(responseState)?.type !== "CHECK_RESPONSE_SAFETY") fail("planned response bypassed safety after native-test preflight");
responseState = apply(responseState, await executeEffect(responseState, { type: "CHECK_RESPONSE_SAFETY" }, { hh: {} as HhPort, ai: {} as AiProviderPort }));
if (responseState.responseAttemptState !== "preflight_blocked" || planNextEffect(responseState)?.type !== "COMMIT_RESPONSE_LEDGER") fail("missing response evidence did not fail closed");
responseState = apply(responseState, await executeEffect(responseState, { type: "COMMIT_RESPONSE_LEDGER" }, { hh: {} as HhPort, ai: {} as AiProviderPort }));
if (planNextEffect(responseState)?.type !== "MARK_HH_VACANCY_TERMINAL") fail("blocked response did not reach local terminal");
responseState = apply(responseState, await executeEffect(responseState, { type: "MARK_HH_VACANCY_TERMINAL" }, { hh: {} as HhPort, ai: {} as AiProviderPort }));
if (responseState.hhVacancyTerminals.at(-1)?.terminalKind !== "local_error_before_submit" || responseState.responseLedger.records.at(-1)?.outcome !== "blocked_by_safety") fail("response failure was not recorded truthfully");

const freezeEvent: RuntimeEventRecord = { eventId: "freeze", eventSeq: 1, sessionId: initial.sessionId, correlationId: initial.correlationId, type: "QUEUE_FREEZE_COMPLETED", occurredAt: at, payload: { snapshot: { queue: [] } } };
const reduced = reduceRuntime({ ...initial, events: [freezeEvent] }, freezeEvent);
if (reduced.hhConveyorViolation !== "queue_frozen_out_of_order" || reduced.queueFreeze) fail("out-of-order freeze entered runtime truth");

const source = { sourceId: "search", type: "hh_search_url" as const, url: "https://hh.ru/search/vacancy", originalUrl: "https://hh.ru/search/vacancy", label: "search", enabled: true, notes: "", tags: [], importRowNumber: null, validationState: "valid" as const, sourceAttributionKey: "search:1" };
const hh: HhPort = {
  async inspectCurrentContext() { throw new Error("source batch supplied"); },
  async collectSearchPage(command) {
    return { kind: "success", observation: { observationName: "source_unavailable_or_error", candidates: [], ignoredCandidates: [], queueCandidates: [], normalizedPageUrl: command.url, hydrationReadiness: "parser_drift_or_hydration_timeout", pagination: { currentVisiblePageNumber: null, currentPageParam: null, nextPageUrl: null, paginationPathMode: "not_observed" }, diagnostics: ["hydration_timeout"] }, diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "low" } };
  },
  collectSearchPagination: unavailable,
  scrapeVacancy: unavailable,
};
const started = startOrResume(createInitialRuntimeState("hydration_block", at), { commandId: "start_or_resume", commandInstanceId: "cmd", sessionId: "hydration_block", issuedAt: at, payload: { mode: "collect_plus_process", externalAiConsentAccepted: true, candidateProfileContextAccepted: true, finalSelectedSettingsPreviewAccepted: true, sourceBatch: { sourceBatchId: "batch", sources: [source], createdAt: at } } });
const state = await runDurableLoop(started, { hh, ai: aiUnavailable }, createMemoryRuntimeSessionStore(), 10);
if (state.events.some((event) => event.type === "QUEUE_FREEZE_STARTED" || event.type === "QUEUE_FREEZE_COMPLETED")) fail("incomplete search reached queue freeze");
if (state.sessionState !== "failed_with_unresolved_action") fail("incomplete search did not block the conveyor");
console.log(JSON.stringify({ smoke: "runtime_conveyor_chronology", seededQueueBypass: "blocked", directScrapeBypass: "blocked", outOfOrderFreeze: "blocked", incompleteSearchFreeze: "blocked", responseChronology: ["planned", "safety_blocked", "ledger_committed", "local_error_before_submit"] }, null, 2));
