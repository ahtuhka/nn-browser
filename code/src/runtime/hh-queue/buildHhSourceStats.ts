import type { VacancyRef } from "../../domain/vacancy/VacancyRef";
import type { HhSourceQueueStats, PreAiHhQueueExcludedCandidate, RuntimeHhQueueCandidate } from "./freezeHhVacancyQueue";

export function buildHhSourceStats(
  candidates: readonly RuntimeHhQueueCandidate[],
  queue: readonly VacancyRef[],
  excluded: readonly PreAiHhQueueExcludedCandidate[],
): HhSourceQueueStats[] {
  const ids = [...new Set(candidates.map((candidate) => candidate.sourceId))].sort();
  return ids.map((sourceId) => {
    const sourceCandidates = candidates.filter((candidate) => candidate.sourceId === sourceId);
    return {
      sourceId,
      observed: sourceCandidates.length,
      frozen: queue.filter((item) => item.sourceId === sourceId).length,
      excluded: excluded.filter((candidate) => candidate.sourceId === sourceId).length,
      diagnosticOnly: excluded.filter((candidate) => candidate.sourceId === sourceId && candidate.exclusionReason === "diagnostic_only").length,
      byActionState: Object.fromEntries([...new Set(sourceCandidates.map((candidate) => candidate.actionState ?? "unknown"))].sort().map((state) => [state, sourceCandidates.filter((candidate) => (candidate.actionState ?? "unknown") === state).length])),
    };
  });
}
