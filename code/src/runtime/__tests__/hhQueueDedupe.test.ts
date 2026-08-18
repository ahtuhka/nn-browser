import { describe, expect, it, vi } from "vitest";
import { dedupeHhVacancyCandidates, hhVacancySimilarityFingerprint } from "../hh-queue/dedupeHhVacancyCandidates";
import { freezeHhVacancyQueue, type RuntimeHhQueueCandidate } from "../hh-queue/freezeHhVacancyQueue";
import { buildRuntimeTruthCollection } from "../truth/buildRuntimeTruthCollectionSections";
import { createInitialRuntimeState } from "../state/RuntimeState";
import { buildResultsProjection } from "../results/buildResultsProjection";
import { executeEffect } from "../workflow/executeEffect";

describe("HH queue duplicate policy", () => {
  it("collapses exact duplicate vacancy identities before AI eligibility", () => {
    const result = dedupeHhVacancyCandidates([
      candidate("100", { title: "Sales Lead", company: "Acme" }),
      candidate("100", { title: "Sales Lead", company: "Acme" }),
    ], "one_representative_per_duplicate_group");

    expect(result.accepted.map((item) => item.vacancyId)).toEqual(["100"]);
    expect(result.excluded).toMatchObject([{ vacancyId: "100", exclusionReason: "duplicate_vacancy" }]);
  });

  it("groups same employer/title duplicates even when hh search cards omit address", () => {
    const result = dedupeHhVacancyCandidates([
      candidate("100", { title: "Sales Lead", company: "Acme", employerId: "42", address: null }),
      candidate("101", { title: "Sales Lead", company: "Acme", employerId: "42", address: null }),
      candidate("102", { title: "Sales Lead", company: "Other", employerId: "77", address: null }),
    ], "one_representative_per_duplicate_group");

    expect(result.accepted.map((item) => item.vacancyId)).toEqual(["100", "102"]);
    expect(result.excluded).toMatchObject([{ vacancyId: "101", exclusionReason: "duplicate_group_policy", duplicateGroupId: "hh_duplicate_100" }]);
    expect(result.duplicateGroups).toMatchObject([{
      representativeVacancyId: "100",
      memberVacancyIds: ["100", "101"],
      excludedCount: 1,
      policy: "one_representative_per_duplicate_group",
    }]);
    expect(result.duplicateGroups[0]?.duplicateKeyEvidence).toContain("locations:unknown");
  });

  it("groups hh duplicate roles when title order or visible city suffix differs", () => {
    const result = dedupeHhVacancyCandidates([
      candidate("100", { title: "Sales Lead / Руководитель отдела продаж в Москве", company: "Acme", employerId: "42", address: "Москва" }),
      candidate("101", { title: "Руководитель отдела продаж / Sales Lead в Санкт-Петербурге", company: "Acme", employerId: "42", address: "Санкт-Петербург" }),
      candidate("102", { title: "Sales Lead / Руководитель отдела продаж", company: "Other", employerId: "77", address: "Москва" }),
    ], "one_representative_per_duplicate_group");

    expect(result.accepted.map((item) => item.vacancyId)).toEqual(["100", "102"]);
    expect(result.excluded).toMatchObject([{ vacancyId: "101", exclusionReason: "duplicate_group_policy", duplicateGroupId: "hh_duplicate_100" }]);
    expect(result.duplicateGroups).toMatchObject([{
      representativeVacancyId: "100",
      memberVacancyIds: ["100", "101"],
      excludedCount: 1,
    }]);
  });

  it("projects duplicate group member counts for cockpit counters", () => {
    const state = createInitialRuntimeState("session_dedupe_projection", "2026-01-01T00:00:00.000Z");
    const queueFreeze = freezeHhVacancyQueue({
      sessionId: state.sessionId,
      frozenAt: "2026-01-01T00:00:00.000Z",
      candidates: [
        candidate("100", { title: "Sales Lead", company: "Acme", employerId: "42" }),
        candidate("101", { title: "Sales Lead", company: "Acme", employerId: "42" }),
      ],
      duplicateResponsePolicy: "one_representative_per_duplicate_group",
    });

    const collection = buildRuntimeTruthCollection({ ...state, queueFreeze, queue: [...queueFreeze.queue], hhQueueCandidates: queueFreeze.queue.map((vacancy) => candidate(vacancy.vacancyId)) });

    expect(collection.duplicateGroups).toBe(1);
    expect(collection.duplicateVacancies).toBe(2);
    expect(collection.duplicateSkippedByPolicy).toBe(1);
  });

  it("counts exact duplicate copies as duplicate skips without creating another canonical result row", () => {
    const state = createInitialRuntimeState("session_exact_dedupe_projection", "2026-01-01T00:00:00.000Z");
    const queueFreeze = freezeHhVacancyQueue({
      sessionId: state.sessionId,
      frozenAt: "2026-01-01T00:00:00.000Z",
      candidates: [
        candidate("100", { title: "Sales Lead", company: "Acme", employerId: "42" }),
        candidate("100", { title: "Sales Lead", company: "Acme", employerId: "42", sourceAttributionKey: "source_1:100:copy" }),
      ],
      duplicateResponsePolicy: "one_representative_per_duplicate_group",
    });

    const projectedState = { ...state, queueFreeze, queue: [...queueFreeze.queue], hhQueueCandidates: queueFreeze.queue.map((vacancy) => candidate(vacancy.vacancyId)) };
    const collection = buildRuntimeTruthCollection(projectedState);
    const rows = buildResultsProjection(projectedState);

    expect(collection.duplicateGroups).toBe(0);
    expect(collection.duplicateVacancies).toBe(1);
    expect(collection.duplicateSkippedByPolicy).toBe(1);
    expect(rows).toEqual([]);
  });

  it("keeps skipped near-duplicate vacancies visible in results projection", () => {
    const state = createInitialRuntimeState("session_near_dedupe_results", "2026-01-01T00:00:00.000Z");
    const queueFreeze = freezeHhVacancyQueue({
      sessionId: state.sessionId,
      frozenAt: "2026-01-01T00:00:00.000Z",
      candidates: [
        candidate("100", { title: "Sales Lead", company: "Acme", employerId: "42" }),
        candidate("101", { title: "Sales Lead", company: "Acme", employerId: "42", address: "Kazan" }),
      ],
      duplicateResponsePolicy: "one_representative_per_duplicate_group",
    });

    const rows = buildResultsProjection({ ...state, queueFreeze, queue: [...queueFreeze.queue], hhQueueCandidates: queueFreeze.queue.map((vacancy) => candidate(vacancy.vacancyId)) });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      vacancy_id: "101",
      analysis_status: "skipped",
      duplicate_policy_result: "skipped",
      response_status: "not_sent",
      display_reason_code: "duplicate_skipped",
    });
  });

  it("keeps respond-to-all duplicate members in the queue as shared-letter response units", () => {
    const state = createInitialRuntimeState("session_shared_duplicate_results", "2026-01-01T00:00:00.000Z");
    const queueFreeze = freezeHhVacancyQueue({
      sessionId: state.sessionId,
      frozenAt: "2026-01-01T00:00:00.000Z",
      candidates: [
        candidate("100", { title: "Sales Lead", company: "Acme", employerId: "42", address: "Moscow" }),
        candidate("101", { title: "Sales Lead", company: "Acme", employerId: "42", address: "Kazan" }),
      ],
      duplicateResponsePolicy: "respond_to_all_duplicate_locations",
    });

    const projectedState = { ...state, queueFreeze, queue: [...queueFreeze.queue], hhQueueCandidates: queueFreeze.queue.map((vacancy) => candidate(vacancy.vacancyId)) };
    const collection = buildRuntimeTruthCollection(projectedState);
    const rows = buildResultsProjection(projectedState);

    expect(queueFreeze.queue.map((item) => item.vacancyId)).toEqual(["100", "101"]);
    expect(queueFreeze.excludedCandidates).toEqual([]);
    expect(queueFreeze.queue[0]).toMatchObject({ vacancyId: "100", duplicatePolicyRole: "representative", duplicateGroupId: "hh_duplicate_100" });
    expect(queueFreeze.queue[1]).toMatchObject({
      vacancyId: "101",
      duplicatePolicyRole: "shared_letter_member",
      duplicateGroupId: "hh_duplicate_100",
      duplicateRepresentativeVacancyId: "100",
    });
    expect(queueFreeze.duplicateGroups).toMatchObject([{ representativeVacancyId: "100", pendingSharedCount: 1, excludedCount: 0 }]);
    expect(collection.duplicateSkippedByPolicy).toBe(0);
    expect(collection.duplicateSharedLetterResponses).toBe(1);
    expect(rows).toEqual([]);
  });

  it("keeps locally filtered pre-AI vacancies visible in results projection", () => {
    const state = createInitialRuntimeState("session_local_filter_results", "2026-01-01T00:00:00.000Z");
    const queueFreeze = freezeHhVacancyQueue({
      sessionId: state.sessionId,
      frozenAt: "2026-01-01T00:00:00.000Z",
      candidates: [
        candidate("100", { title: "Remote Sales Lead", company: "Acme" }),
        candidate("200", { title: "Office-only Sales Lead", company: "Blocked Office Ltd", descriptionText: "Office-only role in another city." }),
      ],
      savedFilterSettings: {
        unwantedEmployerRules: { mode: "simple", employerIdRules: [], employerNameTokenRules: [], booleanQuery: "" },
        unwantedKeywordRules: ["office-only"],
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    });

    const projectedState = { ...state, queueFreeze, queue: [...queueFreeze.queue], hhQueueCandidates: queueFreeze.queue.map((vacancy) => candidate(vacancy.vacancyId)) };
    const collection = buildRuntimeTruthCollection(projectedState);
    const rows = buildResultsProjection(projectedState);

    expect(collection.locallyFiltered).toBe(1);
    expect(rows.map((row) => row.vacancy_id)).toEqual(["200"]);
    expect(rows[0]).toMatchObject({
      vacancy_id: "200",
      analysis_status: "skipped",
      ai_terminal_reason: "locally_filtered",
      response_status: "not_sent",
      display_reason_code: "local_filter_excluded",
      local_filter_reason: "Локальный фильтр: запрещенная фраза \"office-only\" в названии",
      cover_letter_presence: "not_required",
    });
  });

  it("ignores wildcard-only local keyword filters instead of excluding the whole queue", () => {
    const queueFreeze = freezeHhVacancyQueue({
      sessionId: "session_wildcard_filter",
      frozenAt: "2026-01-01T00:00:00.000Z",
      candidates: [
        candidate("100", { title: "Remote Sales Lead", company: "Acme" }),
        candidate("200", { title: "Product Sales Lead", company: "Example" }),
      ],
      savedFilterSettings: {
        unwantedEmployerRules: { mode: "simple", employerIdRules: [], employerNameTokenRules: [], booleanQuery: "" },
        unwantedKeywordRules: ["*", "**", " * "],
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    });

    expect(queueFreeze.queue.map((item) => item.vacancyId)).toEqual(["100", "200"]);
    expect(queueFreeze.excludedCandidates).toEqual([]);
  });

  it("excludes vacancies already settled in persistent CRM history before AI", () => {
    const state = createInitialRuntimeState("session_processed_history", "2026-01-01T00:00:00.000Z");
    const queueFreeze = freezeHhVacancyQueue({
      sessionId: state.sessionId,
      frozenAt: "2026-01-01T00:00:00.000Z",
      candidates: [candidate("100"), candidate("200"), candidate("100", { sourceAttributionKey: "source_2:100" })],
      previouslyProcessedVacancyIds: ["100"],
    });

    const collection = buildRuntimeTruthCollection({ ...state, queueFreeze, queue: [...queueFreeze.queue], hhQueueCandidates: [candidate("100"), candidate("200")] });

    expect(queueFreeze.queue.map((item) => item.vacancyId)).toEqual(["200"]);
    expect(queueFreeze.excludedCandidates.filter((item) => item.exclusionReason === "already_processed").map((item) => item.vacancyId)).toEqual(["100", "100"]);
    expect(collection.alreadyProcessed).toBe(1);
  });

  it("loads only collected candidate history at queue freeze", async () => {
    const base = createInitialRuntimeState("session_indexed_prior_work", "2026-01-01T00:00:00.000Z");
    const candidates = [candidate("100"), candidate("200")];
    const readForCandidates = vi.fn(async () => [{
      schemaVersion: 1 as const,
      vacancyId: "100",
      disposition: "completed" as const,
      recordedAt: "2025-12-31T00:00:00.000Z",
      sourceEvaluationId: "evaluation-100",
    }]);
    const state = {
      ...base,
      hhQueueCandidates: candidates,
      sessionSnapshot: {
        hhSpaceId: "hh-1",
        hhSubjectKey: `hh_subject_v2_${"a".repeat(64)}`,
        confirmedCandidateFacts: [],
      } as unknown as NonNullable<typeof base.sessionSnapshot>,
      events: ["HH_SOURCE_COLLECTION_COMPLETED", "QUEUE_FREEZE_STARTED"].map((type, index) => ({
        eventId: `event-${index}`,
        sessionId: base.sessionId,
        correlationId: base.correlationId,
        type,
        occurredAt: "2026-01-01T00:00:00.000Z",
        payload: {},
      })),
    };

    const frozen = await executeEffect(state, { type: "FREEZE_HH_QUEUE" }, {
      hh: {} as never,
      ai: {} as never,
      candidatePriorWork: { readForCandidates },
    });
    const snapshot = frozen.payload.snapshot as ReturnType<typeof freezeHhVacancyQueue>;

    expect(readForCandidates).toHaveBeenCalledWith(expect.objectContaining({ vacancyIds: ["100", "200"] }));
    expect(snapshot.queue.map((item) => item.vacancyId)).toEqual(["200"]);
    expect(snapshot.priorVacancyWork).toMatchObject([{ vacancyId: "100", disposition: "completed" }]);
  });

  it("does not count uncertain or manual prior work as already processed", () => {
    const state = createInitialRuntimeState("session_prior_work_counters", "2026-01-01T00:00:00.000Z");
    const queueFreeze = freezeHhVacancyQueue({
      sessionId: state.sessionId,
      frozenAt: "2026-01-01T00:00:00.000Z",
      candidates: [candidate("100"), candidate("200"), candidate("300")],
      priorVacancyWork: [
        { schemaVersion: 1, vacancyId: "100", disposition: "completed", recordedAt: "2025-12-31T00:00:00.000Z", sourceEvaluationId: "evaluation-100" },
        { schemaVersion: 1, vacancyId: "200", disposition: "mutation_uncertain", recordedAt: "2025-12-31T00:00:00.000Z", sourceEvaluationId: "evaluation-200" },
        { schemaVersion: 1, vacancyId: "300", disposition: "manual_action", recordedAt: "2025-12-31T00:00:00.000Z", sourceEvaluationId: "evaluation-300" },
      ],
    });

    const collection = buildRuntimeTruthCollection({ ...state, queueFreeze, queue: [...queueFreeze.queue] });

    expect(queueFreeze.excludedCandidates.map((item) => item.exclusionReason)).toEqual(["already_processed", "prior_mutation_uncertain", "prior_manual_action"]);
    expect(collection.alreadyProcessed).toBe(1);
  });

  it("excludes a cross-session near duplicate by stable role fingerprint under representative-only policy", () => {
    const prior = candidate("100", { title: "Sales Lead", company: "Acme", employerId: "42" });
    const fingerprint = hhVacancySimilarityFingerprint(prior);
    expect(fingerprint).toBe(hhVacancySimilarityFingerprint(candidate("101", { title: "Sales Lead", company: "Acme", employerId: "42", address: "Kazan" })));

    const queueFreeze = freezeHhVacancyQueue({
      sessionId: "session_cross_run_duplicate",
      frozenAt: "2026-01-01T00:00:00.000Z",
      candidates: [
        candidate("101", { title: "Sales Lead", company: "Acme", employerId: "42", address: "Kazan" }),
        candidate("200", { title: "Product Lead", company: "Acme", employerId: "42" }),
      ],
      duplicateResponsePolicy: "one_representative_per_duplicate_group",
      priorVacancyWork: [{
        schemaVersion: 1,
        vacancyId: "100",
        vacancyFingerprint: fingerprint!,
        disposition: "completed",
        recordedAt: "2025-12-31T00:00:00.000Z",
        sourceEvaluationId: "evaluation-100",
      }],
    });

    expect(queueFreeze.queue.map((item) => item.vacancyId)).toEqual(["200"]);
    expect(queueFreeze.excludedCandidates).toMatchObject([{
      vacancyId: "101",
      exclusionReason: "already_processed",
      priorVacancyId: "100",
    }]);
  });

  it("does not collapse a new location against prior history when policy responds to every location", () => {
    const prior = candidate("100", { title: "Sales Lead", company: "Acme", employerId: "42" });
    const queueFreeze = freezeHhVacancyQueue({
      sessionId: "session_cross_run_all_locations",
      frozenAt: "2026-01-01T00:00:00.000Z",
      candidates: [candidate("101", { title: "Sales Lead", company: "Acme", employerId: "42", address: "Kazan" })],
      duplicateResponsePolicy: "respond_to_all_duplicate_locations",
      priorVacancyWork: [{
        schemaVersion: 1,
        vacancyId: "100",
        vacancyFingerprint: hhVacancySimilarityFingerprint(prior)!,
        disposition: "completed",
        recordedAt: "2025-12-31T00:00:00.000Z",
        sourceEvaluationId: "evaluation-100",
      }],
    });

    expect(queueFreeze.queue.map((item) => item.vacancyId)).toEqual(["101"]);
  });
});

function candidate(vacancyId: string, patch: Partial<RuntimeHhQueueCandidate> = {}): RuntimeHhQueueCandidate {
  return {
    sourceId: "source_1",
    sourceAttributionKey: `source_1:${vacancyId}`,
    vacancyId,
    canonicalUrl: `https://hh.ru/vacancy/${vacancyId}`,
    title: "Role",
    company: "Company",
    employerId: null,
    employerUrl: null,
    address: null,
    actionState: "ordinary_apply",
    queueAdmission: "ai_eligible",
    diagnostics: [],
    ...patch,
  };
}
