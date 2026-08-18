import { describe, expect, it, vi } from "vitest";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import type { RuntimeEventRecord } from "../contracts/RuntimeEventRecord";
import type { HhPort } from "../ports/HhPort";
import { createInitialRuntimeState, type RuntimeState } from "../state/RuntimeState";
import type { ResponseGateRecord } from "../response-safety/ResponseGateRecord";
import { executeEffect } from "../workflow/executeEffect";
import { planNextEffect } from "../workflow/planner";
import { reduceRuntime } from "../workflow/reducer";
import { buildJournalProjection } from "../journal/buildJournalProjection";
import { hhOrdinaryResponsePath } from "../../testing/providerDomTestFixtures";
import { setCapabilityFlag } from "../capability/capabilityFlags";
import { RED_GATE_CATALOG } from "../acceptance/redGateCatalog";
import type { AcceptanceEvidenceIndexRecord } from "../artifacts/AcceptanceEvidenceIndex";
import { buildAmbiguousAfterClickResponseLedgerRecord, countRolling24hResponses } from "../ledgers/ResponseLedger";

const createdAt = "2026-01-01T00:00:00.000Z";

describe("response submit runtime boundary", () => {
  it("blocks the full hh response flow before an explicit response safety gate", async () => {
    const state = needsResponseRefreshState();
    const executeResponseFlow = vi.fn();
    const hh = { executeResponseFlow } as unknown as HhPort;

    const event = await executeEffect(state, { type: "HH_EXECUTE_RESPONSE_FLOW" }, { hh, ai: {} as never });

    expect(executeResponseFlow).not.toHaveBeenCalled();
    expect(event).toMatchObject({
      type: RUNTIME_EVENT_TYPES.runtimeBlocked,
      payload: { reason: "response_flow_out_of_order" },
    });
  });

  it("refreshes the hh vacancy after Stage 3 before reading the response surface for native tests", async () => {
    const state = needsResponseRefreshState();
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
        vacancy: { vacancyId: command.vacancy.vacancyId, sourceId: command.vacancy.sourceId, url: command.vacancy.url, title: command.vacancy.title ?? null, descriptionText: "Fresh response-time text", observedAt: "2026-01-01T00:00:10.000Z" },
      },
      diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" as const },
    }));
    const hh = { scrapeVacancy } as unknown as HhPort;

    expect(planNextEffect(state)).toEqual({ type: "HH_SCRAPE_VACANCY" });

    const refreshEvent = await executeEffect(state, { type: "HH_SCRAPE_VACANCY" }, { hh, ai: {} as never });
    expect(scrapeVacancy).toHaveBeenCalledWith(expect.objectContaining({ operationId: "op_scrape_response_preflight_refresh" }));
    expect(refreshEvent).toMatchObject({
      type: RUNTIME_EVENT_TYPES.vacancyObservationReady,
      payload: { observationPurpose: "response_preflight_refresh" },
    });

    const refreshed = reduceWithEvent(state, refreshEvent);
    expect(planNextEffect(refreshed)).toEqual({ type: "HH_READ_NATIVE_TEST" });
    expect(buildJournalProjection(refreshed).at(-1)?.message).toContain("цель=response_preflight_refresh");
  });

  it("parks a global HH blocker before checking vacancy identity", async () => {
    const state = needsResponseRefreshState();
    const scrapeVacancy = vi.fn(async () => ({
      kind: "success" as const,
      observation: {
        ...state.currentVacancyObservation!,
        observationName: "global_captcha_candidate" as const,
        pageSurface: "captcha" as const,
        responseState: "global_blocker" as const,
        queueAdmission: "terminal_before_ai" as const,
        terminalReason: "global_blocker" as const,
        vacancy: { ...state.currentVacancy!, vacancyId: "", url: "https://hh.ru/account/captcha" },
      },
      diagnostics: { operationId: "op_scrape_response_preflight_refresh", commandId: "hh.scrape_vacancy", confidence: "high" as const },
    }));

    const parkedEvent = await executeEffect(state, { type: "HH_SCRAPE_VACANCY" }, { hh: { scrapeVacancy } as unknown as HhPort, ai: {} as never });

    expect(parkedEvent).toMatchObject({
      type: RUNTIME_EVENT_TYPES.sessionParked,
      payload: { record: { kind: "hh_blocked", diagnostics: { reason: "hh_captcha" } } },
    });
    expect(reduceWithEvent(state, parkedEvent).sessionState).toBe("hh_blocked");
  });

  it("records a fail-closed response outcome instead of blocking the conveyor when submit authorization denies", async () => {
    const state = readyForSubmitState();
    const executeResponseFlow = vi.fn();
    const hh = { executeResponseFlow } as unknown as HhPort;

    expect(planNextEffect(state)).toEqual({ type: "HH_EXECUTE_RESPONSE_FLOW" });

    const ledgerEvent = await executeEffect(state, { type: "HH_EXECUTE_RESPONSE_FLOW" }, { hh, ai: {} as never });
    expect(executeResponseFlow).not.toHaveBeenCalled();
    expect(ledgerEvent.type).toBe(RUNTIME_EVENT_TYPES.responseLedgerCommitted);
    expect(ledgerEvent.payload.record).toMatchObject({
      vacancyId: "42",
      outcome: "local_error_before_submit",
      reasonCode: "cap_response_submit_not_enabled",
      countsTowardRolling24h: false,
      conservativeAmbiguityCount: false,
    });

    const afterLedger = reduceWithEvent(state, ledgerEvent);
    expect(afterLedger.sessionState).toBe("planned");
    expect(afterLedger.responseAttemptState).toBe("local_error_before_submit");
    expect(planNextEffect(afterLedger)).toEqual({ type: "MARK_HH_VACANCY_TERMINAL" });

    const terminalEvent = await executeEffect(afterLedger, { type: "MARK_HH_VACANCY_TERMINAL" }, { hh, ai: {} as never });
    expect(terminalEvent.type).toBe(RUNTIME_EVENT_TYPES.hhVacancyTerminalRecorded);
    expect(terminalEvent.payload.record).toMatchObject({
      vacancyId: "42",
      terminalKind: "local_error_before_submit",
      reasonCode: "cap_response_submit_not_enabled",
    });

    const afterTerminal = reduceWithEvent(afterLedger, terminalEvent);
    expect(afterTerminal.vacancyUnitState).toBe("local_error_before_submit");
    expect(planNextEffect(afterTerminal)).toEqual({ type: "START_NEXT_HH_VACANCY_OR_FINISH" });
  });

  it("does not classify natural-language vacancy text at the final Apply boundary", async () => {
    const base = responseSubmitEnabledState();
    const descriptionText = "By applying, you authorize us to open a payroll loan in your name.";
    const state: RuntimeState = {
      ...base,
      currentVacancy: base.currentVacancy ? { ...base.currentVacancy, descriptionText } : base.currentVacancy,
      currentVacancyObservation: base.currentVacancyObservation
        ? { ...base.currentVacancyObservation, vacancy: { ...base.currentVacancyObservation.vacancy, descriptionText } }
        : base.currentVacancyObservation,
    };
    const executeResponseFlow = vi.fn(async (command: Parameters<NonNullable<HhPort["executeResponseFlow"]>>[0]) => ({
      kind: "success" as const,
      observation: {
        attemptId: command.responseAttemptId ?? command.operationId,
        vacancyId: command.vacancyId,
        canonicalUrl: command.canonicalUrl,
        responseUrl: command.responseUrl,
        attemptNumber: command.attemptNumber,
        flowOutcome: "manual_response" as const,
        reasonCode: "response_surface_unknown",
        responseSurfacePhase: "unknown" as const,
        letterInserted: false,
        followupLetterAttached: false,
        clickStatus: "not_attempted" as const,
        diagnostics: ["unknown_response_surface" as const],
        evidenceRefs: ["response_flow:manual"],
      },
      diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" as const },
    }));

    const event = await executeEffect(state, { type: "HH_EXECUTE_RESPONSE_FLOW" }, { hh: { executeResponseFlow } as unknown as HhPort, ai: {} as never });

    expect(executeResponseFlow).toHaveBeenCalledOnce();
    expect(event).toMatchObject({
      type: RUNTIME_EVENT_TYPES.responseLedgerCommitted,
      payload: { record: { outcome: "manual_response", reasonCode: "response_surface_unknown" } },
    });
  });

  it("executes the authorized response flow when preflight is ready", async () => {
    const state = responseSubmitEnabledState();
    const executeResponseFlow = vi.fn(async (command: Parameters<NonNullable<HhPort["executeResponseFlow"]>>[0]) => ({
      kind: "success" as const,
      observation: {
        attemptId: command.responseAttemptId ?? command.operationId,
        vacancyId: command.vacancyId,
        canonicalUrl: command.canonicalUrl,
        responseUrl: command.responseUrl,
        attemptNumber: command.attemptNumber,
        flowOutcome: "manual_response" as const,
        reasonCode: "resume_choice_needed",
        responseSurfacePhase: "pre_submit_modal" as const,
        letterInserted: false,
        followupLetterAttached: false,
        clickStatus: "not_attempted" as const,
        diagnostics: ["resume_mismatch" as const],
        evidenceRefs: ["response_flow:manual"],
      },
      diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" as const },
    }));
    const hh = { executeResponseFlow } as unknown as HhPort;

    const responseEvent = await executeEffect(state, { type: "HH_EXECUTE_RESPONSE_FLOW" }, { hh, ai: {} as never });

    expect(executeResponseFlow).toHaveBeenCalledWith(expect.objectContaining({
      authorization: expect.objectContaining({ decision: "allow", capabilityFlag: "cap.response_submit.enabled" }),
    }));
    expect(responseEvent).toMatchObject({
      type: RUNTIME_EVENT_TYPES.responseLedgerCommitted,
      payload: { record: { outcome: "manual_response", reasonCode: "resume_choice_needed" } },
    });
  });

  /*
    Полевой прогон 01–02.08.2026: одна ошибка загрузки страницы после клика
    (ERR_FAILED -2) перевела в ручной режим все следующие 26 откликов сессии.
    За 4 часа 41 минуту — 122 обработанные вакансии, 27 писем от DeepSeek и
    ноль отправок. Один сбой не должен стоить всей работы: необратим только
    повтор по той же вакансии, а её закрывает отдельная ветка.
  */
  it("keeps other vacancies moving after a single unresolved click", async () => {
    const base = responseSubmitEnabledState();
    const state: RuntimeState = {
      ...base,
      responseLedger: {
        ...base.responseLedger,
        records: [buildAmbiguousAfterClickResponseLedgerRecord({
          sessionId: base.sessionId,
          vacancyId: "previous-vacancy",
          recordedAt: "2026-01-01T00:00:01.000Z",
          evidenceRefs: ["post_click_recheck_failed:ERR_FAILED"],
        })],
      },
    };
    const executeResponseFlow = vi.fn(async () => ({ kind: "failure" as const, reason: "stubbed_after_reaching_the_port" }));

    await executeEffect(state, { type: "HH_EXECUTE_RESPONSE_FLOW" }, { hh: { executeResponseFlow } as unknown as HhPort, ai: {} as never });

    expect(executeResponseFlow).toHaveBeenCalledOnce();
  });

  it("stops submitting session-wide once unresolved clicks stop looking like one bad page", async () => {
    const base = responseSubmitEnabledState();
    const state: RuntimeState = {
      ...base,
      responseLedger: {
        ...base.responseLedger,
        records: ["vacancy-a", "vacancy-b", "vacancy-c"].map((vacancyId, index) => buildAmbiguousAfterClickResponseLedgerRecord({
          sessionId: base.sessionId,
          vacancyId,
          recordedAt: `2026-01-01T00:00:0${index + 1}.000Z`,
          evidenceRefs: ["post_click_recheck_failed:ERR_FAILED"],
        })),
      },
    };
    const executeResponseFlow = vi.fn();

    const responseEvent = await executeEffect(state, { type: "HH_EXECUTE_RESPONSE_FLOW" }, { hh: { executeResponseFlow } as unknown as HhPort, ai: {} as never });

    expect(executeResponseFlow).not.toHaveBeenCalled();
    expect(responseEvent).toMatchObject({
      type: RUNTIME_EVENT_TYPES.responseLedgerCommitted,
      payload: { record: { outcome: "manual_response", reasonCode: "repeated_submit_uncertainty_requires_reconciliation" } },
    });
  });

  it("keeps another vacancy moving after an unresolved click in turbo mode", async () => {
    const base = responseSubmitEnabledState();
    const state: RuntimeState = {
      ...base,
      sessionSnapshot: { ...base.sessionSnapshot!, turboModeEnabled: true },
      responseLedger: {
        ...base.responseLedger,
        records: [buildAmbiguousAfterClickResponseLedgerRecord({
          sessionId: base.sessionId,
          vacancyId: "previous-vacancy",
          recordedAt: "2026-01-01T00:00:01.000Z",
          evidenceRefs: ["post_click_recheck_failed:ERR_ABORTED"],
        })],
      },
    };
    const executeResponseFlow = vi.fn(async (command: Parameters<NonNullable<HhPort["executeResponseFlow"]>>[0]) => ({
      kind: "success" as const,
      observation: {
        attemptId: command.responseAttemptId ?? command.operationId,
        vacancyId: command.vacancyId,
        canonicalUrl: command.canonicalUrl,
        responseUrl: command.responseUrl,
        attemptNumber: command.attemptNumber,
        flowOutcome: "sent_confirmed" as const,
        reasonCode: "sent_clean_rechecked",
        responseSurfacePhase: "direct_submit_confirmation" as const,
        letterInserted: true,
        followupLetterAttached: false,
        clickStatus: "acknowledged" as const,
        diagnostics: [],
        evidenceRefs: ["post_click_recheck:direct_confirmation"],
      },
      diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" as const },
    }));

    const responseEvent = await executeEffect(state, { type: "HH_EXECUTE_RESPONSE_FLOW" }, { hh: { executeResponseFlow } as unknown as HhPort, ai: {} as never });

    expect(executeResponseFlow).toHaveBeenCalledOnce();
    expect(responseEvent).toMatchObject({
      type: RUNTIME_EVENT_TYPES.responseLedgerCommitted,
      payload: { record: { vacancyId: "42", outcome: "sent_confirmed" } },
    });
    expect(countRolling24hResponses(reduceWithEvent(state, responseEvent).responseLedger)).toBe(2);
  });

  it("still blocks a retry of the same uncertain vacancy in turbo mode", async () => {
    const base = responseSubmitEnabledState();
    const state: RuntimeState = {
      ...base,
      sessionSnapshot: { ...base.sessionSnapshot!, turboModeEnabled: true },
      responseLedger: {
        ...base.responseLedger,
        records: [buildAmbiguousAfterClickResponseLedgerRecord({
          sessionId: base.sessionId,
          vacancyId: "42",
          recordedAt: "2026-01-01T00:00:01.000Z",
          evidenceRefs: ["post_click_recheck_failed:ERR_ABORTED"],
        })],
      },
    };
    const executeResponseFlow = vi.fn();

    const responseEvent = await executeEffect(state, { type: "HH_EXECUTE_RESPONSE_FLOW" }, { hh: { executeResponseFlow } as unknown as HhPort, ai: {} as never });

    expect(executeResponseFlow).not.toHaveBeenCalled();
    expect(responseEvent).toMatchObject({
      type: RUNTIME_EVENT_TYPES.runtimeBlocked,
      payload: { reason: "response_flow_out_of_order" },
    });
    expect(countRolling24hResponses(reduceWithEvent(state, responseEvent).responseLedger)).toBe(1);
  });

  it("terminalizes a capability-blocked ordinary response path as manually sendable", async () => {
    const state = needsResponseRefreshState();
    const safetyEvent = await executeEffect(state, { type: "CHECK_RESPONSE_SAFETY" }, { hh: {} as never, ai: {} as never });
    expect(safetyEvent.type).toBe(RUNTIME_EVENT_TYPES.responseSafetyChecked);
    expect(safetyEvent.payload.gate).toMatchObject({ finalReasonCode: "cap_response_submit_not_enabled", allowed: false });

    const afterSafety = reduceWithEvent(state, safetyEvent);
    expect(planNextEffect(afterSafety)).toEqual({ type: "COMMIT_RESPONSE_LEDGER" });

    const ledgerEvent = await executeEffect(afterSafety, { type: "COMMIT_RESPONSE_LEDGER" }, { hh: {} as never, ai: {} as never });
    expect(ledgerEvent.type).toBe(RUNTIME_EVENT_TYPES.responseLedgerCommitted);
    expect(ledgerEvent.payload.record).toMatchObject({
      vacancyId: "42",
      outcome: "manually_sendable",
      reasonCode: "cap_response_submit_not_enabled",
      countsTowardRolling24h: false,
      conservativeAmbiguityCount: false,
    });

    const afterLedger = reduceWithEvent(afterSafety, ledgerEvent);
    const terminalEvent = await executeEffect(afterLedger, { type: "MARK_HH_VACANCY_TERMINAL" }, { hh: {} as never, ai: {} as never });
    expect(terminalEvent.payload.record).toMatchObject({
      vacancyId: "42",
      terminalKind: "manually_sendable",
      reasonCode: "cap_response_submit_not_enabled",
    });
  });
});

function needsResponseRefreshState(): RuntimeState {
  const base = createInitialRuntimeState("session_response_refresh", createdAt);
  const vacancy = {
    vacancyId: "42",
    sourceId: "source_response_refresh",
    sourceAttributionKey: "response-refresh",
    url: "https://hh.ru/vacancy/42",
    title: "Practical TypeScript Engineer",
  };
  return {
    ...base,
    mode: "collect_plus_process_plus_respond",
    externalAiConsentAccepted: true,
    routeResponsePolicy: "respond_good_and_meh",
    sourceBatch: { sourceBatchId: "source_batch_response_refresh", sources: [], createdAt },
    sessionSnapshot: {
      sessionSnapshotId: "snapshot_response_refresh",
      sessionId: base.sessionId,
      mode: "collect_plus_process_plus_respond",
      sessionPlan: {
        planId: "plan_response_refresh",
        name: "Response refresh",
        launchKind: "current_context",
        sources: [],
        createdAt,
        updatedAt: createdAt,
        validationSummary: {},
        sourceStats: {},
      },
      candidateProfile: undefined,
      duplicateResponsePolicy: "one_representative_per_duplicate_group",
      routeResponsePolicy: "respond_good_and_meh",
      resumePolicySnapshot: null,
      createdAt,
      sourceOfTruthEventSeq: 1,
      aiDataTransferConsentAccepted: true,
      finalSelectedSettingsPreviewAccepted: true,
    },
    hhSourceCollection: { status: "completed", sourceCursor: 0, sources: [], startedAt: createdAt, completedAt: createdAt },
    queueFreeze: {
      queueFreezeId: "queue_freeze_response_refresh",
      frozenAt: createdAt,
      sourceBatchId: "source_batch_response_refresh",
      frozen: true,
      queue: [vacancy],
      excludedCandidates: [],
      sourceStats: [],
      sourceAttributionRefsByVacancyId: [],
      duplicateGroups: [],
    },
    queue: [vacancy],
    queueCursor: 0,
    activeVacancyUnit: { vacancyId: vacancy.vacancyId, queueCursor: 0, startedAt: createdAt },
    currentVacancy: { ...vacancy, descriptionText: "Pre-AI scrape.", observedAt: createdAt },
    currentVacancyObservation: {
      observationName: "ordinary_response_path_present",
      responseAvailable: true,
      ordinaryResponsePath: hhOrdinaryResponsePath("42"),
      hasNativeTest: false,
      pageSurface: "ordinary_vacancy",
      responseState: "ordinary_response_path_present",
      queueAdmission: "ai_route_eligible",
      terminalReason: null,
      diagnostics: [],
      vacancy: { ...vacancy, descriptionText: "Pre-AI scrape.", observedAt: createdAt },
    },
    vacancyUnitState: "letter_ready",
    stage1: { route: "ROUTE_MEH" },
    stage2PlanningText: "Use the fixed resume and write a direct response.",
    coverLetterText: "Hello, I can help with this role.",
    plannedActions: [{
      actionId: "planned_hh_response_refresh",
      type: "planned_hh_response_action",
      vacancyId: vacancy.vacancyId,
      coverLetterText: "Hello, I can help with this role.",
      createdAt: "2026-01-01T00:00:05.000Z",
      submitAllowed: false,
    }],
    responseAttemptState: "needs_preflight",
    events: [
      event(base, RUNTIME_EVENT_TYPES.hhSourceCollectionCompleted, 1),
      event(base, RUNTIME_EVENT_TYPES.hhQueueFreezeStarted, 2),
      event(base, RUNTIME_EVENT_TYPES.hhQueueFreezeCompleted, 3),
      event(base, RUNTIME_EVENT_TYPES.hhVacancyUnitStarted, 4, { vacancyId: vacancy.vacancyId }),
      event(base, RUNTIME_EVENT_TYPES.vacancyObservationReady, 5, { vacancy: { vacancyId: vacancy.vacancyId } }),
      event(base, RUNTIME_EVENT_TYPES.aiStage1Accepted, 6, { vacancyId: vacancy.vacancyId }),
      event(base, RUNTIME_EVENT_TYPES.aiStage2Accepted, 7, { vacancyId: vacancy.vacancyId }),
      event(base, RUNTIME_EVENT_TYPES.aiStage3Accepted, 8, { vacancyId: vacancy.vacancyId }),
      event(base, RUNTIME_EVENT_TYPES.plannedHhResponseActionCreated, 9, { action: { vacancyId: vacancy.vacancyId } }),
    ],
  };
}

function readyForSubmitState(): RuntimeState {
  const base = createInitialRuntimeState("session_submit_boundary", createdAt);
  const vacancy = {
    vacancyId: "42",
    sourceId: "source_submit_boundary",
    sourceAttributionKey: "submit-boundary",
    url: "https://hh.ru/vacancy/42",
    title: "Practical TypeScript Engineer",
  };
  const gate = responseGate(base.sessionId, vacancy.vacancyId);
  return {
    ...base,
    mode: "collect_plus_process_plus_respond",
    sourceBatch: { sourceBatchId: "source_batch_submit_boundary", sources: [], createdAt },
    hhSourceCollection: { status: "completed", sourceCursor: 0, sources: [], startedAt: createdAt, completedAt: createdAt },
    queueFreeze: {
      queueFreezeId: "queue_freeze_submit_boundary",
      frozenAt: createdAt,
      sourceBatchId: "source_batch_submit_boundary",
      frozen: true,
      queue: [vacancy],
      excludedCandidates: [],
      sourceStats: [],
      sourceAttributionRefsByVacancyId: [],
      duplicateGroups: [],
    },
    queue: [vacancy],
    queueCursor: 0,
    activeVacancyUnit: { vacancyId: vacancy.vacancyId, queueCursor: 0, startedAt: createdAt },
    currentVacancy: { ...vacancy, descriptionText: "Build grounded browser workflow software.", observedAt: createdAt },
    currentVacancyObservation: {
      observationName: "ordinary_response_path_present",
      responseAvailable: true,
      ordinaryResponsePath: hhOrdinaryResponsePath("42"),
      hasNativeTest: false,
      pageSurface: "ordinary_vacancy",
      responseState: "ordinary_response_path_present",
      queueAdmission: "ai_route_eligible",
      terminalReason: null,
      diagnostics: [],
      vacancy: { ...vacancy, descriptionText: "Build grounded browser workflow software.", observedAt: createdAt },
    },
    vacancyUnitState: "letter_ready",
    stage1: { route: "ROUTE_GOOD" },
    stage2PlanningText: "Use the fixed resume and a concise letter.",
    coverLetterText: "Hello, this role fits my TypeScript browser automation background.",
    plannedActions: [{
      actionId: "planned_hh_response_submit_boundary",
      type: "planned_hh_response_action",
      vacancyId: vacancy.vacancyId,
      coverLetterText: "Hello, this role fits my TypeScript browser automation background.",
      createdAt,
      submitAllowed: false,
    }],
    responseAttemptState: "ready_for_submit",
    responseSafetyLedger: {
      ...base.responseSafetyLedger,
      responseGateRecords: [gate],
      responseOutcomeLedgerRecords: gate.responseOutcomeLedgerRecord ? [gate.responseOutcomeLedgerRecord] : [],
    },
    events: [
      event(base, RUNTIME_EVENT_TYPES.hhSourceCollectionCompleted, 1),
      event(base, RUNTIME_EVENT_TYPES.hhQueueFreezeStarted, 2),
      event(base, RUNTIME_EVENT_TYPES.hhQueueFreezeCompleted, 3),
      event(base, RUNTIME_EVENT_TYPES.hhVacancyUnitStarted, 4, { vacancyId: vacancy.vacancyId }),
      event(base, RUNTIME_EVENT_TYPES.vacancyObservationReady, 5, { vacancy: { vacancyId: vacancy.vacancyId } }),
      event(base, RUNTIME_EVENT_TYPES.aiStage1Accepted, 6, { vacancyId: vacancy.vacancyId }),
      event(base, RUNTIME_EVENT_TYPES.aiStage2Accepted, 7, { vacancyId: vacancy.vacancyId }),
      event(base, RUNTIME_EVENT_TYPES.aiStage3Accepted, 8, { vacancyId: vacancy.vacancyId }),
      event(base, RUNTIME_EVENT_TYPES.plannedHhResponseActionCreated, 9, { action: { vacancyId: vacancy.vacancyId } }),
      event(base, RUNTIME_EVENT_TYPES.responseSafetyChecked, 10, { gate }),
    ],
  };
}

function responseSubmitEnabledState(): RuntimeState {
  const state = responseSubmitFlagOnlyState();
  return {
    ...state,
    acceptanceEvidenceIndex: { records: acceptedResponseSubmitRedGateEvidence(state.sessionId) },
  };
}

function responseSubmitFlagOnlyState(): RuntimeState {
  const state = readyForSubmitState();
  return {
    ...state,
    capabilityFlags: setCapabilityFlag(
      state.capabilityFlags,
      "cap.response_submit.enabled",
      true,
      "ready_for_full_response",
      createdAt,
      ["runtime_start_full_response_mode_selected"],
    ),
  };
}

function acceptedResponseSubmitRedGateEvidence(sessionId: string): AcceptanceEvidenceIndexRecord[] {
  return RED_GATE_CATALOG
    .filter((gate) => gate.requiredForCapabilities.includes("cap.response_submit.enabled"))
    .flatMap((gate) => gate.requiredProofSurfaces.map((proofSurface) => ({
      evidenceId: `evidence_${gate.releaseGateId}_${proofSurface}`,
      releaseGateId: gate.releaseGateId,
      targetProfile: "electron_desktop" as const,
      proofSurface,
      state: "accepted" as const,
      validated: true,
      createdAt: new Date().toISOString(),
      sessionId,
    })));
}

function responseGate(sessionId: string, vacancyId: string): ResponseGateRecord {
  return {
    responseGateRecordId: "response_gate_submit_boundary",
    sessionId,
    vacancyId,
    gateScope: "final_submit",
    checkedAt: createdAt,
    allowed: true,
    gateDecisions: [],
    responsePreflightGateRecord: {
      responsePreflightGateRecordId: "preflight_submit_boundary",
      sessionId,
      vacancyId,
      checkedAt: createdAt,
      mode: "collect_plus_process_plus_respond",
      consent: "accepted",
      capabilityFlag: "cap.response_submit.enabled",
      capabilityFlagState: "enabled",
      currentVacancyId: vacancyId,
      routeState: "ROUTE_GOOD",
      finalCoverLetterPresence: "present",
      scheduleLimitState: "allowed_now",
      workspacePermissionState: "ready",
      passed: true,
      reasonCodes: [],
      evidenceRefs: ["preflight_submit_boundary"],
    },
    responseSurfaceGateRecord: {
      responseSurfaceGateRecordId: "surface_submit_boundary",
      sessionId,
      vacancyId,
      checkedAt: createdAt,
      observedSurfaceType: "required_letter_pre_submit",
      formRoot: "scoped_hh_response_form",
      responsePathEvidenceRefs: ["surface_submit_boundary"],
      responseSurfacePhase: "pre_submit_modal",
      classification: "required_cover_letter",
      passed: true,
      reasonCodes: [],
    },
    resumeResolutionGateRecord: {
      resumeResolutionGateRecordId: "resume_submit_boundary",
      sessionId,
      vacancyId,
      checkedAt: createdAt,
      intendedResume: "fixed_resume",
      visibleOptions: [{ responseResumeOptionId: "fixed_resume", selected: true, disabledOrUnusableEvidenceRefs: [] }],
      actualResume: "fixed_resume",
      substitutionAllowed: false,
      substitutionUsed: false,
      strictPolicyBlock: false,
      passed: true,
      reasonCodes: [],
      evidenceRefs: ["resume_submit_boundary"],
    },
    coverLetterGateRecord: {
      coverLetterGateRecordId: "letter_submit_boundary",
      sessionId,
      vacancyId,
      checkedAt: createdAt,
      generatedFinalLetterId: "letter_submit_boundary",
      insertionTarget: "pre_submit",
      exactInsertedValue: "Hello, this role fits my TypeScript browser automation background.",
      verificationResult: "exact_match",
      followupAttachmentResult: "not_applicable",
      passed: true,
      reasonCodes: [],
      evidenceRefs: ["letter_submit_boundary"],
    },
    nativeTestGateRecord: {
      nativeTestGateRecordId: "native_submit_boundary",
      sessionId,
      vacancyId,
      checkedAt: createdAt,
      scopedFormSnapshotId: "response_form_snapshot_submit_boundary",
      symbolTableCompleteness: "not_applicable",
      parserOutcome: "not_applicable",
      attemptedFields: [],
      verifiedFields: [],
      linkedFreeTextHandling: "not_applicable",
      passed: true,
      reasonCodes: [],
      evidenceRefs: ["native_submit_boundary"],
    },
    submitControlGateRecord: {
      submitControlGateRecordId: "submit_control_submit_boundary",
      sessionId,
      vacancyId,
      checkedAt: createdAt,
      scopedControlId: "vacancy-response-submit-popup",
      responseFormSnapshotRef: "response_form_snapshot_submit_boundary",
      controlEvidenceRefs: ["submit_control_fixture_evidence"],
      visible: true,
      enabled: true,
      finalTarget: true,
      currentVacancyBinding: true,
      standardWarningHandling: "absent",
      passed: true,
      reasonCodes: [],
    },
    responseOutcomeLedgerRecord: {
      responseOutcomeLedgerRecordId: "response_outcome_submit_boundary",
      sessionId,
      vacancyId,
      recordedAt: createdAt,
      terminalOutcome: "planned_only",
      anomalyClass: "none",
      conservativeLimitAccounting: false,
      evidenceRefs: ["planned_submit_boundary"],
    },
    finalReasonCode: "allowed",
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
