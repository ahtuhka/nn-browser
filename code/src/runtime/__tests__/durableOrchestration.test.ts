import { describe, expect, it, vi } from "vitest";
import { createInitialRuntimeState, createMemoryRuntimeSessionStore, createRuntimeOrchestrator, pauseSession, restartSession, runDurableLoop, startOrResume, RUNTIME_COMMAND_ID_MAP, WAKE_REASON_ID_MAP } from "../index";
import { createFakeAiProviderPort } from "../../testing/fakes/fakeAiProviderPort";
import { createFakeHhPort } from "../../testing/fakes/fakeHhPort";
import { decideDurableUnitRecovery } from "../units/durableUnitRecovery";
import { buildRuntimeTruthProjection } from "../truth/buildRuntimeTruthProjection";
import { classifyWorkflowEffect } from "../units/effectClassification";
import { planDurableUnit } from "../units/durableUnitPlanner";
import { createAdapterCommandDispatch, createAdapterCommandDispatchWithPromptIdentity } from "../adapter-dispatch/adapterCommandDispatcher";
import { HH_COMMAND_IDS } from "../../adapters/hh/contracts/hhCommandIds";
import { DEEPSEEK_COMMAND_IDS } from "../../adapters/deepseek/contracts/deepseekCommandIds";
import type { SessionSnapshot } from "../../domain/session/SessionSnapshot";
import type { RuntimeState } from "../state/RuntimeState";
import { setCapabilityFlag } from "../capability/capabilityFlags";
import { executeEffect } from "../workflow/executeEffect";
import { testAiSessionSnapshot, testFitContract } from "./fitContractTestFixture";

function startedState({ postSessionAiCapabilities = false }: { postSessionAiCapabilities?: boolean } = {}) {
  const sessionId = "session_durable_1";
  const initial = createInitialRuntimeState(sessionId);
  let releaseCapabilityFlags = setCapabilityFlag(initial.releaseCapabilityFlags, "cap.ai_processing.enabled", true, "ready_for_ai_processing", "2026-01-01T00:00:00.000Z", ["acceptance:red_gate_ai_processing"]);
  if (postSessionAiCapabilities) {
    releaseCapabilityFlags = setCapabilityFlag(releaseCapabilityFlags, "cap.market_intelligence.enabled", true, "ready_with_limited_scope", "2026-01-01T00:00:00.000Z", ["acceptance:market_intelligence"]);
    releaseCapabilityFlags = setCapabilityFlag(releaseCapabilityFlags, "cap.companion_ai.enabled", true, "ready_with_limited_scope", "2026-01-01T00:00:00.000Z", ["acceptance:companion_ai"]);
  }
  const releaseReady = {
    ...initial,
    releaseCapabilityFlags,
  };
  return startOrResume(releaseReady, {
    commandId: "start_or_resume",
    commandInstanceId: "cmd_start_durable_1",
    sessionId,
    issuedAt: "2026-01-01T00:00:00.000Z",
    payload: { mode: "collect_plus_process", externalAiConsentAccepted: true, candidateProfileContextAccepted: true, finalSelectedSettingsPreviewAccepted: true, sessionSnapshot: testAiSessionSnapshot(sessionId, "collect_plus_process", "2026-01-01T00:00:00.000Z") },
  });
}

function aiDisabledStartedState() {
  const state = startedState();
  return {
    ...state,
    capabilityFlags: setCapabilityFlag(
      state.capabilityFlags,
      "cap.ai_processing.enabled",
      false,
      "not_ready",
      "2026-01-01T00:00:00.000Z",
    ),
  };
}

function aiEnabledStartedState() {
  const state = startedState();
  return {
    ...state,
    capabilityFlags: setCapabilityFlag(
      state.capabilityFlags,
      "cap.ai_processing.enabled",
      true,
      "ready_for_ai_processing",
      "2026-01-01T00:00:00.000Z",
      ["acceptance:red_gate_ai_processing"],
    ),
  };
}

function fullResponseEnabledStartedState() {
  const sessionId = "session_durable_full_response";
  const initial = createInitialRuntimeState(sessionId);
  const aiReadyFlags = setCapabilityFlag(initial.releaseCapabilityFlags, "cap.ai_processing.enabled", true, "ready_for_ai_processing", "2026-01-01T00:00:00.000Z", ["acceptance:red_gate_ai_processing"]);
  const releaseReady = {
    ...initial,
    releaseCapabilityFlags: setCapabilityFlag(aiReadyFlags, "cap.response_submit.enabled", true, "ready_for_full_response", "2026-01-01T00:00:00.000Z", ["acceptance:response_submit"]),
  };
  return startOrResume(releaseReady, {
    commandId: "start_or_resume",
    commandInstanceId: "cmd_start_durable_full_response",
    sessionId,
    issuedAt: "2026-01-01T00:00:00.000Z",
    payload: { mode: "collect_plus_process_plus_respond", externalAiConsentAccepted: true, candidateProfileContextAccepted: true, finalSelectedSettingsPreviewAccepted: true, sessionSnapshot: testAiSessionSnapshot(sessionId, "collect_plus_process_plus_respond", "2026-01-01T00:00:00.000Z") },
  });
}

function createThreeVacancyHhPort() {
  const base = createFakeHhPort();
  return {
    ...base,
    async collectSearchPage(command: Parameters<typeof base.collectSearchPage>[0]) {
      const queueCandidates = [1, 2, 3].map((index) => ({
        sourceId: command.sourceId,
        sourceAttributionKey: "fake-search",
        vacancyId: `hh:bad-${index}`,
        canonicalUrl: `https://hh.ru/vacancy/bad-${index}`,
        title: `Bad Fit ${index}`,
        company: "Mismatch Ltd",
        actionState: "ordinary_apply" as const,
        queueAdmission: "ai_eligible" as const,
        diagnostics: [],
      }));
      return {
        kind: "success" as const,
        observation: {
          observationName: "ordinary_response_path_present" as const,
          candidates: queueCandidates.map((candidate) => ({
            vacancyId: candidate.vacancyId,
            sourceId: candidate.sourceId,
            sourceAttributionKey: candidate.sourceAttributionKey,
            url: candidate.canonicalUrl,
            title: candidate.title,
            company: candidate.company,
          })),
          ignoredCandidates: [],
          queueCandidates,
          normalizedPageUrl: command.url,
          hydrationReadiness: "hydrated" as const,
          pagination: { currentVisiblePageNumber: 1, currentPageParam: 0, nextPageUrl: null, paginationPathMode: "final_page" as const },
          diagnostics: [],
        },
        diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" as const, url: command.url },
      };
    },
  };
}

function createRouteBadAiPort() {
  const base = createFakeAiProviderPort();
  return {
    ...base,
    async runStage(command: Parameters<typeof base.runStage>[0]) {
      const text = `ROUTE_BAD
FIT_CAPSULE_START
ROLE: Unrelated operational role.
MATCH: No useful match is visible.
MISMATCH: The role asks for unrelated duties.
FIT_CAPSULE_END`;
      return {
        kind: "success" as const,
        observation: {
          aiTaskId: command.aiTaskId,
          operationId: command.operationId,
          stage: command.stage,
          attemptNumber: command.attemptNumber,
          text,
          answerHash: `bad_${command.operationId}`,
          bindingEvidence: { promptHash: command.promptHash, assistantAnswerIndex: command.attemptNumber, stable: true as const },
        },
        diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" as const, attemptNumber: command.attemptNumber },
      };
    },
  };
}

function createStage2DeepSeekContextLossAiPort() {
  const base = createFakeAiProviderPort();
  return {
    ...base,
    async runStage(command: Parameters<typeof base.runStage>[0]) {
      if (command.stage !== "stage2_response_plan") return base.runStage(command);
      return {
        kind: "provider_or_runtime_error" as const,
        reason: "deepseek_document_unavailable",
        diagnostics: {
          operationId: command.operationId,
          commandId: command.commandId,
          confidence: "high" as const,
          attemptNumber: command.attemptNumber,
          evidenceRefs: ["deepseek_state:chat_lost_or_unusable"],
          notes: ["chat_lost_or_unusable"],
          deepSeek: {
            aiTaskId: command.aiTaskId,
            stage: command.stage,
            purpose: command.stage,
            promptHash: command.promptHash,
            promptInsertedExact: true,
            submitControlState: "disabled" as const,
            preSubmitAssistantCount: 1,
            finalAnswerPresent: false,
            blockerEvidence: ["deepseek_state:chat_lost_or_unusable"],
          },
        },
      };
    },
  };
}

describe("durable orchestration", () => {
  it("traces a long external effect without adding runtime events", async () => {
    vi.useFakeTimers();
    try {
      const state = startedState();
      const store = createMemoryRuntimeSessionStore();
      const baseHh = createFakeHhPort();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const trace: Array<{ event: string; durationMs?: number }> = [];
      const run = runDurableLoop(state, {
        ai: createFakeAiProviderPort(),
        hh: {
          ...baseHh,
          async inspectCurrentContext(...args: Parameters<typeof baseHh.inspectCurrentContext>) {
            await gate;
            return baseHh.inspectCurrentContext(...args);
          },
        },
        runtimeTrace: (record) => trace.push(record),
      }, store, 1, "yield");

      await vi.advanceTimersByTimeAsync(30_000);
      expect(trace).toContainEqual(expect.objectContaining({
        event: "workflow_effect_heartbeat",
        durationMs: 30_000,
      }));
      expect((await store.readSession(state.sessionId))?.events).toHaveLength(state.events.length);

      release();
      await run;
      const heartbeatCount = trace.length;
      await vi.advanceTimersByTimeAsync(30_000);
      expect(trace).toHaveLength(heartbeatCount);
    } finally {
      vi.useRealTimers();
    }
  });

  it("projects command button authority from runtime state only", () => {
    const controlsFor = (sessionState: RuntimeState["sessionState"]) => buildRuntimeTruthProjection({
      ...createInitialRuntimeState(`session_controls_${sessionState}`),
      sessionState,
    }, "2026-01-01T00:00:00.000Z").controls;

    expect(controlsFor("planned")).toMatchObject({ canStartFresh: true, canResume: false, canPause: false, canRestart: false });
    expect(controlsFor("collecting")).toMatchObject({ canStartFresh: false, canResume: false, canPause: true, canRestart: true });
    expect(controlsFor("provider_unavailable_wait")).toMatchObject({ canStartFresh: false, canResume: true, canPause: true, canRestart: true });
    expect(controlsFor("parked_by_blocker")).toMatchObject({ canStartFresh: false, canResume: true, canPause: true, canRestart: true });
    expect(controlsFor("paused_by_user")).toMatchObject({ canStartFresh: false, canResume: true, canPause: false, canRestart: true });
    // Сорванную сессию продолжают, а не начинают заново: очередь и курсор целы.
    expect(controlsFor("failed_with_unresolved_action")).toMatchObject({ canStartFresh: false, canResume: true, canPause: false, canRestart: true });
    expect(controlsFor("done")).toMatchObject({ canStartFresh: true, canResume: false, canPause: false, canRestart: true });
    expect(controlsFor("restarted_by_user")).toMatchObject({ canStartFresh: true, canResume: false, canPause: false, canRestart: false });
  });

  it("projects final report failures with their technical reason", () => {
    const initial = createInitialRuntimeState("session_report_failure");
    const truth = buildRuntimeTruthProjection({
      ...initial,
      sessionState: "done",
      marketIntelligenceState: {
        ...initial.marketIntelligenceState,
        status: "failed",
        report: {
          marketIntelligenceReportId: "market_failed",
          sessionId: initial.sessionId,
          status: "failed",
          failureReason: "generation_in_progress",
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
      companionState: {
        ...initial.companionState,
        finalSessionReport: {
          ...initial.companionState.finalSessionReport,
          status: "failed",
          failureReason: "technical_error",
        },
      },
    }, "2026-01-01T00:00:00.000Z");

    expect(truth.marketIntelligence).toMatchObject({ status: "failed", failureReason: "generation_in_progress" });
    expect(truth.companion).toMatchObject({ finalSessionReportStatus: "failed", failureReason: "technical_error" });
  });

  it("resumes no-payload Start from wait states but rejects fresh-starting over a parked session", () => {
    const waiting: RuntimeState = {
      ...startedState(),
      sessionState: "provider_unavailable_wait",
      parkingResumeLedger: {
        records: [{
          parkingResumeRecordId: "parking_provider_wait_test",
          sessionId: "session_durable_1",
          kind: "provider_unavailable_wait",
          parkedSessionState: "provider_unavailable_wait",
          queueCursor: 0,
          wakeReasonId: WAKE_REASON_ID_MAP.providerWaitContinue,
          conditionEvidenceRefs: [],
          parkedAt: "2026-01-01T00:00:01.000Z",
          diagnostics: {},
        }],
      },
    };
    const eventCount = waiting.events.length;
    const epoch = waiting.controlEpoch;

    const noPayloadStart = startOrResume(waiting, {
      commandId: "start_or_resume",
      commandInstanceId: "cmd_start_from_wait_no_payload",
      sessionId: waiting.sessionId,
      issuedAt: "2026-01-01T00:00:02.000Z",
      payload: {},
    });
    const freshStart = startOrResume(waiting, {
      commandId: "start_or_resume",
      commandInstanceId: "cmd_start_from_wait_fresh",
      sessionId: waiting.sessionId,
      issuedAt: "2026-01-01T00:00:03.000Z",
      payload: { mode: "collect_plus_process", externalAiConsentAccepted: true, candidateProfileContextAccepted: true, finalSelectedSettingsPreviewAccepted: true },
    });

    expect(noPayloadStart.sessionState).toBe("processing");
    expect(noPayloadStart.events).toHaveLength(eventCount + 1);
    expect(noPayloadStart.controlEpoch).toBe(epoch + 1);
    expect(noPayloadStart.parkingResumeLedger.records[0]?.resumedAt).toBe("2026-01-01T00:00:02.000Z");
    expect(freshStart).toBe(waiting);
    expect(waiting.events).toHaveLength(eventCount);
    expect(waiting.controlEpoch).toBe(epoch);
  });

  it("starts collect mode from the flat runtime command payload", () => {
    const sessionId = "session_collect_start";
    const state = startOrResume(createInitialRuntimeState(sessionId), {
      commandId: "start_or_resume",
      commandInstanceId: "cmd_start_collect",
      sessionId,
      issuedAt: "2026-01-01T00:00:00.000Z",
      payload: { mode: "collect", externalAiConsentAccepted: false, candidateProfileContextAccepted: false, finalSelectedSettingsPreviewAccepted: true },
    });

    expect(state.mode).toBe("collect");
    expect(state.sessionState).toBe("collecting");
    expect(state.events.at(-1)?.type).toBe("SESSION_STARTED");
    expect(state.capabilityFlags.find((flag) => flag.name === "cap.response_submit.enabled")?.enabled).toBe(false);
  });

  it("reads concrete vacancies before completing collect-only Results", async () => {
    const sessionId = "session_collect_concrete_results";
    const initial = startOrResume(createInitialRuntimeState(sessionId), {
      commandId: RUNTIME_COMMAND_ID_MAP.startOrResume,
      commandInstanceId: "cmd_collect_concrete_results",
      sessionId,
      issuedAt: "2026-01-01T00:00:00.000Z",
      payload: { mode: "collect", externalAiConsentAccepted: false, candidateProfileContextAccepted: false, finalSelectedSettingsPreviewAccepted: true },
    });
    const baseHh = createFakeHhPort();
    let scrapeCalls = 0;
    const hh = {
      ...baseHh,
      async scrapeVacancy(command: Parameters<typeof baseHh.scrapeVacancy>[0]) {
        scrapeCalls += 1;
        return baseHh.scrapeVacancy(command);
      },
    };

    const state = await runDurableLoop(initial, { hh, ai: createFakeAiProviderPort() }, createMemoryRuntimeSessionStore(), 10);
    const truth = buildRuntimeTruthProjection(state, "2026-01-01T00:01:00.000Z");

    expect(state.sessionState).toBe("done");
    expect(scrapeCalls).toBe(1);
    expect(state.hhVacancyTerminals).toEqual([
      expect.objectContaining({ vacancyId: "hh:fake-1", terminalKind: "terminal_before_ai", reasonCode: "collected_read_only" }),
    ]);
    expect(truth.resultRows).toEqual([
      expect.objectContaining({
        vacancy_id: "hh:fake-1",
        vacancy_description: "Build Chrome MV3 automation with TypeScript.",
        analysis_status: "disabled",
        response_status: "not_sent",
      }),
    ]);
    expect(state.hhSourceCollection?.status).toBe("completed");
    expect(truth.counters.sourcesTotal).toBe(1);
    expect(truth.collectionDiagnostics.pagesVisited).toBe(1);
    expect(state.events.some((event) => event.type.startsWith("AI_"))).toBe(false);
    expect(state.responseLedger.records).toHaveLength(0);
  });

  it("does not widen release-disabled capabilities from the user-approved start snapshot", () => {
    const sessionId = "session_full_response_start";
    const initial = createInitialRuntimeState(sessionId);
    const state = startOrResume(initial, {
      commandId: "start_or_resume",
      commandInstanceId: "cmd_start_full_response",
      sessionId,
      issuedAt: "2026-01-01T00:00:00.000Z",
      payload: {
        mode: "collect_plus_process_plus_respond",
        externalAiConsentAccepted: true,
        candidateProfileContextAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
        sessionSnapshot: testAiSessionSnapshot(sessionId, "collect_plus_process_plus_respond", "2026-01-01T00:00:00.000Z"),
      },
    });
    expect(state.events.at(-1)?.type).toBe("SESSION_STARTED");
    expect(state.capabilityFlags.find((flag) => flag.name === "cap.ai_processing.enabled")).toMatchObject({
      enabled: false,
      readiness: "not_ready",
    });
    expect(state.capabilityFlags.find((flag) => flag.name === "cap.response_submit.enabled")).toMatchObject({
      enabled: false,
      readiness: "not_ready",
    });
    expect(state.capabilityFlags.find((flag) => flag.name === "cap.market_intelligence.enabled")).toMatchObject({
      enabled: false,
      readiness: "not_ready",
    });
    expect(state.capabilityFlags.find((flag) => flag.name === "cap.companion_ai.enabled")).toMatchObject({
      enabled: false,
      readiness: "not_ready",
    });
  });

  it("keeps snapshot current-context starts on the browser-context resolver path", () => {
    const sessionId = "session_collect_snapshot_current_context";
    const state = startOrResume(createInitialRuntimeState(sessionId), {
      commandId: "start_or_resume",
      commandInstanceId: "cmd_start_snapshot_current_context",
      sessionId,
      issuedAt: "2026-01-01T00:00:00.000Z",
      payload: {
        snapshot: {
          runMode: "collect",
          finalSelectedSettingsPreviewAccepted: true,
          sessionPlan: {
            planId: "snapshot-current-context",
            launchKind: "current_context",
            sources: [],
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        },
      },
    });

    expect(state.mode).toBe("collect");
    expect(state.sessionState).toBe("collecting");
    expect(state.sessionSnapshot?.sessionPlan.launchKind).toBe("current_context");
    expect(state.sourceBatch).toBeUndefined();
  });

  it("normalizes snapshot uploaded vacancy sources with a vacancy id for direct collection", () => {
    const sessionId = "session_collect_snapshot_uploaded_vacancy";
    const state = startOrResume(createInitialRuntimeState(sessionId), {
      commandId: "start_or_resume",
      commandInstanceId: "cmd_start_snapshot_uploaded_vacancy",
      sessionId,
      issuedAt: "2026-01-01T00:00:00.000Z",
      payload: {
        snapshot: {
          runMode: "collect",
          finalSelectedSettingsPreviewAccepted: true,
          sessionPlan: {
            planId: "snapshot-uploaded-vacancy",
            launchKind: "uploaded_vacancy_table",
            createdAt: "2026-01-01T00:00:00.000Z",
            sources: [{
              sourceId: "uploaded:1",
              type: "hh_vacancy_url",
              url: "https://hh.ru/vacancy/123",
              label: "Vacancy",
              enabled: true,
              notes: "",
              tags: [],
              importRowNumber: 2,
              validationState: "valid",
              sourceAttributionKey: "https://hh.ru/vacancy/123",
              originalUrl: "https://hh.ru/vacancy/123?from=table",
            }],
          },
        },
      },
    });

    expect(state.sourceBatch?.sources).toHaveLength(1);
    expect(state.sourceBatch?.sources[0]).toMatchObject({ type: "hh_vacancy_url", vacancyId: "123" });
  });

  it("blocks start when selected settings preview was not accepted", () => {
    const sessionId = "session_collect_start_blocked";
    const state = startOrResume(createInitialRuntimeState(sessionId), {
      commandId: "start_or_resume",
      commandInstanceId: "cmd_start_collect_blocked",
      sessionId,
      issuedAt: "2026-01-01T00:00:00.000Z",
      payload: { mode: "collect", externalAiConsentAccepted: false, candidateProfileContextAccepted: false },
    });

    expect(state.mode).toBe("collect_plus_process");
    expect(state.sessionState).toBe("start_blocked");
    expect(state.events.at(-1)?.payload).toMatchObject({ reason: "final_selected_settings_preview_missing" });
  });

  it("persists durable-unit state before and after external adapter effects", async () => {
    const store = createMemoryRuntimeSessionStore();
    const state = await runDurableLoop(startedState(), { hh: createFakeHhPort(), ai: createFakeAiProviderPort() }, store);
    const externalUnits = state.durableUnits.filter((unit) => unit.effectKind === "external_adapter_effect");
    const restored = await store.readSession(state.sessionId);

    expect(externalUnits.length).toBeGreaterThan(0);
    expect(externalUnits.every((unit) => unit.status === "done")).toBe(true);
    expect(restored?.durableUnits.filter((unit) => unit.effectKind === "external_adapter_effect").every((unit) => unit.status === "done")).toBe(true);
  });

  it("persists an unchanged wake only at the exact external-effect checkpoints", async () => {
    const backingStore = createMemoryRuntimeSessionStore();
    const writes: string[] = [];
    const store = {
      ...backingStore,
      async writeSession(state: RuntimeState) {
        writes.push(state.durableUnits.at(-1)?.status ?? "no_unit");
        await backingStore.writeSession(state);
      },
    };
    const initial = startedState();
    const orchestrator = createRuntimeOrchestrator({ hh: createFakeHhPort(), ai: createFakeAiProviderPort() }, store);

    const state = await orchestrator.wake(initial, WAKE_REASON_ID_MAP.adapterRetryDelay);

    expect(state.events.length).toBeGreaterThan(initial.events.length);
    expect(writes).toEqual(["effect_in_flight", "done"]);
  });

  it("does not let an in-flight external effect overwrite a user pause", async () => {
    const store = createMemoryRuntimeSessionStore();
    const initial = aiEnabledStartedState();
    const baseHh = createFakeHhPort();
    let pauseWritten = false;
    const hh = {
      ...baseHh,
      async inspectCurrentContext(command: Parameters<typeof baseHh.inspectCurrentContext>[0]) {
        if (!pauseWritten) {
          const persisted = await store.readSession(initial.sessionId);
          if (persisted) {
            pauseWritten = true;
            await store.writeSession(pauseSession(persisted, {
              commandId: RUNTIME_COMMAND_ID_MAP.pauseSession,
              commandInstanceId: "cmd_pause_during_external_effect",
              sessionId: initial.sessionId,
              issuedAt: "2026-01-01T00:00:01.000Z",
              payload: { reason: "test_pause_during_external_effect" },
            }));
          }
        }
        return baseHh.inspectCurrentContext(command);
      },
    };

    const state = await runDurableLoop(initial, { hh, ai: createFakeAiProviderPort() }, store, 4);
    const persisted = await store.readSession(initial.sessionId);

    expect(state.sessionState).toBe("paused_by_user");
    expect(persisted?.sessionState).toBe("paused_by_user");
    expect(persisted?.events.some((event) => event.type === "SessionPaused")).toBe(true);
    expect(persisted?.events.some((event) => event.type === "HH_CURRENT_BROWSER_CONTEXT_RESOLVED")).toBe(false);
    expect(persisted?.bridgeJobLedger.records).toEqual([
      expect.objectContaining({
        status: "cancelled",
        diagnostics: expect.objectContaining({ failureReason: "user_pause_overtook_external_effect" }),
      }),
    ]);
  });

  it("does not reduce an in-flight DeepSeek result that returns after a user pause", async () => {
    const store = createMemoryRuntimeSessionStore();
    const initial = aiEnabledStartedState();
    const baseAi = createFakeAiProviderPort();
    let pauseWritten = false;
    const ai = {
      ...baseAi,
      async runStage(command: Parameters<typeof baseAi.runStage>[0]) {
        if (!pauseWritten) {
          const persisted = await store.readSession(initial.sessionId);
          if (persisted) {
            pauseWritten = true;
            await store.writeSession(pauseSession(persisted, {
              commandId: RUNTIME_COMMAND_ID_MAP.pauseSession,
              commandInstanceId: "cmd_pause_during_deepseek_effect",
              sessionId: initial.sessionId,
              issuedAt: "2026-01-01T00:00:01.000Z",
              payload: { reason: "test_pause_during_deepseek_effect" },
            }));
          }
        }
        return baseAi.runStage(command);
      },
    };

    const state = await runDurableLoop(initial, { hh: createFakeHhPort(), ai }, store, 20);
    const persisted = await store.readSession(initial.sessionId);

    expect(pauseWritten).toBe(true);
    expect(state.sessionState).toBe("paused_by_user");
    expect(persisted?.events.some((event) => event.type.startsWith("AI_STAGE"))).toBe(false);
    expect(persisted?.bridgeJobLedger.records).toEqual(expect.arrayContaining([
      expect.objectContaining({
        target: "deepseek",
        status: "cancelled",
        diagnostics: expect.objectContaining({ failureReason: "user_pause_overtook_external_effect" }),
      }),
    ]));
  });

  it("ignores stale external effect results that return after a user restart", async () => {
    const store = createMemoryRuntimeSessionStore();
    const initial = startedState();
    const baseHh = createFakeHhPort();
    let restartWritten = false;
    const hh = {
      ...baseHh,
      async inspectCurrentContext(command: Parameters<typeof baseHh.inspectCurrentContext>[0]) {
        if (!restartWritten) {
          const persisted = await store.readSession(initial.sessionId);
          if (persisted) {
            restartWritten = true;
            await store.writeSession(restartSession(persisted, {
              commandId: RUNTIME_COMMAND_ID_MAP.restartSession,
              commandInstanceId: "cmd_restart_during_external_effect",
              sessionId: initial.sessionId,
              issuedAt: "2026-01-01T00:00:01.000Z",
              payload: { reason: "test_restart_during_external_effect" },
            }));
          }
        }
        return baseHh.inspectCurrentContext(command);
      },
    };

    const state = await runDurableLoop(initial, { hh, ai: createFakeAiProviderPort() }, store, 4);
    const persisted = await store.readSession(initial.sessionId);

    expect(state.sessionState).toBe("restarted_by_user");
    expect(persisted?.sessionState).toBe("restarted_by_user");
    expect(persisted?.events).toHaveLength(0);
    expect(persisted?.durableUnits).toHaveLength(0);
    expect(persisted?.bridgeJobLedger.records).toHaveLength(0);
  });

  it("classifies native-test browser and AI operations as external adapter effects", () => {
    const state = startedState();
    const checkedAt = "2026-01-01T00:00:00.000Z";
    const cases = [
      { effect: { type: "HH_READ_NATIVE_TEST" as const }, commandId: HH_COMMAND_IDS.readNativeTest, target: "hh" },
      { effect: { type: "HH_FILL_NATIVE_TEST_ANSWERS" as const }, commandId: HH_COMMAND_IDS.fillNativeTestAnswers, target: "hh" },
      { effect: { type: "DEEPSEEK_NATIVE_TEST_ANSWER" as const }, commandId: DEEPSEEK_COMMAND_IDS.submitPrompt, target: "deepseek" },
    ];

    for (const item of cases) {
      expect(classifyWorkflowEffect(item.effect)).toBe("external_adapter_effect");
      expect(createAdapterCommandDispatch(state, item.effect, checkedAt)).toMatchObject({
        commandId: item.commandId,
        target: item.target,
        workflowEffectType: item.effect.type,
      });
    }
  });

  it("classifies post-session DeepSeek reports as external adapter effects", () => {
    const state = startedState();
    const checkedAt = "2026-01-01T00:00:00.000Z";
    const cases = [
      { effect: { type: "RUN_MARKET_INTELLIGENCE_REPORT" as const }, commandId: DEEPSEEK_COMMAND_IDS.submitPrompt },
      { effect: { type: "RUN_COMPANION_FINAL_SESSION_REPORT" as const }, commandId: DEEPSEEK_COMMAND_IDS.submitPrompt },
    ];

    for (const item of cases) {
      expect(classifyWorkflowEffect(item.effect)).toBe("external_adapter_effect");
      expect(createAdapterCommandDispatch(state, item.effect, checkedAt)).toMatchObject({
        commandId: item.commandId,
        target: "deepseek",
        workflowEffectType: item.effect.type,
      });
    }
  });

  it("records pre-effect DeepSeek AI metadata in adapter dispatch and durable units", async () => {
    const checkedAt = "2026-01-01T00:00:00.000Z";
    const state = {
      ...aiEnabledStartedState(),
      sessionSnapshot: fullResponseSnapshot("session_durable_1", checkedAt),
      currentVacancy: {
        vacancyId: "hh:dispatch-1",
        sourceId: "src:dispatch",
        url: "https://hh.ru/vacancy/dispatch-1",
        title: "Dispatch",
        descriptionText: "Dispatch",
        observedAt: "2026-01-01T00:00:00.000Z",
      },
      deepSeekSpacePool: {
        spaceIds: ["deepseek-a"],
        assignments: { "hh:dispatch-1": "deepseek-a" },
        statuses: { "deepseek-a": { state: "ready" as const } },
        currentSpaceId: "deepseek-a",
      },
    };
    const effect = { type: "DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE" as const };
    const dispatch = await createAdapterCommandDispatchWithPromptIdentity(state, effect, checkedAt);

    expect(dispatch).toMatchObject({
      target: "deepseek",
      commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
      diagnostics: {
        provider: "deepseek_web",
        aiStages: ["stage1_route_fit_capsule"],
        aiTaskIds: ["ai_session_durable_1_hh:dispatch-1_deepseek-a_stage1_route_fit_capsule"],
        vacancyId: "hh:dispatch-1",
        attemptNumber: 1,
        promptHashKnownBeforeEffect: true,
        promptIdentities: [{
          aiTaskId: "ai_session_durable_1_hh:dispatch-1_deepseek-a_stage1_route_fit_capsule",
          templateId: "deepseek.stage1.route_fit_capsule",
          promptHash: expect.any(String),
        }],
      },
    });

    const unit = await planDurableUnit(state, effect, checkedAt);
    expect(unit.diagnostics).toMatchObject({
      aiStages: ["stage1_route_fit_capsule"],
      aiTaskIds: ["ai_session_durable_1_hh:dispatch-1_deepseek-a_stage1_route_fit_capsule"],
      promptHashKnownBeforeEffect: true,
      promptIdentities: [{
        aiTaskId: "ai_session_durable_1_hh:dispatch-1_deepseek-a_stage1_route_fit_capsule",
        templateId: "deepseek.stage1.route_fit_capsule",
        promptHash: expect.any(String),
      }],
    });
  });

  it("processes several route-bad vacancies without exhausting the orchestrator step budget or losing counters", async () => {
    const store = createMemoryRuntimeSessionStore();
    const orchestrator = createRuntimeOrchestrator({ hh: createThreeVacancyHhPort(), ai: createRouteBadAiPort() }, store);

    const state = await orchestrator.runUntilIdle(startedState({ postSessionAiCapabilities: true }));
    const truth = buildRuntimeTruthProjection(state, "2026-01-01T00:00:00.000Z");

    expect(state.sessionState).toBe("done");
    expect(state.events.at(-1)?.type).toBe("SESSION_DONE");
    expect(state.events.some((event) => event.type === "POST_SESSION_ANALYSIS_STARTED")).toBe(true);
    expect(state.events.some((event) => event.type === "MARKET_INTELLIGENCE_REPORT_ACCEPTED")).toBe(true);
    expect(state.events.some((event) => event.type === "COMPANION_FINAL_SESSION_REPORT_ACCEPTED")).toBe(true);
    expect(state.hhVacancyTerminals).toHaveLength(3);
    expect(state.hhVacancyTerminals.every((record) => record.terminalKind === "route_bad" && record.route === "ROUTE_BAD")).toBe(true);
    expect(truth.counters.vacanciesProcessed).toBe(3);
    expect(truth.analytics.completedAiProcessingCount).toBe(3);
    expect(truth.analytics.routeBadCount).toBe(3);
    expect(truth.analytics.routeGoodCount).toBe(0);
    expect(truth.analytics.remainingAiEligibleCount).toBe(0);
  });

  it("resumes an in-flight market generation without regenerating its accepted first answer", async () => {
    const baseAi = createFakeAiProviderPort();
    const setupCommandIds: string[] = [];
    const reportStageCalls: string[] = [];
    const marketSecondCommands: Array<{ attemptNumber: number; resumeWaitingOnly?: boolean }> = [];
    let marketSecondAttempts = 0;
    let companionAttempts = 0;
    const ai = {
      ...baseAi,
      async prepareFreshChat(command: Parameters<typeof baseAi.prepareFreshChat>[0]) {
        setupCommandIds.push(command.commandId);
        return baseAi.prepareFreshChat(command);
      },
      async runStage(command: Parameters<typeof baseAi.runStage>[0]) {
        if (command.stage === "stage1_route_fit_capsule") {
          const text = "ROUTE_BAD\nFIT_CAPSULE_START\nROUTE: вакансия плохая\nROLE: unrelated\nMATCH: no match\nMISMATCH: unrelated duties\nSALARY: не указана\nCONTACTS: нет\nFIT_CAPSULE_END";
          return {
            kind: "success" as const,
            observation: {
              aiTaskId: command.aiTaskId,
              operationId: command.operationId,
              stage: command.stage,
              attemptNumber: command.attemptNumber,
              text,
              answerHash: `bad_${command.operationId}`,
              bindingEvidence: { promptHash: command.promptHash, assistantAnswerIndex: 1, stable: true as const },
            },
            diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" as const, attemptNumber: command.attemptNumber },
          };
        }
        if (command.stage === "market_profile_vs_market") {
          reportStageCalls.push(command.stage);
          marketSecondCommands.push({ attemptNumber: command.attemptNumber, resumeWaitingOnly: command.resumeWaitingOnly });
          marketSecondAttempts += 1;
          if (marketSecondAttempts <= 3) return {
            kind: "retryable_infrastructure_error" as const,
            reason: "generation_in_progress",
            diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" as const, attemptNumber: command.attemptNumber },
          };
        }
        if (command.stage === "market_final_market_analysis") reportStageCalls.push(command.stage);
        if (command.stage === "companion_final_session_report") {
          reportStageCalls.push(command.stage);
          companionAttempts += 1;
          if (companionAttempts === 1) return {
            kind: "timeout" as const,
            operation: "deepseek_wait_for_bound_answer",
            diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" as const, attemptNumber: command.attemptNumber },
          };
        }
        return baseAi.runStage(command);
      },
    };

    const started = startedState({ postSessionAiCapabilities: true });
    const state = {
      ...started,
      deepSeekSpacePool: {
        spaceIds: ["deepseek-report"],
        assignments: {},
        statuses: { "deepseek-report": { state: "ready" as const } },
        currentSpaceId: "deepseek-report",
      },
      marketIntelligenceState: { ...started.marketIntelligenceState, terminalProcessingRequested: true, status: "queued" as const },
      companionState: { ...started.companionState, finalSessionReport: { ...started.companionState.finalSessionReport, status: "queued" as const } },
    };
    const market = await executeEffect(state, { type: "RUN_MARKET_INTELLIGENCE_REPORT" }, { hh: createFakeHhPort(), ai });
    const marketPayload = market.payload as { report: RuntimeState["marketIntelligenceState"]["report"]; unit: RuntimeState["marketIntelligenceState"]["sameChatUnit"] };
    const companion = await executeEffect({
      ...state,
      marketIntelligenceState: { ...state.marketIntelligenceState, status: "ready" as const, report: marketPayload.report, sameChatUnit: marketPayload.unit },
    }, { type: "RUN_COMPANION_FINAL_SESSION_REPORT" }, { hh: createFakeHhPort(), ai });

    expect(market.payload).toMatchObject({ report: { status: "ready" } });
    expect(companion.payload).toMatchObject({ report: { status: "ready" } });
    expect(reportStageCalls).toEqual([
      "market_final_market_analysis",
      "market_profile_vs_market",
      "market_profile_vs_market",
      "market_profile_vs_market",
      "market_profile_vs_market",
      "companion_final_session_report",
      "companion_final_session_report",
    ]);
    expect(marketSecondCommands).toEqual([
      { attemptNumber: 1, resumeWaitingOnly: undefined },
      { attemptNumber: 1, resumeWaitingOnly: true },
      { attemptNumber: 1, resumeWaitingOnly: true },
      { attemptNumber: 1, resumeWaitingOnly: true },
    ]);
    expect(setupCommandIds.filter((id) => id === DEEPSEEK_COMMAND_IDS.resetWithFreshChat)).toHaveLength(1);
  });

  it("restarts both market phases in a fresh Instant chat after provider busy", async () => {
    const baseAi = createFakeAiProviderPort();
    const setups: Array<{ spaceId?: string; responseMode: string }> = [];
    const stages: Array<{ stage: string; spaceId?: string }> = [];
    let secondCalls = 0;
    const ai = {
      ...baseAi,
      async prepareFreshChat(command: Parameters<typeof baseAi.prepareFreshChat>[0]) {
        setups.push({ spaceId: command.deepSeekSpaceId, responseMode: command.settings.responseMode });
        return baseAi.prepareFreshChat(command);
      },
      async runStage(command: Parameters<typeof baseAi.runStage>[0]) {
        stages.push({ stage: command.stage, spaceId: command.deepSeekSpaceId });
        if (command.stage !== "market_profile_vs_market") return baseAi.runStage(command);
        secondCalls += 1;
        if (secondCalls > 1) return baseAi.runStage(command);
        return {
          kind: "retryable_infrastructure_error" as const,
          reason: "provider_busy_instant_available",
          diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" as const, attemptNumber: command.attemptNumber },
        };
      },
    };
    const started = startedState({ postSessionAiCapabilities: true });
    const state = {
      ...started,
      deepSeekSpacePool: {
        spaceIds: ["deepseek-a", "deepseek-b"],
        assignments: {},
        statuses: {
          "deepseek-a": { state: "ready" as const },
          "deepseek-b": { state: "ready" as const },
        },
        currentSpaceId: "deepseek-a",
      },
      marketIntelligenceState: { ...started.marketIntelligenceState, terminalProcessingRequested: true, status: "queued" as const },
    };

    const result = await executeEffect(state, { type: "RUN_MARKET_INTELLIGENCE_REPORT" }, { hh: createFakeHhPort(), ai });

    expect(result.payload).toMatchObject({ report: { status: "ready" } });
    expect(stages).toEqual([
      { stage: "market_final_market_analysis", spaceId: "deepseek-a" },
      { stage: "market_profile_vs_market", spaceId: "deepseek-a" },
      { stage: "market_final_market_analysis", spaceId: "deepseek-b" },
      { stage: "market_profile_vs_market", spaceId: "deepseek-b" },
    ]);
    expect(setups).toHaveLength(2);
    expect(setups[1]).toEqual({ spaceId: "deepseek-b", responseMode: "instant" });
  });

  it("keeps a valid market first answer and retries only a malformed second answer in the same chat", async () => {
    const baseAi = createFakeAiProviderPort();
    const setupSpaces: Array<string | undefined> = [];
    const stageCalls: Array<{ stage: string; preSubmitAssistantCount?: number; preSubmitLatestAssistantHash?: string }> = [];
    let secondCalls = 0;
    const ai = {
      ...baseAi,
      async prepareFreshChat(command: Parameters<typeof baseAi.prepareFreshChat>[0]) {
        setupSpaces.push(command.deepSeekSpaceId);
        return baseAi.prepareFreshChat(command);
      },
      async runStage(command: Parameters<typeof baseAi.runStage>[0]) {
        stageCalls.push({
          stage: command.stage,
          preSubmitAssistantCount: command.preSubmitAssistantCount,
          preSubmitLatestAssistantHash: command.preSubmitLatestAssistantHash,
        });
        if (command.stage !== "market_profile_vs_market") return baseAi.runStage(command);
        secondCalls += 1;
        if (secondCalls > 1) return baseAi.runStage(command);
        return {
          kind: "success" as const,
          observation: {
            aiTaskId: command.aiTaskId,
            operationId: command.operationId,
            stage: command.stage,
            attemptNumber: command.attemptNumber,
            text: "   ",
            answerHash: "malformed_second_hash",
            bindingEvidence: { promptHash: command.promptHash, assistantAnswerIndex: 2, stable: true as const },
          },
          diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" as const, attemptNumber: command.attemptNumber },
        };
      },
    };
    const started = startedState({ postSessionAiCapabilities: true });
    const state = {
      ...started,
      deepSeekSpacePool: {
        spaceIds: ["deepseek-report"],
        assignments: {},
        statuses: { "deepseek-report": { state: "ready" as const } },
        currentSpaceId: "deepseek-report",
      },
      marketIntelligenceState: { ...started.marketIntelligenceState, terminalProcessingRequested: true, status: "queued" as const },
    };

    const result = await executeEffect(state, { type: "RUN_MARKET_INTELLIGENCE_REPORT" }, { hh: createFakeHhPort(), ai });
    const marketCalls = stageCalls.filter((call) => call.stage.startsWith("market_"));

    expect(result.payload).toMatchObject({ report: { status: "ready" } });
    expect(marketCalls.map((call) => call.stage)).toEqual([
      "market_final_market_analysis",
      "market_profile_vs_market",
      "market_profile_vs_market",
    ]);
    expect(marketCalls[2]).toMatchObject({
      preSubmitAssistantCount: 2,
      preSubmitLatestAssistantHash: "malformed_second_hash",
    });
    expect(setupSpaces).toEqual(["deepseek-report"]);
  });

  it("backs off and rotates eligible DeepSeek spaces for Companion report retries", async () => {
    const baseAi = createFakeAiProviderPort();
    const setupSpaces: Array<string | undefined> = [];
    const stageCalls: Array<{ spaceId?: string; calledAt: number }> = [];
    let calls = 0;
    const ai = {
      ...baseAi,
      async prepareFreshChat(command: Parameters<typeof baseAi.prepareFreshChat>[0]) {
        setupSpaces.push(command.deepSeekSpaceId);
        return baseAi.prepareFreshChat(command);
      },
      async runStage(command: Parameters<typeof baseAi.runStage>[0]) {
        if (command.stage !== "companion_final_session_report") return baseAi.runStage(command);
        stageCalls.push({ spaceId: command.deepSeekSpaceId, calledAt: Date.now() });
        calls += 1;
        if (calls > 1) return baseAi.runStage(command);
        return {
          kind: "success" as const,
          observation: {
            aiTaskId: command.aiTaskId,
            operationId: command.operationId,
            stage: command.stage,
            attemptNumber: command.attemptNumber,
            text: "   ",
            answerHash: "malformed_companion_hash",
            bindingEvidence: { promptHash: command.promptHash, assistantAnswerIndex: 1, stable: true as const },
          },
          diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" as const, attemptNumber: command.attemptNumber },
        };
      },
    };
    const started = startedState({ postSessionAiCapabilities: true });
    const state = {
      ...started,
      deepSeekSpacePool: {
        spaceIds: ["deepseek-a", "deepseek-b"],
        assignments: {},
        statuses: {
          "deepseek-a": { state: "ready" as const },
          "deepseek-b": { state: "ready" as const },
        },
        currentSpaceId: "deepseek-a",
      },
      marketIntelligenceState: { ...started.marketIntelligenceState, terminalProcessingRequested: true, status: "ready" as const },
      companionState: { ...started.companionState, finalSessionReport: { ...started.companionState.finalSessionReport, status: "queued" as const } },
    };

    const result = await executeEffect(state, { type: "RUN_COMPANION_FINAL_SESSION_REPORT" }, { hh: createFakeHhPort(), ai });

    expect(result.payload).toMatchObject({ report: { status: "ready" } });
    expect(setupSpaces).toEqual(["deepseek-a", "deepseek-b"]);
    expect(stageCalls.map((call) => call.spaceId)).toEqual(["deepseek-a", "deepseek-b"]);
    expect(stageCalls[1]!.calledAt - stageCalls[0]!.calledAt).toBeGreaterThanOrEqual(250);
  });

  it("parks a recoverable external throw instead of failing the session", async () => {
    const store = createMemoryRuntimeSessionStore();
    const ai = {
      ...createFakeAiProviderPort(),
      prepareFreshChat: async () => {
        throw new Error("deepseek_tab_open_failed:test");
      },
    };

    const state = await runDurableLoop(aiEnabledStartedState(), { hh: createFakeHhPort(), ai }, store);
    const lastEvent = state.events.at(-1);

    expect(state.sessionState).toBe("processing");
    expect(lastEvent?.type).toBe("SessionParked");
    expect(lastEvent?.payload).toMatchObject({
      record: {
        kind: "adapter_retry_delay",
        diagnostics: {
          reason: "deepseek_tab_open_failed:test",
          workflowEffectType: "DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE",
          recoveryReason: "effect_execution_threw",
        },
      },
    });
  });

  it("parks and retries transient hh search hydration blocks without poisoning the source collection", async () => {
    const store = createMemoryRuntimeSessionStore();
    const baseHh = createFakeHhPort();
    const hh = {
      ...baseHh,
      async collectSearchPage(command: Parameters<typeof baseHh.collectSearchPage>[0]) {
        return {
          kind: "success" as const,
          observation: {
            observationName: "ordinary_response_path_present" as const,
            candidates: [],
            ignoredCandidates: [],
            queueCandidates: [],
            normalizedPageUrl: command.url,
            hydrationReadiness: "parser_drift_or_hydration_timeout" as const,
            pagination: { currentVisiblePageNumber: 1, currentPageParam: 0, nextPageUrl: null, paginationPathMode: "final_page" as const },
            diagnostics: ["hydration_timeout" as const],
          },
          diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "medium" as const, url: command.url },
        };
      },
    };

    const state = await runDurableLoop(startedState(), { hh, ai: createFakeAiProviderPort() }, store);
    const lastEvent = state.events.at(-1);

    expect(lastEvent?.type).toBe("SessionParked");
    expect(state.sessionState).toBe("processing");
    expect(state.hhSourceCollection?.status).toBe("collecting");
    expect(lastEvent?.payload).toMatchObject({
      record: {
        kind: "adapter_retry_delay",
        diagnostics: { reason: "search_not_fully_hydrated" },
      },
    });
  });

  it("blocks DeepSeek vacancy stages when AI processing capability is not acceptance-enabled", async () => {
    let called = false;
    let prepared = false;
    const ai = {
      ...createFakeAiProviderPort(),
      async prepareFreshChat(...args: Parameters<ReturnType<typeof createFakeAiProviderPort>["prepareFreshChat"]>) {
        prepared = true;
        return createFakeAiProviderPort().prepareFreshChat(...args);
      },
      async runStage(...args: Parameters<ReturnType<typeof createFakeAiProviderPort>["runStage"]>) {
        called = true;
        return createFakeAiProviderPort().runStage(...args);
      },
    };

    const blockedState = await runDurableLoop(aiDisabledStartedState(), { hh: createFakeHhPort(), ai }, createMemoryRuntimeSessionStore(), 20);
    const blocked = blockedState.events.at(-1);

    expect(blocked?.type).toBe("RUNTIME_BLOCKED");
    expect(blocked?.payload).toMatchObject({ reason: "cap_ai_processing_not_enabled" });
    expect(prepared).toBe(false);
    expect(called).toBe(false);
  });

  it("does not report a DeepSeek bridge job as succeeded when AI capability blocks before adapter dispatch", async () => {
    let called = false;
    const ai = {
      ...createFakeAiProviderPort(),
      async runStage(...args: Parameters<ReturnType<typeof createFakeAiProviderPort>["runStage"]>) {
        called = true;
        return createFakeAiProviderPort().runStage(...args);
      },
    };

    const next = await runDurableLoop(aiDisabledStartedState(), { hh: createFakeHhPort(), ai }, createMemoryRuntimeSessionStore(), 20);
    const record = next.bridgeJobLedger.records.at(-1);

    expect(called).toBe(false);
    expect(next.events.at(-1)?.payload).toMatchObject({ reason: "cap_ai_processing_not_enabled" });
    expect(record).toMatchObject({ target: "deepseek", status: "failed", diagnostics: { failureReason: "cap_ai_processing_not_enabled" } });
  });

  it("blocks Market Intelligence when its dedicated capability is not acceptance-enabled", async () => {
    let called = false;
    const ai = {
      ...createFakeAiProviderPort(),
      async prepareFreshChat(...args: Parameters<ReturnType<typeof createFakeAiProviderPort>["prepareFreshChat"]>) {
        called = true;
        return createFakeAiProviderPort().prepareFreshChat(...args);
      },
    };
    const base = aiEnabledStartedState();
    const state = {
      ...base,
      capabilityFlags: setCapabilityFlag(
        base.capabilityFlags,
        "cap.market_intelligence.enabled",
        false,
        "not_ready",
        "2026-01-01T00:00:00.000Z",
      ),
      marketIntelligenceState: {
        ...base.marketIntelligenceState,
        terminalProcessingRequested: true,
        status: "queued" as const,
      },
    };

    const blocked = await executeEffect(state, { type: "RUN_MARKET_INTELLIGENCE_REPORT" }, { hh: createFakeHhPort(), ai });

    expect(blocked.type).toBe("RUNTIME_BLOCKED");
    expect(blocked.payload).toMatchObject({ reason: "cap_market_intelligence_not_enabled" });
    expect(called).toBe(false);
  });

  it("blocks Companion final report when its dedicated capability is not acceptance-enabled", async () => {
    let called = false;
    const ai = {
      ...createFakeAiProviderPort(),
      async prepareFreshChat(...args: Parameters<ReturnType<typeof createFakeAiProviderPort>["prepareFreshChat"]>) {
        called = true;
        return createFakeAiProviderPort().prepareFreshChat(...args);
      },
    };
    const base = aiEnabledStartedState();
    const state = {
      ...base,
      capabilityFlags: setCapabilityFlag(
        base.capabilityFlags,
        "cap.companion_ai.enabled",
        false,
        "not_ready",
        "2026-01-01T00:00:00.000Z",
      ),
      marketIntelligenceState: {
        ...base.marketIntelligenceState,
        terminalProcessingRequested: true,
        status: "ready" as const,
      },
      companionState: {
        ...base.companionState,
        finalSessionReport: {
          ...base.companionState.finalSessionReport,
          status: "queued" as const,
        },
      },
    };

    const blocked = await executeEffect(state, { type: "RUN_COMPANION_FINAL_SESSION_REPORT" }, { hh: createFakeHhPort(), ai });

    expect(blocked.type).toBe("RUNTIME_BLOCKED");
    expect(blocked.payload).toMatchObject({ reason: "cap_companion_ai_not_enabled" });
    expect(called).toBe(false);
  });

  it("keeps provider wait parked on wake until the blocker is verified clear", async () => {
    const store = createMemoryRuntimeSessionStore();
    const baseHh = createFakeHhPort();
    const hh = {
      ...baseHh,
      async inspectCurrentContext() {
        throw new Error("provider wait wake must not inspect hh context while parking remains uncleared");
      },
    };
    const orchestrator = createRuntimeOrchestrator({ hh, ai: createFakeAiProviderPort() }, store);
    const waiting = {
      ...startedState(),
      sessionState: "provider_unavailable_wait" as const,
      currentWakeReasonId: WAKE_REASON_ID_MAP.providerWaitContinue,
      providerHealthObservations: [{
        providerHealthObservationRecordId: "provider_wait_observation",
        provider: "deepseek_web" as const,
        status: "provider_unavailable" as const,
        observedAt: "2026-01-01T00:00:01.000Z",
        evidenceRefs: ["deepseek_provider_wait_fixture"],
      }],
    };

    const state = await orchestrator.wake(waiting, WAKE_REASON_ID_MAP.providerWaitContinue);

    expect(state.sessionState).toBe("provider_unavailable_wait");
    expect(state.parkingResumeLedger.records).toHaveLength(1);
    expect(state.parkingResumeLedger.records[0]).toMatchObject({
      kind: "provider_unavailable_wait",
      wakeReasonId: WAKE_REASON_ID_MAP.providerWaitContinue,
    });
    expect(state.parkingResumeLedger.records[0].resumedAt).toBeUndefined();
    expect(state.parkingResumeLedger.records[0].verifiedClearAt).toBeUndefined();
    expect(state.durableUnits).toHaveLength(0);
    expect(state.bridgeJobLedger.records).toHaveLength(0);
  });

  it("parks a lost DeepSeek chat and resets current-vacancy AI work for a clean retry", async () => {
    const store = createMemoryRuntimeSessionStore();
    const state = await runDurableLoop(fullResponseEnabledStartedState(), { hh: createFakeHhPort(), ai: createStage2DeepSeekContextLossAiPort() }, store, 30);
    const parked = state.events.at(-1);

    expect(parked?.type).toBe("SessionParked");
    expect(parked?.payload).toMatchObject({
      resetCurrentVacancyAiWork: true,
      record: {
        kind: "provider_unavailable_wait",
        diagnostics: { reason: "deepseek_document_unavailable" },
      },
    });
    expect(state.sessionState).toBe("provider_unavailable_wait");
    expect(state.activeVacancyUnit).toBeDefined();
    expect(state.currentVacancy).toBeUndefined();
    expect(state.currentVacancyObservation).toBeUndefined();
    expect(state.stage1).toBeUndefined();
    expect(state.stage2PlanningText).toBeUndefined();
    expect(state.coverLetterText).toBeUndefined();
    expect(state.vacancyUnitState).toBe("discovered");
    expect(state.parkingResumeLedger.records.at(-1)).toMatchObject({
      kind: "provider_unavailable_wait",
      wakeReasonId: WAKE_REASON_ID_MAP.providerWaitContinue,
    });
    expect(state.aiAttemptRecords.at(-1)).toMatchObject({
      stage: "stage2_response_plan",
      providerHealthStatus: "provider_unavailable",
      validatorOutcome: { accepted: false, reason: "deepseek_document_unavailable" },
    });
  });

  it("classifies interrupted external effects as recoverable durable units", () => {
    const interrupted = {
      ...startedState(),
      durableUnits: [{
        durableUnitId: "du_interrupted",
        sessionId: "session_durable_1",
        correlationId: "corr_session_durable_1",
        effectKind: "external_adapter_effect" as const,
        effect: { type: "HH_COLLECT_CURRENT_SOURCE" as const },
        status: "effect_in_flight" as const,
        phase: "effect" as const,
        attemptNumber: 1,
        evidenceRefs: [],
        diagnostics: {},
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:01.000Z",
      }],
    };

    const decision = decideDurableUnitRecovery(interrupted, "2026-01-01T00:00:02.000Z");
    expect(decision.kind).toBe("retry_adapter_effect");
    expect(decision.reasonCode).toBe("external_effect_interrupted_after_before_persist");
  });

  it("does not blindly retry interrupted response mutation effects", () => {
    const interruptedFlow = {
      ...startedState(),
      durableUnits: [{
        durableUnitId: "du_interrupted_response_flow",
        sessionId: "session_durable_1",
        correlationId: "corr_session_durable_1",
        effectKind: "external_adapter_effect" as const,
        effect: { type: "HH_EXECUTE_RESPONSE_FLOW" as const },
        status: "effect_in_flight" as const,
        phase: "effect" as const,
        attemptNumber: 1,
        evidenceRefs: ["submit_attempt:unknown_after_wake"],
        diagnostics: {},
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:01.000Z",
      }],
    };

    expect(decideDurableUnitRecovery(interruptedFlow, "2026-01-01T00:00:02.000Z")).toMatchObject({
      kind: "fail_with_unresolved_action",
      reasonCode: "response_flow_retry_uncertainty",
    });
  });

  it.each(["persisted_before_effect", "effect_in_flight", "effect_failed", "recovery_required"] as const)(
    "lets Reset clear local session state while submit uncertainty remains external history in %s",
    (status) => {
      const initial = startedState();
      const durableUnitId = `du_restart_submit_${status}`;
      const bridgeJobId = `bridge_restart_submit_${status}`;
      const uncertain: RuntimeState = {
        ...initial,
        durableUnits: [{
          durableUnitId,
          sessionId: initial.sessionId,
          correlationId: initial.correlationId,
          effectKind: "external_adapter_effect",
          effect: { type: "HH_EXECUTE_RESPONSE_FLOW" },
          status,
          phase: "effect",
          bridgeJobId,
          attemptNumber: 1,
          evidenceRefs: ["submit_attempt:unknown_after_restart"],
          diagnostics: {},
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:01.000Z",
        }],
        bridgeJobLedger: {
          envelopes: [{
            bridgeJobId,
            sessionId: initial.sessionId,
            correlationId: initial.correlationId,
            controlEpoch: initial.controlEpoch,
            commandId: HH_COMMAND_IDS.executeResponseFlow,
            tabId: 7,
            executionWorld: "isolated",
            frameMetadata: { tabId: 7, executionWorld: "isolated" },
            timeoutMs: 30_000,
            cancellation: { cancellationKey: `cancel_${bridgeJobId}` },
            attempt: 1,
            diagnostics: { workflowEffectType: "HH_EXECUTE_RESPONSE_FLOW" },
            payload: { commandId: HH_COMMAND_IDS.executeResponseFlow },
            createdAt: "2026-01-01T00:00:00.000Z",
          }],
          records: [],
        },
      };

      expect(buildRuntimeTruthProjection(uncertain, "2026-01-01T00:00:02.000Z").controls.canRestart).toBe(true);

      const reset = restartSession(uncertain, {
        commandId: RUNTIME_COMMAND_ID_MAP.restartSession,
        commandInstanceId: `cmd_restart_submit_${status}`,
        sessionId: initial.sessionId,
        issuedAt: "2026-01-01T00:00:02.000Z",
        payload: { reason: "user_requested_restart" },
      });

      expect(reset.sessionState).toBe("restarted_by_user");
      expect(reset.controlEpoch).toBe(initial.controlEpoch + 1);
      expect(reset.events).toEqual([]);
      expect(reset.durableUnits).toEqual([]);
      expect(reset.bridgeJobLedger).toEqual({ envelopes: [], records: [] });
      expect(buildRuntimeTruthProjection(reset, "2026-01-01T00:00:02.000Z").controls.canStartFresh).toBe(true);
    },
  );

  it("prioritizes an older unsafe mutation over a newer safe unresolved unit", () => {
    const initial = startedState();
    const unsafeFirst: RuntimeState = {
      ...initial,
      durableUnits: [
        {
          durableUnitId: "du_unsafe_submit_first",
          sessionId: initial.sessionId,
          correlationId: initial.correlationId,
          effectKind: "external_adapter_effect",
          effect: { type: "HH_EXECUTE_RESPONSE_FLOW" },
          status: "effect_in_flight",
          phase: "effect",
          attemptNumber: 1,
          evidenceRefs: ["submit_attempt:unknown"],
          diagnostics: {},
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:01.000Z",
        },
        {
          durableUnitId: "du_safe_collect_second",
          sessionId: initial.sessionId,
          correlationId: initial.correlationId,
          effectKind: "external_adapter_effect",
          effect: { type: "HH_COLLECT_CURRENT_SOURCE" },
          status: "effect_in_flight",
          phase: "effect",
          attemptNumber: 1,
          evidenceRefs: [],
          diagnostics: {},
          createdAt: "2026-01-01T00:00:02.000Z",
          updatedAt: "2026-01-01T00:00:03.000Z",
        },
      ],
    };

    expect(decideDurableUnitRecovery(unsafeFirst, "2026-01-01T00:00:04.000Z")).toMatchObject({
      kind: "fail_with_unresolved_action",
      reasonCode: "response_flow_retry_uncertainty",
      durableUnitId: "du_unsafe_submit_first",
    });
    expect(buildRuntimeTruthProjection(unsafeFirst, "2026-01-01T00:00:04.000Z").counters.unresolvedDurableUnits).toBe(2);
  });
});

function fullResponseSnapshot(sessionId: string, createdAt: string): SessionSnapshot {
  return {
    sessionSnapshotId: "snapshot_durable_prompt_identity",
    sessionId,
    mode: "collect_plus_process_plus_respond",
    sessionPlan: {
      planId: "plan_durable_prompt_identity",
      name: "Prompt identity",
      createdAt,
      updatedAt: createdAt,
      launchKind: "planned_sources",
      sources: [],
      validationSummary: {},
      sourceStats: {},
    },
    candidateProfile: {
      candidateProfileId: "candidate_durable_prompt_identity",
      searchStrategy: "B2B sales leadership roles",
      marketOffer: "I build sales teams and repeatable revenue systems.",
      desiredPrice: "300k RUB and above",
      stopFactors: "Gambling and grey-market roles.",
      contacts: "candidate@example.com",
      coverLetterStylePreferences: null,
      updatedAt: createdAt,
    },
    fitContract: testFitContract(),
    createdAt,
    sourceOfTruthEventSeq: 1,
    aiDataTransferConsentAccepted: true,
    finalSelectedSettingsPreviewAccepted: true,
  };
}
