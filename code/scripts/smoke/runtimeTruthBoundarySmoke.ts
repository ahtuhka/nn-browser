import { buildRuntimeTruthProjection } from "../../src/runtime/truth/buildRuntimeTruthProjection";
import { createInitialRuntimeState } from "../../src/runtime/state/RuntimeState";

const at = "2026-01-01T00:00:00.000Z";
const state = {
  ...createInitialRuntimeState("truth_boundary", at),
  queue: [
    { vacancyId: "1", sourceId: "s1", sourceAttributionKey: "s1:1", url: "https://hh.ru/vacancy/1", title: "A", company: "E" },
    { vacancyId: "2", sourceId: "s1", sourceAttributionKey: "s1:2", url: "https://hh.ru/vacancy/2", title: "B", company: "E" },
  ],
  events: [{
    eventId: "QUEUE_FREEZE_COMPLETED_1",
    eventSeq: 1,
    sessionId: "truth_boundary",
    correlationId: "corr_truth_boundary",
    type: "QUEUE_FREEZE_COMPLETED" as const,
    occurredAt: at,
    payload: { snapshot: { queue: [{ vacancyId: "1" }, { vacancyId: "2" }] } },
  }],
};
const truth = buildRuntimeTruthProjection(state, at);
const report = { smoke: "runtime_truth_boundary", vacanciesQueued: truth.counters.vacanciesQueued, queueItems: truth.queue.items.length, journalEvents: truth.journalEvents.length, source: "runtime_state_and_ledgers_only" };
console.log(JSON.stringify(report, null, 2));
if (truth.counters.vacanciesQueued !== state.queue.length || truth.queue.items.length !== state.queue.length || truth.journalEvents.length !== state.events.length) process.exitCode = 1;
