import type { RuntimeState } from "../state/RuntimeState";
import type { RuntimeTruthCollection, RuntimeTruthCollectionDiagnostics, RuntimeTruthSourceSummary } from "./RuntimeTruthProjectionSections";

export function buildRuntimeTruthSourceSummary(state: RuntimeState): RuntimeTruthSourceSummary {
  const stats = state.queueFreeze?.sourceStats ?? [];
  return {
    totalSources: state.sourceBatch?.sources.length ?? stats.length,
    enabledSources: state.sourceBatch?.sources.filter((source) => source.enabled && source.validationState === "valid").length ?? stats.length,
    invalidSources: state.sourceBatch?.sources.filter((source) => source.validationState !== "valid").length ?? 0,
    sourceErrors: state.events.filter((event) => event.type === "RUNTIME_BLOCKED" && event.payload?.reason === "source_error").length,
    discoveredVacancies: state.queue.length,
    sourceAttributionStats: Object.fromEntries(stats.map((source) => [source.sourceId, source.frozen])),
  };
}

export function buildRuntimeTruthCollection(state: RuntimeState): RuntimeTruthCollection {
  const excluded = state.queueFreeze?.excludedCandidates ?? [];
  const duplicateGroups = state.queueFreeze?.duplicateGroups ?? [];
  const exactDuplicateCopies = excluded.filter((candidate) => candidate.exclusionReason === "duplicate_vacancy").length;
  const duplicateSkippedByPolicy = excluded.filter((candidate) => candidate.exclusionReason === "duplicate_group_policy").length;
  const duplicateSharedLetterResponses = duplicateGroups.reduce((total, group) => total + group.pendingSharedCount, 0)
    + excluded.filter((candidate) => candidate.exclusionReason === "duplicate_shared_result_pending").length;
  return {
    collectedCandidates: state.hhQueueCandidates?.length ?? state.queueFreeze?.sourceStats.reduce((total, source) => total + source.observed, 0) ?? state.queue.length,
    uniqueVacancyIdentities: new Set(state.queue.map((vacancy) => vacancy.vacancyId)).size,
    locallyFiltered: excluded.filter((candidate) => candidate.exclusionReason === "locally_filtered").length,
    alreadyProcessed: new Set(excluded.filter((candidate) => candidate.exclusionReason === "already_processed").map((candidate) => candidate.vacancyId)).size,
    terminalBeforeAi: state.hhVacancyTerminals.filter((record) => record.terminalKind === "terminal_before_ai").length,
    duplicateGroups: duplicateGroups.length,
    duplicateVacancies: duplicateGroups.reduce((total, group) => total + group.memberVacancyIds.length, 0) + exactDuplicateCopies,
    duplicateSkippedByPolicy: exactDuplicateCopies + duplicateSkippedByPolicy,
    duplicateSharedLetterResponses,
  };
}

export function buildRuntimeTruthCollectionDiagnostics(state: RuntimeState): RuntimeTruthCollectionDiagnostics {
  const excluded = state.queueFreeze?.excludedCandidates ?? [];
  const sources = state.hhSourceCollection?.sources ?? [];
  const zeroActionableSourcesByReason = sources.reduce<Record<string, number>>((counts, source) => {
    if (source.candidates.length === 0 && source.terminalOutcome) counts[source.terminalOutcome] = (counts[source.terminalOutcome] ?? 0) + 1;
    return counts;
  }, {});
  return {
    pagesVisited: sources.reduce((total, source) => total + source.pageCount, 0),
    cardsObserved: state.hhQueueCandidates?.length ?? state.queueFreeze?.sourceStats.reduce((total, source) => total + source.observed, 0) ?? state.queue.length,
    queuedActionable: state.queue.length,
    diagnosticAlreadyApplied: excluded.filter((candidate) => candidate.actionState === "already_applied").length,
    diagnosticRejected: excluded.filter((candidate) => candidate.actionState === "discard_or_rejected").length,
    diagnosticInvited: excluded.filter((candidate) => candidate.actionState === "invited").length,
    diagnosticChatContactOnly: excluded.filter((candidate) => candidate.actionState === "chat_or_contacts_only").length,
    paginationDiscovered: sources.reduce((total, source) => total + Math.max(0, source.pageCount - 1), 0),
    emptyResultSources: sources.filter((source) => source.status === "terminal" && source.candidates.length === 0).length,
    zeroActionableSourcesByReason,
    localSourceErrors: sources.filter((source) => source.terminalOutcome === "local_source_unavailable").length,
  };
}
