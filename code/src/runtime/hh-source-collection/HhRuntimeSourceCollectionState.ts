import type { SourceInput } from "../../domain/source/SourceInput";
import type { RuntimeHhQueueCandidate } from "../hh-queue/freezeHhVacancyQueue";

export type HhRuntimeSourceState = {
  source: SourceInput;
  status: "pending" | "collecting" | "terminal" | "blocked";
  pageCount: number;
  visitedNormalizedPageUrls: readonly string[];
  nextPageUrl: string | null;
  candidates: readonly RuntimeHhQueueCandidate[];
  diagnostics: readonly string[];
  terminalOutcome?: "vacancy_resolved" | "search_exhausted" | "local_source_unavailable";
};

export type HhRuntimeSourceCollectionState = {
  status: "collecting" | "completed" | "blocked";
  sourceCursor: number;
  sources: readonly HhRuntimeSourceState[];
  startedAt: string;
  completedAt?: string;
  blockedReason?: string;
};

export function createHhRuntimeSourceCollection(sources: readonly SourceInput[], startedAt: string): HhRuntimeSourceCollectionState {
  const enabled = sources.filter((source) => source.enabled && source.validationState === "valid");
  return { status: enabled.length ? "collecting" : "blocked", sourceCursor: 0, sources: enabled.map((source) => ({ source, status: "pending", pageCount: 0, visitedNormalizedPageUrls: [], nextPageUrl: null, candidates: [], diagnostics: [] })), startedAt, blockedReason: enabled.length ? undefined : "no_valid_enabled_sources" };
}
