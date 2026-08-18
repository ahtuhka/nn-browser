import { buildHhQueueFreezeObservation } from "../../src/adapters/hh/queue/HhQueueFreezeObservation";
import type { HhQueueCandidate } from "../../src/adapters/hh/queue/HhQueueCandidate";
import { freezeHhVacancyQueue } from "../../src/runtime/hh-queue/freezeHhVacancyQueue";
import type { RuntimeHhQueueCandidate } from "../../src/runtime/hh-queue/freezeHhVacancyQueue";
import { createInitialRuntimeState } from "../../src/runtime/state/RuntimeState";
import { planNextEffect } from "../../src/runtime/workflow/planner";

const at = "2026-01-01T00:00:00.000Z";
const observedCandidates = [
  strictCandidate("100", "ordinary_apply", "ai_eligible"),
  strictCandidate("100", "ordinary_apply", "ai_eligible", "duplicate-source"),
  strictCandidate("101", "already_applied", "diagnostic_only"),
  strictCandidate("102", "invited", "diagnostic_only"),
] satisfies HhQueueCandidate[];
const candidates = [
  ...observedCandidates,
  { ...candidate("103", "ordinary_apply", undefined), diagnostics: ["missing_queue_admission"] },
  { ...candidate("104", undefined, "ai_eligible"), diagnostics: ["missing_action_state"] },
  candidate("105", "unknown", "ai_eligible"),
] satisfies RuntimeHhQueueCandidate[];
const observation = buildHhQueueFreezeObservation({ sourceBatchId: "source_batch_1", observedAt: at, candidates: observedCandidates });
const snapshot = freezeHhVacancyQueue({ sessionId: "session_queue_freeze", sourceBatchId: observation.sourceBatchId, frozenAt: at, candidates });

const sourceBatch = { sourceBatchId: "source_batch_1", createdAt: at, sources: [] };
const preFreeze = { ...createInitialRuntimeState("session_queue_freeze", at), sessionState: "collecting" as const, sourceBatch, hhQueueCandidates: candidates, queue: snapshot.queue };
const postFreeze = { ...preFreeze, queueFreeze: snapshot };

const report = {
  observationName: observation.observationName,
  observed: observation.candidateCount,
  frozen: snapshot.queue.length,
  excluded: snapshot.excludedCandidates.map((candidate) => `${candidate.vacancyId}:${candidate.exclusionReason}`),
  immutable: Object.isFrozen(snapshot) && Object.isFrozen(snapshot.queue) && Object.isFrozen(snapshot.queue[0]),
  attribution: snapshot.queue[0]?.sourceAttributionKey,
  attributionRefs100: snapshot.sourceAttributionRefsByVacancyId.find((item) => item.vacancyId === "100")?.refs.map((ref) => ref.sourceAttributionKey),
  actionStats: snapshot.sourceStats.find((item) => item.sourceId === "source_1")?.byActionState,
  preFreezePlan: planNextEffect(preFreeze)?.type,
  postFreezePlan: planNextEffect(postFreeze)?.type,
};

console.log(JSON.stringify(report, null, 2));

if (
  report.frozen !== 1 ||
  report.excluded.length !== 6 ||
  !report.immutable ||
  report.attribution !== "source_1:100" ||
  report.attributionRefs100?.length !== 2 ||
  report.actionStats?.unknown !== 2 ||
  report.preFreezePlan !== "START_HH_SOURCE_COLLECTION" ||
  report.postFreezePlan !== "START_HH_VACANCY_UNIT"
) {
  process.exitCode = 1;
}

function candidate(vacancyId: string, actionState?: RuntimeHhQueueCandidate["actionState"], queueAdmission?: RuntimeHhQueueCandidate["queueAdmission"], sourceId = "source_1"): RuntimeHhQueueCandidate {
  return { sourceId, sourceAttributionKey: `${sourceId}:${vacancyId}`, vacancyId, canonicalUrl: `https://hh.ru/vacancy/${vacancyId}`, title: null, company: null, actionState, queueAdmission, diagnostics: [] };
}

function strictCandidate(vacancyId: string, actionState: HhQueueCandidate["actionState"], queueAdmission: HhQueueCandidate["queueAdmission"], sourceId = "source_1"): HhQueueCandidate {
  return candidate(vacancyId, actionState, queueAdmission, sourceId) as HhQueueCandidate;
}
