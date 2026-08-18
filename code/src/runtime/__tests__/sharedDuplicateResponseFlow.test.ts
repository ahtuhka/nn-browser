import { describe, expect, it, vi } from "vitest";
import type { VacancyRef } from "../../domain/vacancy/VacancyRef";
import { hhOrdinaryResponsePath } from "../../testing/providerDomTestFixtures";
import type { RuntimeEventRecord } from "../contracts/RuntimeEventRecord";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import type { HhVacancyTerminalRecord } from "../hh-vacancy-processing/markHhVacancyTerminal";
import type { HhPort } from "../ports/HhPort";
import { createInitialRuntimeState, type RuntimeState } from "../state/RuntimeState";
import { executeEffect } from "../workflow/executeEffect";
import { planNextEffect } from "../workflow/planner";
import { reduceRuntime } from "../workflow/reducer";

const createdAt = "2026-01-01T00:00:00.000Z";

describe("shared duplicate response flow", () => {
  it("reuses representative AI artifacts for respond-to-all duplicate members instead of running DeepSeek again", async () => {
    const state = sharedDuplicateReadyState();
    const scrapeVacancy = vi.fn(async (command: Parameters<HhPort["scrapeVacancy"]>[0]) => ({
      kind: "success" as const,
      observation: {
        observationName: "ordinary_response_path_present" as const,
        responseAvailable: true,
        ordinaryResponsePath: hhOrdinaryResponsePath(command.vacancy.vacancyId),
        hasNativeTest: false,
        pageSurface: "ordinary_vacancy" as const,
        responseState: "ordinary_response_path_present",
        queueAdmission: "ai_route_eligible" as const,
        terminalReason: null,
        diagnostics: [],
        vacancy: {
          vacancyId: command.vacancy.vacancyId,
          sourceId: command.vacancy.sourceId,
          url: command.vacancy.url,
          title: command.vacancy.title ?? null,
          company: command.vacancy.company,
          descriptionText: "Same employer role in another location.",
          observedAt: "2026-01-01T00:00:10.000Z",
        },
      },
      diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" as const },
    }));
    const hh = { scrapeVacancy } as unknown as HhPort;

    expect(planNextEffect(state)).toEqual({ type: "START_HH_VACANCY_UNIT" });

    const startEvent = await executeEffect(state, { type: "START_HH_VACANCY_UNIT" }, { hh, ai: {} as never });
    expect(startEvent).toMatchObject({
      type: RUNTIME_EVENT_TYPES.hhVacancyUnitStarted,
      payload: {
        vacancyId: "101",
        sharedDuplicateArtifact: {
          representativeVacancyId: "100",
          coverLetterText: "Shared cover letter",
          selectedResumeId: "resume-sales",
        },
      },
    });

    const afterStart = reduceWithEvent(state, startEvent);
    expect(afterStart.vacancyUnitState).toBe("duplicate_shared_letter_member");
    expect(afterStart.stage1).toMatchObject({ route: "ROUTE_GOOD" });
    expect(afterStart.stage2PlanningText).toBe("Representative response plan");
    expect(afterStart.stage2SelectedResumeId).toBe("resume-sales");
    expect(afterStart.coverLetterText).toBe("Shared cover letter");
    expect(planNextEffect(afterStart)).toEqual({ type: "HH_SCRAPE_VACANCY" });

    const scrapeEvent = await executeEffect(afterStart, { type: "HH_SCRAPE_VACANCY" }, { hh, ai: {} as never });
    expect(scrapeVacancy).toHaveBeenCalledWith(expect.objectContaining({ vacancy: expect.objectContaining({ vacancyId: "101" }) }));

    const afterScrape = reduceWithEvent(afterStart, scrapeEvent);
    expect(afterScrape.vacancyUnitState).toBe("duplicate_shared_letter_member");
    expect(planNextEffect(afterScrape)).toEqual({ type: "CREATE_PLANNED_HH_RESPONSE_ACTION" });

    const actionEvent = await executeEffect(afterScrape, { type: "CREATE_PLANNED_HH_RESPONSE_ACTION" }, { hh, ai: {} as never });
    expect(actionEvent).toMatchObject({
      type: RUNTIME_EVENT_TYPES.plannedHhResponseActionCreated,
      payload: {
        action: {
          vacancyId: "101",
          coverLetterText: "Shared cover letter",
          selectedResumeId: "resume-sales",
          duplicateGroupId: "hh_duplicate_100",
          duplicateRepresentativeVacancyId: "100",
        },
      },
    });

    const afterAction = reduceWithEvent(afterScrape, actionEvent);
    expect(afterAction.plannedActions).toHaveLength(1);
    expect(afterAction.responseAttemptState).toBe("needs_preflight");
    expect(planNextEffect(afterAction)).toEqual({ type: "HH_SCRAPE_VACANCY" });
  });

  it("reuses safe persisted AI artifacts for the same vacancy instead of calling DeepSeek again", async () => {
    const state = priorWorkReadyState();
    const scrapeVacancy = vi.fn(async (command: Parameters<HhPort["scrapeVacancy"]>[0]) => ({
      kind: "success" as const,
      observation: {
        observationName: "ordinary_response_path_present" as const,
        responseAvailable: true,
        ordinaryResponsePath: hhOrdinaryResponsePath(command.vacancy.vacancyId),
        hasNativeTest: false,
        pageSurface: "ordinary_vacancy" as const,
        responseState: "ordinary_response_path_present",
        queueAdmission: "ai_route_eligible" as const,
        terminalReason: null,
        diagnostics: [],
        vacancy: {
          vacancyId: command.vacancy.vacancyId,
          sourceId: command.vacancy.sourceId,
          url: command.vacancy.url,
          title: command.vacancy.title ?? null,
          company: command.vacancy.company,
          descriptionText: "Same vacancy, still open.",
          observedAt: "2026-01-01T00:00:10.000Z",
        },
      },
      diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" as const },
    }));
    const hh = { scrapeVacancy } as unknown as HhPort;

    const startEvent = await executeEffect(state, { type: "START_HH_VACANCY_UNIT" }, { hh, ai: {} as never });
    expect(startEvent).toMatchObject({
      type: RUNTIME_EVENT_TYPES.hhVacancyUnitStarted,
      payload: { priorWorkArtifact: { sourceEvaluationId: "evaluation-700", coverLetterText: "Persisted cover letter" } },
    });

    const afterStart = reduceWithEvent(state, startEvent);
    expect(afterStart.stage1).toMatchObject({ route: "ROUTE_GOOD" });
    expect(afterStart.stage2PlanningText).toBe("Persisted plan");
    expect(afterStart.coverLetterText).toBe("Persisted cover letter");

    const scrapeEvent = await executeEffect(afterStart, { type: "HH_SCRAPE_VACANCY" }, { hh, ai: {} as never });
    const afterScrape = reduceWithEvent(afterStart, scrapeEvent);
    expect(planNextEffect(afterScrape)).toEqual({ type: "CREATE_PLANNED_HH_RESPONSE_ACTION" });
    expect(afterScrape.events.some((item) => item.type === RUNTIME_EVENT_TYPES.aiStage1Accepted)).toBe(false);
  });

  it("reuses persisted AI artifacts across sessions when the stable profile revision is unchanged", async () => {
    const state = priorWorkReadyState();
    state.sessionSnapshot!.candidateProfile = {
      candidateProfileId: "candidate_profile_v1_stable",
      searchStrategy: "B2B sales leadership roles",
      marketOffer: "Sales systems",
      desiredPrice: "300k",
      stopFactors: "Gambling",
      contacts: "candidate@example.com",
      coverLetterStylePreferences: null,
      updatedAt: "2026-07-13T12:00:00.000Z",
    };
    state.sessionSnapshot!.priorVacancyWork![0] = {
      ...state.sessionSnapshot!.priorVacancyWork![0]!,
      candidateProfileId: "candidate_profile_v1_stable",
    };

    const startEvent = await executeEffect(state, { type: "START_HH_VACANCY_UNIT" }, { hh: {} as HhPort, ai: {} as never });

    expect(startEvent.payload.priorWorkArtifact).toMatchObject({ sourceEvaluationId: "evaluation-700", coverLetterText: "Persisted cover letter" });
  });

  it("continues Stage 2 from persisted Stage 1 provenance without failing chronology", async () => {
    const state = priorWorkReadyState();
    state.sessionSnapshot!.priorVacancyWork![0] = {
      ...state.sessionSnapshot!.priorVacancyWork![0]!,
      artifacts: {
        route: "ROUTE_GOOD",
        fitCapsule: { match: "Strong sales fit" },
      },
    };

    const startEvent = await executeEffect(state, { type: "START_HH_VACANCY_UNIT" }, { hh: {} as HhPort, ai: {} as never });
    const afterStart = reduceWithEvent(state, startEvent);
    const afterObservation = reduceWithEvent(afterStart, event(afterStart, RUNTIME_EVENT_TYPES.vacancyObservationReady, 5, {
      vacancyId: "700",
      vacancy: observedVacancy("700"),
      vacancyObservation: { observationName: "ordinary_response_path_present", vacancy: observedVacancy("700") },
      decision: { kind: "ai_ready" },
    }));
    const afterStage2 = reduceWithEvent(afterObservation, event(afterObservation, RUNTIME_EVENT_TYPES.aiStage2Accepted, 6, {
      vacancyId: "700",
      planningText: "Fresh response plan",
      selectedResumeId: "resume-sales",
    }));

    expect(afterStage2.hhConveyorViolation).toBeUndefined();
    expect(afterStage2.stage2PlanningText).toBe("Fresh response plan");
  });

  it("continues Stage 3 from persisted Stage 2 provenance without rerunning Stage 2", async () => {
    const state = priorWorkReadyState();
    state.sessionSnapshot!.priorVacancyWork![0] = {
      ...state.sessionSnapshot!.priorVacancyWork![0]!,
      artifacts: {
        route: "ROUTE_GOOD",
        fitCapsule: { match: "Strong sales fit" },
        stage2PlanningText: "Persisted response plan",
        selectedResumeId: "resume-sales",
      },
    };

    const startEvent = await executeEffect(state, { type: "START_HH_VACANCY_UNIT" }, { hh: {} as HhPort, ai: {} as never });
    const afterStart = reduceWithEvent(state, startEvent);
    const afterObservation = reduceWithEvent(afterStart, event(afterStart, RUNTIME_EVENT_TYPES.vacancyObservationReady, 5, {
      vacancyId: "700",
      vacancy: observedVacancy("700"),
      vacancyObservation: { observationName: "ordinary_response_path_present", vacancy: observedVacancy("700") },
      decision: { kind: "ai_ready" },
    }));
    const afterStage3 = reduceWithEvent(afterObservation, event(afterObservation, RUNTIME_EVENT_TYPES.aiStage3Accepted, 6, {
      vacancyId: "700",
      coverLetterText: "Fresh cover letter",
    }));

    expect(afterStage3.hhConveyorViolation).toBeUndefined();
    expect(afterStage3.coverLetterText).toBe("Fresh cover letter");
  });

  it.each([
    ["candidate profile", (state: RuntimeState): RuntimeState => ({
      ...state,
      sessionSnapshot: {
        ...state.sessionSnapshot!,
        candidateProfile: {
          candidateProfileId: "candidate-owner",
          searchStrategy: "Updated target roles",
          marketOffer: "Updated experience",
          desiredPrice: "300k",
          stopFactors: "Gambling",
          contacts: "candidate@example.com",
          coverLetterStylePreferences: null,
          updatedAt: "2026-01-01T00:01:00.000Z",
        },
      },
    })],
    ["candidate knowledge", (state: RuntimeState): RuntimeState => ({
      ...state,
      sessionSnapshot: {
        ...state.sessionSnapshot!,
        confirmedCandidateFacts: [{
          schemaVersion: 2,
          factId: "knowledge-new",
          scope: "candidate_owner",
          question: "Are you available to relocate?",
          answer: "Yes",
          provenance: { authoredBy: "candidate", stability: "stable", confirmedAt: "2026-01-01T00:01:00.000Z" },
          updatedAt: "2026-01-01T00:01:00.000Z",
        }],
      },
    })],
  ])("does not reuse stale persisted AI artifacts after %s changes", async (_kind, update) => {
    const state = update(priorWorkReadyState());

    const startEvent = await executeEffect(state, { type: "START_HH_VACANCY_UNIT" }, { hh: {} as HhPort, ai: {} as never });

    expect(startEvent.type).toBe(RUNTIME_EVENT_TYPES.hhVacancyUnitStarted);
    expect(startEvent.payload.priorWorkArtifact).toBeUndefined();
    const afterStart = reduceWithEvent(state, startEvent);
    expect(afterStart.stage1).toBeUndefined();
    expect(afterStart.coverLetterText).toBeUndefined();
  });
});

function priorWorkReadyState(): RuntimeState {
  const base = createInitialRuntimeState("session_prior_work_flow", createdAt);
  const vacancy: VacancyRef = {
    vacancyId: "700",
    sourceId: "source_prior",
    sourceAttributionKey: "source_prior:700",
    url: "https://hh.ru/vacancy/700",
    title: "Sales Lead",
    company: "Acme",
    employerId: "42",
  };
  return {
    ...base,
    mode: "collect_plus_process_plus_respond",
    externalAiConsentAccepted: true,
    candidateProfileContextAccepted: true,
    sourceBatch: { sourceBatchId: "source_batch_prior", sources: [], createdAt },
    hhSourceCollection: { status: "completed", sourceCursor: 0, sources: [], startedAt: createdAt, completedAt: createdAt },
    queueFreeze: {
      queueFreezeId: "queue_freeze_prior",
      frozenAt: createdAt,
      sourceBatchId: "source_batch_prior",
      frozen: true,
      queue: [vacancy],
      excludedCandidates: [],
      sourceStats: [],
      sourceAttributionRefsByVacancyId: [],
      duplicateGroups: [],
    },
    queue: [vacancy],
    sessionSnapshot: {
      sessionSnapshotId: "snapshot-prior",
      sessionId: base.sessionId,
      mode: "collect_plus_process_plus_respond",
      sessionPlan: { planId: "plan-prior", name: "Plan", sources: [], createdAt, updatedAt: createdAt, launchKind: "current_context", validationSummary: {}, sourceStats: {} },
      priorVacancyWork: [{
        schemaVersion: 1,
        vacancyId: "700",
        disposition: "retryable",
        recordedAt: createdAt,
        sourceEvaluationId: "evaluation-700",
        artifacts: {
          route: "ROUTE_GOOD",
          fitCapsule: { match: "Strong sales fit" },
          stage2PlanningText: "Persisted plan",
          coverLetterText: "Persisted cover letter",
          selectedResumeId: "resume-sales",
        },
      }],
      createdAt,
      sourceOfTruthEventSeq: 1,
      aiDataTransferConsentAccepted: true,
      finalSelectedSettingsPreviewAccepted: true,
    },
    events: [
      event(base, RUNTIME_EVENT_TYPES.hhSourceCollectionCompleted, 1),
      event(base, RUNTIME_EVENT_TYPES.hhQueueFreezeStarted, 2),
      event(base, RUNTIME_EVENT_TYPES.hhQueueFreezeCompleted, 3),
    ],
  };
}

function sharedDuplicateReadyState(): RuntimeState {
  const base = createInitialRuntimeState("session_shared_duplicate_flow", createdAt);
  const representative: VacancyRef = {
    vacancyId: "100",
    sourceId: "source_duplicates",
    sourceAttributionKey: "source_duplicates:100",
    url: "https://hh.ru/vacancy/100",
    title: "Sales Lead",
    company: "Acme",
    duplicatePolicyRole: "representative",
    duplicateGroupId: "hh_duplicate_100",
  };
  const sharedMember: VacancyRef = {
    vacancyId: "101",
    sourceId: "source_duplicates",
    sourceAttributionKey: "source_duplicates:101",
    url: "https://hh.ru/vacancy/101",
    title: "Sales Lead",
    company: "Acme",
    duplicatePolicyRole: "shared_letter_member",
    duplicateGroupId: "hh_duplicate_100",
    duplicateRepresentativeVacancyId: "100",
  };
  return {
    ...base,
    mode: "collect_plus_process_plus_respond",
    externalAiConsentAccepted: true,
    sourceBatch: { sourceBatchId: "source_batch_duplicates", sources: [], createdAt },
    hhSourceCollection: { status: "completed", sourceCursor: 0, sources: [], startedAt: createdAt, completedAt: createdAt },
    queueFreeze: {
      queueFreezeId: "queue_freeze_duplicates",
      frozenAt: createdAt,
      sourceBatchId: "source_batch_duplicates",
      frozen: true,
      queue: [representative, sharedMember],
      excludedCandidates: [],
      sourceStats: [],
      sourceAttributionRefsByVacancyId: [],
      duplicateGroups: [{
        duplicateGroupId: "hh_duplicate_100",
        duplicateKeyEvidence: "id:42 + sales lead + locations:moscow|kazan",
        representativeVacancyId: "100",
        memberVacancyIds: ["100", "101"],
        policy: "respond_to_all_duplicate_locations",
        excludedCount: 0,
        copiedCount: 0,
        pendingSharedCount: 1,
      }],
    },
    queue: [representative, sharedMember],
    queueCursor: 0,
    hhVacancyTerminals: [representativeTerminal(base.sessionId)],
    events: [
      event(base, RUNTIME_EVENT_TYPES.hhSourceCollectionCompleted, 1),
      event(base, RUNTIME_EVENT_TYPES.hhQueueFreezeStarted, 2),
      event(base, RUNTIME_EVENT_TYPES.hhQueueFreezeCompleted, 3),
    ],
  };
}

function representativeTerminal(sessionId: string): HhVacancyTerminalRecord {
  return {
    terminalRecordId: "terminal_100",
    sessionId,
    vacancyId: "100",
    terminalKind: "sent_confirmed",
    reasonCode: "sent_clean",
    recordedAt: createdAt,
    evidenceRefs: ["response_100"],
    route: "ROUTE_GOOD",
    fitCapsule: { role: "Sales leadership role.", match: "Candidate matches sales leadership.", mismatch: "No major mismatch is visible." },
    coverLetterText: "Shared cover letter",
    stage2PlanningText: "Representative response plan",
    selectedResumeId: "resume-sales",
    duplicateGroupId: "hh_duplicate_100",
  };
}

function observedVacancy(vacancyId: string) {
  return {
    vacancyId,
    sourceId: "source_prior",
    url: `https://hh.ru/vacancy/${vacancyId}`,
    title: "Sales Lead",
    company: "Acme",
    descriptionText: "Same vacancy, still open.",
    observedAt: "2026-01-01T00:00:10.000Z",
  };
}

function reduceWithEvent(state: RuntimeState, eventRecord: RuntimeEventRecord): RuntimeState {
  return reduceRuntime({ ...state, events: [...state.events, eventRecord] }, eventRecord);
}

function event(state: RuntimeState, type: string, eventSeq: number, payload: Record<string, unknown> = {}): RuntimeEventRecord {
  return {
    eventId: `${type}_${eventSeq}`,
    eventSeq,
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    type,
    occurredAt: createdAt,
    payload,
  };
}
