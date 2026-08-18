import type { VacancyRef } from "../../domain/vacancy/VacancyRef";
import type { SavedFilterSettings } from "../../domain/source/SavedFilterSettings";
import type { DuplicateResponsePolicy, PriorVacancyWork } from "../../domain/session/SessionSnapshot";
import type { HhFilterMatch } from "./matchHhSavedFilters";
import { applyPreAiHhFilters } from "./applyPreAiHhFilters";
import { buildHhSourceStats } from "./buildHhSourceStats";
import { dedupeHhVacancyCandidates } from "./dedupeHhVacancyCandidates";

export type RuntimeHhQueueActionState = "ordinary_apply" | "already_applied" | "discard_or_rejected" | "invited" | "chat_or_contacts_only" | "unknown";
export type RuntimeHhQueueAdmission = "ai_eligible" | "diagnostic_only";

export type RuntimeHhQueueCandidate = {
  sourceId: string;
  sourceAttributionKey: string;
  vacancyId: string;
  canonicalUrl: string;
  title?: string | null;
  company?: string | null;
  employerId?: string | null;
  employerUrl?: string | null;
  address?: string | null;
  responsibilitySnippet?: string | null;
  requirementSnippet?: string | null;
  sourcePageUrl?: string | null;
  descriptionText?: string | null;
  semanticFacts?: readonly string[];
  actionState?: RuntimeHhQueueActionState;
  queueAdmission?: RuntimeHhQueueAdmission;
  diagnostics?: readonly string[];
  duplicatePolicyRole?: "representative" | "shared_letter_member";
  duplicateGroupId?: string;
  duplicateRepresentativeVacancyId?: string;
};

export type PreAiHhQueueExclusionReason = "diagnostic_only" | "non_apply_state" | "duplicate_vacancy" | "invalid_identity" | "locally_filtered" | "already_processed" | "prior_mutation_uncertain" | "prior_manual_action" | "duplicate_group_policy" | "duplicate_shared_result_pending";
export type PreAiHhQueueExcludedCandidate = RuntimeHhQueueCandidate & { exclusionReason: PreAiHhQueueExclusionReason; filterMatch?: HhFilterMatch; duplicateGroupId?: string; priorVacancyId?: string; priorWorkDisposition?: PriorVacancyWork["disposition"] };
export type HhSourceQueueStats = { sourceId: string; observed: number; frozen: number; excluded: number; diagnosticOnly: number; byActionState: Partial<Record<RuntimeHhQueueActionState, number>> };
export type HhSourceAttributionRef = { sourceId: string; sourceAttributionKey: string };
export type HhVacancySourceAttributionRefs = { vacancyId: string; refs: readonly Readonly<HhSourceAttributionRef>[] };
export type HhDuplicateGroupRecord = {
  duplicateGroupId: string;
  duplicateKeyEvidence: string;
  representativeVacancyId: string;
  memberVacancyIds: readonly string[];
  policy: DuplicateResponsePolicy;
  excludedCount: number;
  copiedCount: number;
  pendingSharedCount: number;
};

export type HhFrozenQueueSnapshot = {
  queueFreezeId: string;
  frozenAt: string;
  sourceBatchId: string | null;
  frozen: true;
  queue: readonly Readonly<VacancyRef>[];
  excludedCandidates: readonly Readonly<PreAiHhQueueExcludedCandidate>[];
  sourceStats: readonly Readonly<HhSourceQueueStats>[];
  sourceAttributionRefsByVacancyId: readonly Readonly<HhVacancySourceAttributionRefs>[];
  duplicateGroups: readonly Readonly<HhDuplicateGroupRecord>[];
  priorVacancyWork?: readonly Readonly<PriorVacancyWork>[];
};

export function freezeHhVacancyQueue(input: {
  sessionId: string;
  sourceBatchId?: string | null;
  frozenAt: string;
  candidates: readonly RuntimeHhQueueCandidate[];
  savedFilterSettings?: SavedFilterSettings;
  duplicateResponsePolicy?: DuplicateResponsePolicy;
  previouslyProcessedVacancyIds?: readonly string[];
  priorVacancyWork?: readonly PriorVacancyWork[];
}): HhFrozenQueueSnapshot {
  const duplicateResponsePolicy = input.duplicateResponsePolicy ?? "one_representative_per_duplicate_group";
  const filtered = applyPreAiHhFilters(input.candidates, input.savedFilterSettings, new Set(input.previouslyProcessedVacancyIds ?? []), input.priorVacancyWork ?? [], duplicateResponsePolicy);
  const deduped = dedupeHhVacancyCandidates(filtered.accepted, duplicateResponsePolicy);
  const excluded = [...filtered.excluded, ...deduped.excluded];
  const queue = deduped.accepted.map((candidate): VacancyRef => ({
    vacancyId: candidate.vacancyId,
    sourceId: candidate.sourceId,
    sourceAttributionKey: candidate.sourceAttributionKey,
    url: candidate.canonicalUrl,
    title: candidate.title ?? undefined,
    company: candidate.company ?? undefined,
    employerId: candidate.employerId ?? undefined,
    employerUrl: candidate.employerUrl ?? undefined,
    duplicatePolicyRole: candidate.duplicatePolicyRole,
    duplicateGroupId: candidate.duplicateGroupId,
    duplicateRepresentativeVacancyId: candidate.duplicateRepresentativeVacancyId,
  }));
  return deepFreeze({
    queueFreezeId: `queue_freeze_${input.sessionId}_${input.frozenAt.replace(/[-:.]/g, "")}`,
    frozenAt: input.frozenAt,
    sourceBatchId: input.sourceBatchId ?? null,
    frozen: true,
    queue,
    excludedCandidates: excluded,
    sourceStats: buildHhSourceStats(input.candidates, queue, excluded),
    sourceAttributionRefsByVacancyId: buildSourceAttributionRefs(input.candidates),
    duplicateGroups: deduped.duplicateGroups,
    priorVacancyWork: input.priorVacancyWork ? [...input.priorVacancyWork] : undefined,
  });
}

function deepFreeze<T extends object>(value: T): Readonly<T> {
  for (const item of Object.values(value)) {
    if (Array.isArray(item)) item.forEach((child) => {
      if (typeof child === "object" && child !== null) {
        Object.values(child).forEach((nested) => {
          if (Array.isArray(nested)) {
            nested.forEach((entry) => typeof entry === "object" && entry !== null ? Object.freeze(entry) : entry);
            Object.freeze(nested);
          }
        });
        Object.freeze(child);
      }
    });
    if (Array.isArray(item)) Object.freeze(item);
  }
  return Object.freeze(value);
}

function buildSourceAttributionRefs(candidates: readonly RuntimeHhQueueCandidate[]): HhVacancySourceAttributionRefs[] {
  const byVacancy = new Map<string, Map<string, HhSourceAttributionRef>>();
  for (const candidate of candidates) {
    if (!candidate.vacancyId) continue;
    const refs = byVacancy.get(candidate.vacancyId) ?? new Map<string, HhSourceAttributionRef>();
    refs.set(`${candidate.sourceId}\0${candidate.sourceAttributionKey}`, { sourceId: candidate.sourceId, sourceAttributionKey: candidate.sourceAttributionKey });
    byVacancy.set(candidate.vacancyId, refs);
  }
  return [...byVacancy.entries()].map(([vacancyId, refs]) => ({ vacancyId, refs: [...refs.values()] })).sort((a, b) => a.vacancyId.localeCompare(b.vacancyId));
}
