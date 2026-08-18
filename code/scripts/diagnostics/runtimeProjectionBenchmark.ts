import { performance } from "node:perf_hooks";
import { createInitialRuntimeState, type RuntimeState } from "../../src/runtime/state/RuntimeState";
import { buildRuntimeHotProjection, buildRuntimeTruthProjection } from "../../src/runtime/truth/buildRuntimeTruthProjection";

const count = Math.max(1, Number(process.argv[2] ?? 25_000));
if (!Number.isSafeInteger(count) || count > 1_000_000) throw new Error("invalid_event_count");
const base = createInitialRuntimeState("runtime_projection_benchmark", "2026-07-24T00:00:00.000Z");
const state: RuntimeState = {
  ...base,
  events: Array.from({ length: count }, (_, index) => ({
    eventId: `benchmark_${index + 1}`,
    eventSeq: index + 1,
    sessionId: base.sessionId,
    correlationId: base.correlationId,
    type: "BENCHMARK_RUNTIME_EVENT",
    occurredAt: new Date(Date.parse("2026-07-24T00:00:00.000Z") + index).toISOString(),
    payload: { index, message: `Runtime benchmark event ${index + 1}` },
  })),
};

const measured = <T>(operation: () => T) => {
  const started = performance.now();
  const value = operation();
  return { value, milliseconds: performance.now() - started };
};
const full = measured(() => buildRuntimeTruthProjection(state, "2026-07-24T12:00:00.000Z"));
const hot = measured(() => buildRuntimeHotProjection(state, "2026-07-24T12:00:00.000Z"));

console.log(JSON.stringify({
  eventCount: count,
  fullMilliseconds: Math.round(full.milliseconds * 10) / 10,
  hotMilliseconds: Math.round(hot.milliseconds * 10) / 10,
  fullBytes: Buffer.byteLength(JSON.stringify(full.value)),
  hotBytes: Buffer.byteLength(JSON.stringify(hot.value)),
  hotJournalEvents: hot.value.journalEvents.length,
}));
