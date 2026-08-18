import type { HhSearchPageObservation } from "../../adapters/hh/contracts/hhObservations";
import type { SourceInput } from "../../domain/source/SourceInput";
import type { RuntimeHhQueueCandidate } from "../hh-queue/freezeHhVacancyQueue";
import type { HhRuntimeSourceCollectionState, HhRuntimeSourceState } from "./HhRuntimeSourceCollectionState";

export function currentHhRuntimeSource(collection: HhRuntimeSourceCollectionState): HhRuntimeSourceState | null {
  return collection.sources[collection.sourceCursor] ?? null;
}

export function acceptDirectHhVacancySource(collection: HhRuntimeSourceCollectionState, candidate: RuntimeHhQueueCandidate, completedAt: string): HhRuntimeSourceCollectionState {
  return replaceCurrent(collection, { status: "terminal", pageCount: 0, candidates: [candidate], visitedNormalizedPageUrls: [], nextPageUrl: null, diagnostics: candidate.diagnostics ?? [], terminalOutcome: "vacancy_resolved" }, completedAt);
}

export function acceptHhSearchCollectionPage(collection: HhRuntimeSourceCollectionState, observation: HhSearchPageObservation, candidates: readonly RuntimeHhQueueCandidate[], completedAt: string): HhRuntimeSourceCollectionState {
  const current = currentHhRuntimeSource(collection);
  if (!current) return block(collection, "source_cursor_out_of_range");
  if (observation.hydrationReadiness === "parser_drift_or_hydration_timeout") return block(collection, "search_not_fully_hydrated");
  if (observation.pagination.paginationPathMode === "not_observed") return block(collection, "search_pagination_not_observed");
  if (current.visitedNormalizedPageUrls.includes(observation.normalizedPageUrl)) return block(collection, "pagination_loop_guard");
  const visited = [...current.visitedNormalizedPageUrls, observation.normalizedPageUrl];
  if (observation.pagination.nextPageUrl && visited.includes(observation.pagination.nextPageUrl)) return block(collection, "pagination_loop_guard");
  const terminal = observation.pagination.nextPageUrl === null;
  return replaceCurrent(collection, {
    status: terminal ? "terminal" : "collecting",
    pageCount: current.pageCount + 1,
    visitedNormalizedPageUrls: visited,
    nextPageUrl: observation.pagination.nextPageUrl,
    candidates: [...current.candidates, ...candidates],
    diagnostics: [...new Set([...current.diagnostics, ...observation.diagnostics])],
    terminalOutcome: terminal ? "search_exhausted" : undefined,
  }, completedAt);
}

export function allHhRuntimeSourceCandidates(collection: HhRuntimeSourceCollectionState): RuntimeHhQueueCandidate[] {
  return collection.sources.flatMap((source) => source.candidates);
}

export function isDirectHhVacancySource(source: SourceInput): boolean {
  return source.type === "hh_vacancy_url" || source.type === "current_hh_vacancy";
}

function replaceCurrent(collection: HhRuntimeSourceCollectionState, patch: Omit<HhRuntimeSourceState, "source">, completedAt: string): HhRuntimeSourceCollectionState {
  const sources = collection.sources.map((source, index) => index === collection.sourceCursor ? { source: source.source, ...patch } : source);
  const sourceCursor = patch.status === "terminal" ? collection.sourceCursor + 1 : collection.sourceCursor;
  const completed = sourceCursor >= sources.length && sources.every((source) => source.status === "terminal");
  return { ...collection, status: completed ? "completed" : "collecting", sourceCursor, sources, completedAt: completed ? completedAt : undefined };
}

function block(collection: HhRuntimeSourceCollectionState, blockedReason: string): HhRuntimeSourceCollectionState {
  const sources = collection.sources.map((source, index) => index === collection.sourceCursor ? { ...source, status: "blocked" as const, diagnostics: [...source.diagnostics, blockedReason] } : source);
  return { ...collection, status: "blocked", sources, blockedReason };
}
