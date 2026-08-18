import type { PreAiHhQueueExcludedCandidate, RuntimeHhQueueCandidate } from "./freezeHhVacancyQueue";
import type { SavedFilterSettings } from "../../domain/source/SavedFilterSettings";
import type { DuplicateResponsePolicy, PriorVacancyWork } from "../../domain/session/SessionSnapshot";
import { matchHhSavedFilters } from "./matchHhSavedFilters";
import { hhVacancySimilarityFingerprint } from "./dedupeHhVacancyCandidates";

export function applyPreAiHhFilters(
  candidates: readonly RuntimeHhQueueCandidate[],
  settings?: SavedFilterSettings,
  previouslyProcessedVacancyIds: ReadonlySet<string> = new Set(),
  priorVacancyWork: readonly PriorVacancyWork[] = [],
  duplicateResponsePolicy: DuplicateResponsePolicy = "one_representative_per_duplicate_group",
): {
  accepted: RuntimeHhQueueCandidate[];
  excluded: PreAiHhQueueExcludedCandidate[];
} {
  const accepted: RuntimeHhQueueCandidate[] = [];
  const excluded: PreAiHhQueueExcludedCandidate[] = [];
  const priorByVacancyId = new Map(priorVacancyWork.map((item) => [item.vacancyId, item]));
  const blockingPriorByFingerprint = new Map(priorVacancyWork
    .filter((item) => item.vacancyFingerprint && (item.disposition === "completed" || item.disposition === "mutation_uncertain"))
    .map((item) => [item.vacancyFingerprint!, item]));
  for (const candidate of candidates) {
    const filterMatch = matchHhSavedFilters(candidate, settings);
    const exactPrior = priorByVacancyId.get(candidate.vacancyId);
    const fingerprintPrior = duplicateResponsePolicy === "one_representative_per_duplicate_group"
      ? blockingPriorByFingerprint.get(hhVacancySimilarityFingerprint(candidate) ?? "")
      : undefined;
    const prior = exactPrior ?? fingerprintPrior;
    if (!candidate.vacancyId || !candidate.canonicalUrl) excluded.push({ ...candidate, exclusionReason: "invalid_identity" });
    else if (candidate.queueAdmission !== "ai_eligible") excluded.push({ ...candidate, exclusionReason: "diagnostic_only" });
    else if (candidate.actionState !== "ordinary_apply") excluded.push({ ...candidate, exclusionReason: "non_apply_state" });
    else if (prior?.disposition === "completed" || previouslyProcessedVacancyIds.has(candidate.vacancyId)) excluded.push({ ...candidate, exclusionReason: "already_processed", priorVacancyId: prior?.vacancyId ?? candidate.vacancyId, priorWorkDisposition: "completed" });
    else if (prior?.disposition === "mutation_uncertain") excluded.push({ ...candidate, exclusionReason: "prior_mutation_uncertain", priorVacancyId: prior.vacancyId, priorWorkDisposition: prior.disposition });
    else if (exactPrior?.disposition === "manual_action") excluded.push({ ...candidate, exclusionReason: "prior_manual_action", priorVacancyId: exactPrior.vacancyId, priorWorkDisposition: exactPrior.disposition });
    else if (filterMatch) excluded.push({ ...candidate, exclusionReason: "locally_filtered", filterMatch });
    else accepted.push(candidate);
  }
  return { accepted, excluded };
}
