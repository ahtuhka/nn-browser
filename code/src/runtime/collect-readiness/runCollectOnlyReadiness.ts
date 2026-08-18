import { HH_COMMAND_IDS } from "../../adapters/hh/contracts/hhCommandIds";
import { canonicalHhVacancyUrl } from "../../adapters/hh/contracts/hhUrl";
import type { RuntimeEventRecord } from "../contracts/RuntimeEventRecord";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import type { HhPort } from "../ports/HhPort";
import type { RuntimeState } from "../state/RuntimeState";
import { acceptCurrentBrowserContextObservation } from "../integration-readiness/CurrentBrowserContextResolution";
import { freezeHhVacancyQueue, type RuntimeHhQueueCandidate } from "../hh-queue/freezeHhVacancyQueue";
import type { CollectReadinessReport } from "./CollectReadinessReport";

export async function runCollectOnlyReadiness(state: RuntimeState, hh: HhPort, checkedAt: string): Promise<CollectReadinessReport> {
  const context = await hh.inspectCurrentContext({
    commandId: HH_COMMAND_IDS.inspectCurrentContext,
    operationId: "op_collect_only_inspect_current_context",
    sessionId: state.sessionId,
    correlationId: state.correlationId,
  });
  if (context.kind !== "success") return blocked("no_source_available", [context.kind]);

  const accepted = acceptCurrentBrowserContextObservation(context.observation);
  if (!accepted.sourceBatch) return blocked(accepted.resolution, ["no_source_available"]);

  const source = accepted.sourceBatch.sources[0];
  const candidates = source.type === "current_hh_vacancy"
    ? directQueueCandidate(source.sourceId, source.sourceAttributionKey, source.url, source.vacancyId)
    : await collectSearchCandidates(state, hh, source.sourceId, source.sourceAttributionKey, source.url);
  if (!candidates.length) return blocked(accepted.resolution, [source.type === "current_hh_vacancy" ? "vacancy_identity_unresolved" : "hh.collect_search_page:no_candidates"]);

  const snapshot = freezeHhVacancyQueue({ sessionId: state.sessionId, sourceBatchId: accepted.sourceBatch.sourceBatchId, frozenAt: checkedAt, candidates });
  return {
    targetReadiness: "ready_for_collect",
    runMode: "collect",
    currentBrowserContextResolution: accepted.resolution,
    sourceBatch: accepted.sourceBatch,
    sourceBatchAccepted: true,
    readOnlyCollectionVerified: true,
    vacancyObservationVerified: false,
    queueFreezeVerified: snapshot.queue.length > 0,
    aiProcessingUsed: false,
    responseSubmitUsed: false,
    acceptanceEvidenceRecords: [],
    blockingReasons: snapshot.queue.length > 0 ? [] : ["queue_freeze_empty"],
  };
}

async function collectSearchCandidates(state: RuntimeState, hh: HhPort, sourceId: string, sourceAttributionKey: string, url: string): Promise<RuntimeHhQueueCandidate[]> {
  const result = await hh.collectSearchPage({
    commandId: HH_COMMAND_IDS.collectSearchPage,
    operationId: "op_collect_only_collect_search_page",
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    sourceId,
    url,
  });
  if (result.kind !== "success") return [];
  const queue = result.observation.queueCandidates?.length ? result.observation.queueCandidates.map((candidate) => ({ ...candidate })) : result.observation.candidates.map(queueCandidateFromVacancyRef);
  const seen = new Set(queue.map((candidate) => candidate.vacancyId));
  const ignored = result.observation.ignoredCandidates
    .filter((candidate) => candidate.vacancyId && !seen.has(candidate.vacancyId))
    .map((candidate): RuntimeHhQueueCandidate => ({ sourceId, sourceAttributionKey, vacancyId: candidate.vacancyId ?? "", canonicalUrl: canonicalHhVacancyUrl(candidate.vacancyId ?? ""), title: null, company: null, actionState: toRuntimeActionState(candidate.reason), queueAdmission: "diagnostic_only", diagnostics: [candidate.reason] }));
  return [...queue, ...ignored];
}

function directQueueCandidate(sourceId: string, sourceAttributionKey: string, url: string, vacancyId?: string): RuntimeHhQueueCandidate[] {
  return vacancyId
    ? [{ vacancyId, sourceId, sourceAttributionKey, canonicalUrl: url, title: null, company: null, actionState: "ordinary_apply", queueAdmission: "ai_eligible", diagnostics: [] }]
    : [];
}

function queueCandidateFromVacancyRef(vacancy: { vacancyId: string; sourceId: string; sourceAttributionKey: string; url: string; title?: string; company?: string }): RuntimeHhQueueCandidate {
  return { sourceId: vacancy.sourceId, sourceAttributionKey: vacancy.sourceAttributionKey, vacancyId: vacancy.vacancyId, canonicalUrl: vacancy.url, title: vacancy.title ?? null, company: vacancy.company ?? null, actionState: "ordinary_apply", queueAdmission: "ai_eligible", diagnostics: [] };
}

function toRuntimeActionState(reason: string): RuntimeHhQueueCandidate["actionState"] {
  return reason === "already_applied" || reason === "discard_or_rejected" || reason === "invited" || reason === "chat_or_contacts_only" || reason === "ordinary_apply" ? reason : "unknown";
}

function blocked(resolution: CollectReadinessReport["currentBrowserContextResolution"], blockingReasons: string[]): CollectReadinessReport {
  return {
    targetReadiness: "ready_for_collect",
    runMode: "collect",
    currentBrowserContextResolution: resolution,
    sourceBatchAccepted: false,
    readOnlyCollectionVerified: false,
    vacancyObservationVerified: false,
    queueFreezeVerified: false,
    aiProcessingUsed: false,
    responseSubmitUsed: false,
    acceptanceEvidenceRecords: [],
    blockingReasons,
  };
}

export function buildCollectOnlyRuntimeEvents(state: RuntimeState, report: CollectReadinessReport, occurredAt: string): RuntimeEventRecord[] {
  if (!report.sourceBatch) return [];
  return [
    event(state, RUNTIME_EVENT_TYPES.hhCurrentBrowserContextResolved, occurredAt, { sourceBatch: report.sourceBatch, resolution: report.currentBrowserContextResolution }),
  ];
}

function event(state: RuntimeState, type: string, occurredAt: string, payload: Record<string, unknown>): RuntimeEventRecord {
  const eventSeq = state.events.length + 1;
  return { eventId: `${type}_${eventSeq}`, eventSeq, sessionId: state.sessionId, correlationId: state.correlationId, type, occurredAt, payload };
}
