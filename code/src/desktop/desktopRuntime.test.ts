import { describe, expect, it, vi } from "vitest";
import { DesktopRuntime, desktopIdleWakeDelayMs, isRuntimeBindingLocked, parseDesktopRuntimeRequest, shouldContinueDesktopWake, shouldScheduleDesktopWake } from "../../electron/desktopRuntime";
import type { ElectronRuntimeBrowserPort } from "../../electron/electronRuntimePorts";
import { SESSION_STATES } from "../domain/session/SessionState";
import type { BridgeJobEnvelope } from "../runtime/contracts/BridgeJobEnvelope";
import { createMemoryRuntimeSessionStore } from "../runtime/storage/RuntimeSessionStore";
import { createInitialRuntimeState } from "../runtime/state/RuntimeState";
import type { RuntimeState } from "../runtime/state/RuntimeState";
import type { CandidateCrmStore } from "../../electron/candidateCrmStore";
import { createDeepSeekSpacePool, quarantineDeepSeekSpace } from "../runtime/deepseek-space-pool/DeepSeekSpacePool";
import { testAiSessionSnapshot } from "../runtime/__tests__/fitContractTestFixture";

const NOW = "2026-07-11T12:00:00.000Z";

describe("desktop runtime trust boundary", () => {
  it("accepts only the narrow runtime bridge contract", () => {
    expect(parseDesktopRuntimeRequest({ kind: "runtime.projection" })).toEqual({ kind: "runtime.projection" });
    expect(parseDesktopRuntimeRequest({ kind: "runtime.projection_head" })).toEqual({ kind: "runtime.projection_head" });
    expect(parseDesktopRuntimeRequest({ kind: "runtime.journal_page", snapshotId: "truth_session_42", afterSeq: 20.75, limit: 200 }))
      .toEqual({ kind: "runtime.journal_page", snapshotId: "truth_session_42", afterSeq: 20.75, limit: 200 });
    expect(parseDesktopRuntimeRequest({ kind: "runtime.results_page", snapshotId: "truth_session_42", offset: 500, limit: 500 }))
      .toEqual({ kind: "runtime.results_page", snapshotId: "truth_session_42", offset: 500, limit: 500 });
    expect(parseDesktopRuntimeRequest({
      kind: "runtime.command",
      command: {
        commandId: "start_or_resume",
        commandInstanceId: "start_1",
        sessionId: "session_1",
        issuedAt: "2026-07-11T12:00:00.000Z",
        payload: {},
      },
    })).toMatchObject({ kind: "runtime.command" });

    expect(() => parseDesktopRuntimeRequest({ kind: "runtime.command", command: { commandId: "arbitrary_code" } })).toThrow();
    expect(() => parseDesktopRuntimeRequest({ kind: "open.file", path: "C:\\secrets" })).toThrow();
    expect(() => parseDesktopRuntimeRequest({ kind: "runtime.journal_page", snapshotId: "truth", afterSeq: -1 })).toThrow();
    expect(() => parseDesktopRuntimeRequest({ kind: "runtime.results_page", snapshotId: "truth", offset: 1.5 })).toThrow();
    expect(() => parseDesktopRuntimeRequest({ kind: "runtime.results_page", snapshotId: "truth", limit: 501 })).toThrow();
    expect(() => parseDesktopRuntimeRequest({ kind: "runtime.results_page", snapshotId: "truth", offset: 0, accountSpaceId: "injected" })).toThrow();
    expect(() => parseDesktopRuntimeRequest({ kind: "runtime.projection", padding: "x".repeat(2 * 1024 * 1024) })).toThrow();
  });

  it("preserves the stale projection error code across the Electron runtime boundary", async () => {
    const runtime = new DesktopRuntime(browserFixture(), createMemoryRuntimeSessionStore());
    await runtime.initialize();

    await expect(runtime.handle({ kind: "runtime.journal_page", snapshotId: "stale_snapshot" }))
      .resolves.toMatchObject({ ok: false, errorCode: "runtime_projection_stale" });
    runtime.dispose();
  });

  it("does not clear an HH blocker until a newly created vacancy tab proves it gone", async () => {
    const store = createMemoryRuntimeSessionStore();
    const openFreshBoundPage = vi.fn(async () => ({ tabId: 55, url: "https://hh.ru/vacancy/42", title: "Captcha", active: false, loading: true }));
    const runBridge = vi.fn(async (_kind: string, _url: string | null, envelope: BridgeJobEnvelope) => ({
      bridgeJobId: envelope.bridgeJobId, sessionId: envelope.sessionId, correlationId: envelope.correlationId, commandId: envelope.commandId,
      target: "hh" as const, status: "succeeded" as const, startedAt: NOW, finishedAt: NOW, timeoutMs: envelope.timeoutMs,
      attempt: envelope.attempt, evidenceRefs: [], diagnostics: {},
      adapterCommandResult: {
        kind: "success" as const,
        observation: { observationName: "global_captcha_candidate", vacancy: { vacancyId: "42" } },
        diagnostics: { operationId: envelope.commandId, commandId: envelope.commandId, confidence: "high" as const, evidenceRefs: [] },
      },
    }));
    const browser: ElectronRuntimeBrowserPort = {
      ...browserFixture(), openFreshBoundPage, runBridge, showBoundPage: async () => undefined,
    };
    const runtime = new DesktopRuntime(browser, store);
    await runtime.initialize();
    const initial = createInitialRuntimeState("blocked-session", NOW);
    const parking = { parkingResumeRecordId: "parking-hh", sessionId: initial.sessionId, kind: "hh_blocked" as const, parkedSessionState: "hh_blocked" as const, queueCursor: 0, wakeReasonId: "wake.adapter_retry_delay" as const, conditionEvidenceRefs: [], parkedAt: NOW, diagnostics: { reason: "hh_captcha" } };
    await store.writeSession({
      ...initial,
      sessionState: "hh_blocked",
      queue: [{ vacancyId: "42", sourceId: "source", sourceAttributionKey: "source", url: "https://hh.ru/vacancy/42" }],
      parkingResumeLedger: { records: [parking] },
      events: [{ eventId: "SessionParked_1", eventSeq: 1, sessionId: initial.sessionId, correlationId: initial.correlationId, type: "SessionParked", occurredAt: NOW, payload: { vacancyId: "42", record: parking } }],
    });

    const response = await runtime.handle({ kind: "runtime.command", command: { commandId: "verify_blocker_resolution", commandInstanceId: "verify-1", sessionId: initial.sessionId, issuedAt: NOW, payload: {} } });

    expect(response).toMatchObject({ ok: false, errorCode: "blocker_still_present" });
    expect(openFreshBoundPage).toHaveBeenCalledWith("hh", "https://hh.ru/vacancy/42", undefined);
    expect(runBridge.mock.calls[0]?.[2].tabId).toBe(55);
    expect((await store.readSession(initial.sessionId))?.parkingResumeLedger.records[0]?.verifiedClearAt).toBeUndefined();
    runtime.dispose();
  });

  it("resumes immediately when a newly created HH tab proves the blocker gone", async () => {
    const store = createMemoryRuntimeSessionStore();
    const openFreshBoundPage = vi.fn(async () => ({ tabId: 56, url: "https://hh.ru/vacancy/42", title: "Vacancy", active: false, loading: true }));
    const runBridge = vi.fn(async (_kind: string, _url: string | null, envelope: BridgeJobEnvelope) => ({
      bridgeJobId: envelope.bridgeJobId, sessionId: envelope.sessionId, correlationId: envelope.correlationId, commandId: envelope.commandId,
      target: "hh" as const, status: "succeeded" as const, startedAt: NOW, finishedAt: NOW, timeoutMs: envelope.timeoutMs,
      attempt: envelope.attempt, evidenceRefs: [], diagnostics: {},
      adapterCommandResult: {
        kind: "success" as const,
        observation: { observationName: "ordinary_response_path_present", vacancy: { vacancyId: "42" } },
        diagnostics: { operationId: envelope.commandId, commandId: envelope.commandId, confidence: "high" as const, evidenceRefs: [] },
      },
    }));
    const browser: ElectronRuntimeBrowserPort = {
      ...browserFixture(), openFreshBoundPage, runBridge, showBoundPage: async () => undefined,
    };
    const runtime = new DesktopRuntime(browser, store);
    await runtime.initialize();
    const initial = createInitialRuntimeState("cleared-blocker-session", NOW);
    const parking = { parkingResumeRecordId: "parking-hh-cleared", sessionId: initial.sessionId, kind: "hh_blocked" as const, parkedSessionState: "processing" as const, queueCursor: 0, wakeReasonId: "wake.adapter_retry_delay" as const, conditionEvidenceRefs: [], parkedAt: NOW, diagnostics: { reason: "hh_captcha" } };
    await store.writeSession({
      ...initial,
      sessionState: "hh_blocked",
      queue: [{ vacancyId: "42", sourceId: "source", sourceAttributionKey: "source", url: "https://hh.ru/vacancy/42" }],
      parkingResumeLedger: { records: [parking] },
      events: [{ eventId: "SessionParked_1", eventSeq: 1, sessionId: initial.sessionId, correlationId: initial.correlationId, type: "SessionParked", occurredAt: NOW, payload: { vacancyId: "42", record: parking } }],
    });

    const response = await runtime.handle({ kind: "runtime.command", command: { commandId: "verify_blocker_resolution", commandInstanceId: "verify-cleared", sessionId: initial.sessionId, issuedAt: NOW, payload: {} } });

    expect(response).toMatchObject({ ok: true, projection: { status: "processing" } });
    expect((await store.readSession(initial.sessionId))?.parkingResumeLedger.records[0]).toMatchObject({ verifiedClearAt: NOW, resumedAt: NOW });
    expect(openFreshBoundPage).toHaveBeenCalledWith("hh", "https://hh.ru/vacancy/42", undefined);
    runtime.dispose();
  });
});

describe("desktop durable wake policy", () => {
  it("keeps active work scheduled but never spins an open parking record", () => {
    expect(shouldScheduleDesktopWake({ sessionState: "collecting" })).toBe(true);
    expect(shouldScheduleDesktopWake({ sessionState: "scheduled_wait" })).toBe(true);
    expect(shouldScheduleDesktopWake({ sessionState: "paused_by_user" })).toBe(false);

    const progressing = {
      sessionState: "collecting",
      events: [{}],
      parkingResumeLedger: { records: [] },
    } as unknown as RuntimeState;
    const parked = {
      ...progressing,
      sessionState: "scheduled_wait",
      parkingResumeLedger: { records: [{ resumedAt: undefined }] },
    } as unknown as RuntimeState;

    expect(shouldContinueDesktopWake(0, progressing)).toBe(true);
    expect(shouldContinueDesktopWake(0, parked)).toBe(false);
    expect(shouldContinueDesktopWake(1, progressing)).toBe(false);
    expect(desktopIdleWakeDelayMs({
      parkingResumeLedger: { records: [] },
      turboRuntime: { enabled: true, startedAt: NOW, nextMutationLaneIndex: 0, lanes: [{ laneId: "lane", deepSeekSpaceId: "space", status: "running", committedEventCount: 0, runtime: { parkingResumeLedger: { records: [{ resumeAfter: "2026-07-11T12:00:30.000Z" }] } } as RuntimeState }] },
    }, Date.parse(NOW))).toBe(30_000);
  });

  it("rejects a stale in-memory wake after a newer user control epoch", async () => {
    const store = createMemoryRuntimeSessionStore();
    const initial = createInitialRuntimeState("session_1", NOW);
    await store.writeSession({ ...initial, sessionState: "paused_by_user", controlEpoch: 1 });

    await expect(store.writeSession(initial)).rejects.toThrow("runtime_session_stale_control_epoch");
    expect(await store.readSession(initial.sessionId)).toMatchObject({ sessionState: "paused_by_user", controlEpoch: 1 });
  });

  it("keeps persisted work paused and continuable after the browser reopens", async () => {
    const store = createMemoryRuntimeSessionStore();
    const initial = createInitialRuntimeState("session_1", NOW);
    await store.writeSession({
      ...initial,
      sessionState: "processing",
      bridgeJobLedger: { envelopes: [openBridgeEnvelope()], records: [] },
    });
    const browser = browserFixture();
    const archiveRuntimeState = vi.fn(async () => undefined);
    const runtime = new DesktopRuntime(browser, store, () => undefined, {
      store: { readEntities: vi.fn(async () => []), upsertEntities: vi.fn(async () => undefined) } as unknown as CandidateCrmStore,
      currentHhSpaceId: () => null,
      currentHhSubjectKey: async () => null,
      archiveRuntimeState,
      onError: vi.fn(),
    });

    await runtime.initialize();

    // Очередь и курсор переживают перезапуск: продолжать сессию человек будет
    // кнопкой, а не начинать заново.
    expect(await store.readSession(initial.sessionId)).toMatchObject({ sessionState: "paused_by_user", controlEpoch: 1 });
    expect(browser.runBridge).not.toHaveBeenCalled();
    expect(browser.cancelPageAgentJobs).toHaveBeenCalledWith(expect.objectContaining({ reason: "pause_session", controlEpoch: 1 }));
    expect(archiveRuntimeState).toHaveBeenCalledWith(expect.objectContaining({ sessionId: initial.sessionId, sessionState: "paused_by_user" }));
    runtime.dispose();
  });

  it("keeps completed session results when the browser reopens", async () => {
    const store = createMemoryRuntimeSessionStore();
    const initial = createInitialRuntimeState("session_done", NOW);
    await store.writeSession({
      ...initial,
      sessionState: "done",
      queue: [{ vacancyId: "vacancy_done" }] as never,
      queueCursor: 1,
    });
    const runtime = new DesktopRuntime(browserFixture(), store);

    await runtime.initialize();

    expect(await store.readSession(initial.sessionId)).toMatchObject({ sessionState: "done", controlEpoch: 0, queueCursor: 1 });
    runtime.dispose();
  });

  it("releases session-owned page agents after a natural completion", async () => {
    const store = createMemoryRuntimeSessionStore();
    const browser = browserFixture();
    const runtime = new DesktopRuntime(browser, store);
    await runtime.initialize();
    const initial = createInitialRuntimeState("session_natural_done", NOW);
    await store.writeSession({
      ...initial,
      mode: "collect",
      sessionState: "paused_by_user",
      sourceBatch: { sourceBatchId: "source_batch_done", sources: [], createdAt: NOW },
      queueFreeze: {
        queueFreezeId: "queue_freeze_done",
        sourceBatchId: "source_batch_done",
        frozenAt: NOW,
        frozen: true,
        queue: [],
        excludedCandidates: [],
        sourceStats: [],
        sourceAttributionRefsByVacancyId: [],
        duplicateGroups: [],
      },
      sessionSnapshot: {
        sessionSnapshotId: "snapshot_natural_done",
        sessionId: initial.sessionId,
        mode: "collect",
        sessionPlan: { planId: "plan_natural_done", name: "Done", createdAt: NOW, updatedAt: NOW, launchKind: "current_context", sources: [], validationSummary: {}, sourceStats: {} },
        createdAt: NOW,
        sourceOfTruthEventSeq: 0,
        aiDataTransferConsentAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
      },
    });

    await runtime.handle({
      kind: "runtime.command",
      command: { commandId: "start_or_resume", commandInstanceId: "resume_to_done", sessionId: initial.sessionId, issuedAt: NOW, payload: {} },
    });

    await vi.waitFor(() => expect(browser.cancelPageAgentJobs).toHaveBeenCalledWith({
      sessionId: initial.sessionId,
      controlEpoch: Number.MAX_SAFE_INTEGER,
      reason: "pause_session",
    }));
    expect(["done", "done_with_unresolved_items", "failed_with_unresolved_action"])
      .toContain((await store.readSession(initial.sessionId))?.sessionState);
    runtime.dispose();
  });

  it("reports an unexpected pump failure once instead of swallowing or rescheduling it", async () => {
    const store = createMemoryRuntimeSessionStore();
    const onUnexpectedPumpError = vi.fn();
    const runtime = new DesktopRuntime(browserFixture(), store, () => undefined, undefined, onUnexpectedPumpError);
    await runtime.initialize();
    store.readActiveSessionId = vi.fn(async () => { throw new Error("sqlite_read_failed"); });

    await runtime.handle({
      kind: "runtime.command",
      command: {
        commandId: "start_or_resume",
        commandInstanceId: "start_pump_failure",
        sessionId: "session_pump_failure",
        issuedAt: NOW,
        payload: { mode: "collect" },
      },
    });

    await vi.waitFor(() => expect(onUnexpectedPumpError).toHaveBeenCalledWith(expect.objectContaining({ message: "sqlite_read_failed" })));
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(onUnexpectedPumpError).toHaveBeenCalledOnce();
    expect(runtime.runtimeWorkActive()).toBe(false);
    runtime.dispose();
  });
});

describe("desktop runtime binding guard", () => {
  it("locks every live or resumable state and unlocks only fresh-start states", () => {
    const unlockedStates = new Set<RuntimeState["sessionState"]>([
      "planned",
      "start_blocked",
      "restarted_by_user",
      "done",
      "done_with_unresolved_items",
    ]);

    for (const sessionState of SESSION_STATES) {
      expect(isRuntimeBindingLocked({ sessionState }), sessionState).toBe(!unlockedStates.has(sessionState));
    }
  });

  it("leaves a persisted paused session untouched on browser reopen", async () => {
    const store = createMemoryRuntimeSessionStore();
    await store.writeSession({ ...createInitialRuntimeState("session_1", NOW), sessionState: "paused_by_user" });
    const runtime = new DesktopRuntime(browserFixture(), store);

    await runtime.initialize();

    // Сессия жива и держит свои аккаунты: сменить привязку можно после сброса.
    expect(runtime.runtimeBindingLocked()).toBe(true);
    expect(await store.readSession("session_1")).toMatchObject({ sessionState: "paused_by_user", controlEpoch: 0 });
    await expect(runtime.assertRuntimeBindingMutable()).rejects.toThrow("runtime_binding_locked");
    runtime.dispose();
  });

  it("allows binding changes before a session starts", async () => {
    const runtime = new DesktopRuntime(browserFixture(), createMemoryRuntimeSessionStore());

    await runtime.initialize();

    expect(runtime.runtimeBindingLocked()).toBe(false);
    await expect(runtime.assertRuntimeBindingMutable()).resolves.toBeUndefined();
    runtime.dispose();
  });

  it("rejects a full start before state changes when no ready DeepSeek Space was selected", async () => {
    const browser = browserFixture();
    browser.getBoundPage = async (kind) => {
      if (kind === "deepseek") throw new Error("runtime_space_not_bound");
      return { tabId: 1, url: "https://hh.ru/", title: "HH", active: false, loading: false };
    };
    const store = createMemoryRuntimeSessionStore();
    const runtime = new DesktopRuntime(browser, store);
    await runtime.initialize();

    const response = await runtime.handle({
      kind: "runtime.command",
      command: {
        commandId: "start_or_resume",
        commandInstanceId: "start_missing_deepseek",
        sessionId: "session_1",
        issuedAt: NOW,
        payload: { mode: "collect_plus_process_plus_respond" },
      },
    });

    expect(response).toEqual({ ok: false, errorCode: "deepseek_accounts_missing", message: "Выберите хотя бы один готовый аккаунт DeepSeek на шаге запуска." });
    expect(await store.readSession("session_1")).toBeUndefined();
    runtime.dispose();
  });

  it("waits for Candidate CRM to yield the browser lane before committing Start", async () => {
    const gate = deferredPromise();
    const beforeAutoApplyStart = vi.fn(() => gate.promise);
    const store = createMemoryRuntimeSessionStore();
    const runtime = new DesktopRuntime(browserFixture(), store, () => undefined, {
      store: {} as CandidateCrmStore,
      currentHhSpaceId: () => null,
      currentHhSubjectKey: async () => null,
      beforeAutoApplyStart,
      onError: vi.fn(),
    });
    await runtime.initialize();

    const handling = runtime.handle({
      kind: "runtime.command",
      command: { commandId: "start_or_resume", commandInstanceId: "start_after_crm_yield", sessionId: "session_1", issuedAt: NOW, payload: { mode: "collect" } },
    });
    await vi.waitFor(() => expect(beforeAutoApplyStart).toHaveBeenCalledOnce());

    expect(await store.readSession("session_1")).toBeUndefined();
    gate.resolve();
    await handling;

    expect(await store.readSession("session_1")).toBeDefined();
    runtime.dispose();
  });

  it("rechecks every selected DeepSeek Space at start and rejects a stale login", async () => {
    const browser = browserFixture();
    const deepSeekSpaceId = "22222222-2222-4222-8222-222222222222";
    browser.inspectDeepSeekSpaces = async () => [{ spaceId: deepSeekSpaceId, label: "DeepSeek 1", status: "login_required", reason: "login_required" }];
    const store = createMemoryRuntimeSessionStore();
    const beforeAutoApplyStart = vi.fn(async () => undefined);
    const runtime = new DesktopRuntime(browser, store, () => undefined, {
      store: {} as CandidateCrmStore,
      currentHhSpaceId: () => null,
      currentHhSubjectKey: async () => null,
      beforeAutoApplyStart,
      onError: vi.fn(),
    });
    await runtime.initialize();

    const response = await runtime.handle({
      kind: "runtime.command",
      command: {
        commandId: "start_or_resume",
        commandInstanceId: "start_stale_deepseek_login",
        sessionId: "session_1",
        issuedAt: NOW,
        payload: {
          mode: "collect_plus_process",
          sessionSnapshot: { mode: "collect_plus_process", deepSeekSpaceIds: [deepSeekSpaceId] },
        },
      },
    });

    expect(response).toEqual({
      ok: false,
      errorCode: "deepseek_accounts_not_ready",
      message: "Ни один выбранный аккаунт DeepSeek сейчас не готов. Восстановите вход или дождитесь окончания охлаждения и повторите запуск.",
    });
    expect(await store.readSession("session_1")).toBeUndefined();
    expect(beforeAutoApplyStart).not.toHaveBeenCalled();
    runtime.dispose();
  });

  it("starts a fresh revolver with the ready subset when another selected DeepSeek account drops out", async () => {
    const unavailableId = "22222222-2222-4222-8222-222222222222";
    const readyId = "33333333-3333-4333-8333-333333333333";
    const browser = browserFixture();
    const beforeAutoApplyStart = vi.fn(async () => undefined);
    browser.inspectDeepSeekSpaces = vi.fn(async () => {
      expect(beforeAutoApplyStart).not.toHaveBeenCalled();
      return [
        { spaceId: unavailableId, label: "DeepSeek 1", status: "login_required" as const, reason: "login_required" as const },
        { spaceId: readyId, label: "DeepSeek 2", status: "ready" as const },
      ];
    });
    const store = createMemoryRuntimeSessionStore();
    const runtime = new DesktopRuntime(browser, store, () => undefined, {
      store: {} as CandidateCrmStore,
      currentHhSpaceId: () => null,
      currentHhSubjectKey: async () => null,
      beforeAutoApplyStart,
      onError: vi.fn(),
    });
    await runtime.initialize();

    await runtime.handle({
      kind: "runtime.command",
      command: {
        commandId: "start_or_resume",
        commandInstanceId: "start_ready_subset",
        sessionId: "session_ready_subset",
        issuedAt: NOW,
        payload: {
          mode: "collect_plus_process",
          externalAiConsentAccepted: true,
          candidateProfileContextAccepted: true,
          finalSelectedSettingsPreviewAccepted: true,
          sessionSnapshot: {
            ...testAiSessionSnapshot("session_ready_subset", "collect_plus_process", NOW),
            sessionSnapshotId: "snapshot_ready_subset",
            sessionPlan: { planId: "plan_ready_subset", name: "Ready subset", createdAt: NOW, updatedAt: NOW, launchKind: "current_context", sources: [], validationSummary: {}, sourceStats: {} },
            deepSeekSpaceIds: [unavailableId, readyId],
          },
        },
      },
    });

    expect(beforeAutoApplyStart).toHaveBeenCalledOnce();

    expect((await store.readSession("session_ready_subset"))?.deepSeekSpacePool).toMatchObject({
      spaceIds: [unavailableId, readyId],
      statuses: {
        [unavailableId]: { state: "login_required" },
        [readyId]: { state: "ready" },
      },
    });
    runtime.dispose();
  });

  it("rejects duplicate DeepSeek Space IDs instead of silently normalizing the start request", async () => {
    const deepSeekSpaceId = "22222222-2222-4222-8222-222222222222";
    const browser = browserFixture();
    browser.inspectDeepSeekSpaces = async () => [{ spaceId: deepSeekSpaceId, label: "DeepSeek 1", status: "ready" }];
    const runtime = new DesktopRuntime(browser, createMemoryRuntimeSessionStore());
    await runtime.initialize();

    const response = await runtime.handle({
      kind: "runtime.command",
      command: {
        commandId: "start_or_resume",
        commandInstanceId: "start_duplicate_deepseek",
        sessionId: "session_1",
        issuedAt: NOW,
        payload: { mode: "collect_plus_process", sessionSnapshot: { mode: "collect_plus_process", deepSeekSpaceIds: [deepSeekSpaceId, deepSeekSpaceId] } },
      },
    });

    expect(response).toEqual({ ok: false, errorCode: "deepseek_accounts_invalid", message: "Список аккаунтов DeepSeek повреждён. Вернитесь на шаг аккаунтов и выберите их заново." });
    runtime.dispose();
  });

  it("refuses Resume when the HH subject no longer matches the session lease", async () => {
    const expectedSubject = `hh_subject_v2_${"a".repeat(64)}`;
    const liveSubject = `hh_subject_v2_${"b".repeat(64)}`;
    const store = createMemoryRuntimeSessionStore();
    const runtime = new DesktopRuntime(browserFixture(), store, () => undefined, {
      store: {} as CandidateCrmStore,
      currentHhSpaceId: () => "hh-1",
      currentHhSubjectKey: async () => liveSubject,
      onError: vi.fn(),
    });
    await runtime.initialize();
    const state = createInitialRuntimeState("session_subject_lease", NOW);
    await store.writeSession({
      ...state,
      sessionState: "paused_by_user",
      sessionSnapshot: {
        sessionSnapshotId: "snapshot_subject_lease",
        sessionId: state.sessionId,
        mode: state.mode,
        sessionPlan: {
          planId: "plan_subject_lease",
          name: "Subject lease test",
          createdAt: NOW,
          updatedAt: NOW,
          launchKind: "current_context",
          sources: [],
          validationSummary: {},
          sourceStats: {},
        },
        hhSpaceId: "hh-1",
        hhSubjectKey: expectedSubject,
        createdAt: NOW,
        sourceOfTruthEventSeq: 0,
        aiDataTransferConsentAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
      },
    });

    const response = await runtime.handle({
      kind: "runtime.command",
      command: { commandId: "start_or_resume", commandInstanceId: "resume_subject_lease", sessionId: state.sessionId, issuedAt: NOW, payload: {} },
    });

    expect(response).toEqual({
      ok: false,
      errorCode: "hh_identity_changed",
      message: "Аккаунт HH изменился после запуска сессии. Верните исходный аккаунт или сбросьте сессию и запустите новую.",
    });
    expect(await store.readSession(state.sessionId)).toMatchObject({ sessionState: "paused_by_user", controlEpoch: 0 });
    runtime.dispose();
  });

  it("refuses Resume when the HH identity probe is inconclusive", async () => {
    const expectedSubject = `hh_subject_v2_${"a".repeat(64)}`;
    const store = createMemoryRuntimeSessionStore();
    const runtime = new DesktopRuntime(browserFixture(), store, () => undefined, {
      store: {} as CandidateCrmStore,
      currentHhSpaceId: () => "hh-1",
      currentHhSubjectKey: async () => null,
      onError: vi.fn(),
    });
    await runtime.initialize();
    const state = createInitialRuntimeState("session_subject_probe_inconclusive", NOW);
    await store.writeSession({
      ...state,
      mode: "collect",
      sessionState: "paused_by_user",
      sessionSnapshot: {
        sessionSnapshotId: "snapshot_subject_probe_inconclusive",
        sessionId: state.sessionId,
        mode: "collect",
        sessionPlan: { planId: "plan_subject_probe_inconclusive", name: "Transient identity probe", createdAt: NOW, updatedAt: NOW, launchKind: "current_context", sources: [], validationSummary: {}, sourceStats: {} },
        hhSpaceId: "hh-1",
        hhSubjectKey: expectedSubject,
        createdAt: NOW,
        sourceOfTruthEventSeq: 0,
        aiDataTransferConsentAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
      },
    });

    const response = await runtime.handle({
      kind: "runtime.command",
      command: { commandId: "start_or_resume", commandInstanceId: "resume_subject_probe_inconclusive", sessionId: state.sessionId, issuedAt: NOW, payload: {} },
    });

    expect(response).toEqual({
      ok: false,
      errorCode: "hh_identity_changed",
      message: "Аккаунт HH изменился после запуска сессии. Верните исходный аккаунт или сбросьте сессию и запустите новую.",
    });
    expect(await store.readSession(state.sessionId)).toMatchObject({ sessionState: "paused_by_user", controlEpoch: 0 });
    runtime.dispose();
  });

  it("refuses Resume when trusted Candidate Knowledge changed after the session froze", async () => {
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    const candidateProfile = { candidateProfileId: "profile-1", searchStrategy: "strategy", marketOffer: "offer", desiredPrice: "price", stopFactors: "none", contacts: "contacts", coverLetterStylePreferences: null, updatedAt: NOW };
    const frozenFact = { schemaVersion: 2 as const, factId: "salary", scope: "candidate_owner" as const, question: "Salary", answer: "200000", provenance: { authoredBy: "candidate" as const, stability: "stable" as const, confirmedAt: NOW }, updatedAt: NOW };
    const store = createMemoryRuntimeSessionStore();
    const crmStore = {
      readEntities: vi.fn(async () => [{
        entityKey: "salary", entityType: "candidate_memory", accountSpaceId: "global", observedAt: NOW,
        payload: { schemaVersion: 2, scope: "candidate_owner", questionTitle: "Salary", answer: "250000", authoredBy: "candidate", stability: "stable", confirmedAt: NOW, updatedAt: NOW },
      }]),
    } as unknown as CandidateCrmStore;
    const beforeAutoApplyStart = vi.fn(async () => undefined);
    const runtime = new DesktopRuntime(browserFixture(), store, () => undefined, {
      store: crmStore,
      currentHhSpaceId: () => "hh-1",
      currentHhSubjectKey: async () => subject,
      readCandidateProfile: async () => candidateProfile,
      beforeAutoApplyStart,
      onError: vi.fn(),
    });
    await runtime.initialize();
    const state = createInitialRuntimeState("session_candidate_context_lease", NOW);
    await store.writeSession({
      ...state,
      mode: "collect",
      sessionState: "paused_by_user",
      sessionSnapshot: {
        sessionSnapshotId: "snapshot_candidate_context_lease",
        sessionId: state.sessionId,
        mode: "collect",
        sessionPlan: { planId: "plan_candidate_context_lease", name: "Candidate context lease", createdAt: NOW, updatedAt: NOW, launchKind: "current_context", sources: [], validationSummary: {}, sourceStats: {} },
        hhSpaceId: "hh-1",
        hhSubjectKey: subject,
        candidateProfile,
        confirmedCandidateFacts: [frozenFact],
        createdAt: NOW,
        sourceOfTruthEventSeq: 0,
        aiDataTransferConsentAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
      },
    });

    const response = await runtime.handle({ kind: "runtime.command", command: { commandId: "start_or_resume", commandInstanceId: "resume_candidate_context_lease", sessionId: state.sessionId, issuedAt: NOW, payload: {} } });

    expect(response).toEqual({
      ok: false,
      errorCode: "candidate_context_changed_restart_required",
      message: "Профиль или подтверждённые знания кандидата изменились. Сбросьте текущую сессию и запустите новую с обновлённым контекстом.",
    });
    expect(await store.readSession(state.sessionId)).toMatchObject({ sessionState: "paused_by_user", controlEpoch: 0 });
    expect(beforeAutoApplyStart).not.toHaveBeenCalled();
    runtime.dispose();
  });

  it("rechecks shared DeepSeek health on Resume without clearing session quarantine", async () => {
    const store = createMemoryRuntimeSessionStore();
    const browser = browserFixture();
    browser.inspectDeepSeekSpaces = vi.fn(async () => [
      { spaceId: "deepseek_1", label: "DeepSeek 1", status: "ready" as const },
      { spaceId: "deepseek_2", label: "DeepSeek 2", status: "ready" as const },
      { spaceId: "deepseek_3", label: "DeepSeek 3", status: "cooldown" as const, reason: "provider_blocker" as const, retryAt: "2026-07-13T13:00:00.000Z" },
    ]);
    const runtime = new DesktopRuntime(browser, store);
    await runtime.initialize();
    const initial = createInitialRuntimeState("session_resume_health", NOW);
    const pool = quarantineDeepSeekSpace(createDeepSeekSpacePool(["deepseek_1", "deepseek_2", "deepseek_3"]), "deepseek_1", "bad_answer", NOW);
    await store.writeSession({ ...initial, mode: "collect_plus_process", sessionState: "paused_by_user", deepSeekSpacePool: pool });

    await runtime.handle({
      kind: "runtime.command",
      command: { commandId: "start_or_resume", commandInstanceId: "resume_health", sessionId: initial.sessionId, issuedAt: NOW, payload: {} },
    });

    const resumed = await store.readSession(initial.sessionId);
    expect(browser.inspectDeepSeekSpaces).toHaveBeenCalledOnce();
    expect(resumed?.deepSeekSpacePool.statuses).toMatchObject({
      deepseek_1: { state: "quarantined", reason: "bad_answer" },
      deepseek_2: { state: "ready" },
      deepseek_3: { state: "cooldown", reason: "provider_blocker" },
    });
    runtime.dispose();
  });

  it("runs user-enabled resume upkeep without requiring release-evidence authority", async () => {
    const store = createMemoryRuntimeSessionStore();
    const state = createInitialRuntimeState("session_1", NOW);
    await store.writeSession({
      ...state,
      capabilityFlags: state.capabilityFlags.map((flag) => flag.name === "cap.resume_upkeep.enabled" ? { ...flag, enabled: false, readiness: "not_ready" } : flag),
    });
    const browser = browserFixture();
    browser.runBridge = vi.fn(async () => ({
      adapterCommandResult: {
        kind: "success",
        observation: {
          observationName: "resume_upkeep_completed",
          pageKind: "resume_inventory",
          resumesSeen: 1,
          raisedCount: 1,
          cooldownSkippedCount: 0,
          diagnosticCount: 0,
          actions: [],
          diagnostics: [],
          evidenceRefs: ["resume_upkeep:resume_1"],
        },
        diagnostics: { operationId: "op_resume", commandId: "hh.raise_resume", confidence: "high", evidenceRefs: [] },
      },
    } as never));
    const claimResumeUpkeepAttempt = vi.fn(async () => ({ allowed: true as const }));
    const runtime = new DesktopRuntime(
      browser,
      store,
      undefined,
      undefined,
      undefined,
      undefined,
      { claimResumeUpkeepAttempt },
    );
    await runtime.initialize();

    const response = await runtime.handle({ kind: "hh.raise_resume", sessionId: state.sessionId, hhSpaceId: "hh-space-1" });

    expect(response).toMatchObject({ ok: true, resumeUpkeep: { raisedCount: 1 } });
    expect(claimResumeUpkeepAttempt).toHaveBeenCalledWith("hh-space-1");
    expect(browser.runBridge).toHaveBeenCalledOnce();
    runtime.dispose();
  });

  it("does not let renderer authority fields override the persisted HH off-switch", async () => {
    const browser = browserFixture();
    browser.runBridge = vi.fn();
    const runtime = new DesktopRuntime(
      browser,
      createMemoryRuntimeSessionStore(),
      undefined,
      undefined,
      undefined,
      undefined,
      { claimResumeUpkeepAttempt: async () => ({ allowed: false, reason: "disabled" }) },
    );
    await runtime.initialize();

    const response = await runtime.handle({
      kind: "hh.raise_resume",
      hhSpaceId: "hh-space-1",
      settingsEnabled: true,
      maxClicksPerRun: 20,
    });

    expect(response).toMatchObject({ ok: false, errorCode: "resume_upkeep_disabled_in_settings" });
    expect(browser.runBridge).not.toHaveBeenCalled();
    runtime.dispose();
  });
});

describe("desktop runtime user-control cancellation", () => {
  it("reports active pump work separately from the resumable session binding lock", async () => {
    const bridgeGate = deferredPromise();
    const bindingChanges = vi.fn();
    const cancelPageAgentJobs = vi.fn(async () => { bridgeGate.resolve(); });
    const browser = browserFixture(cancelPageAgentJobs);
    browser.runBridge = vi.fn(async () => {
      await bridgeGate.promise;
      throw new Error("page_agent_pause_session");
    });
    const store = createMemoryRuntimeSessionStore();
    const runtime = new DesktopRuntime(browser, store, bindingChanges);
    await runtime.initialize();

    await runtime.handle({
      kind: "runtime.command",
      command: {
        commandId: "start_or_resume",
        commandInstanceId: "start_work_signal",
        sessionId: "session_work_signal",
        issuedAt: NOW,
        payload: {
          mode: "collect",
          finalSelectedSettingsPreviewAccepted: true,
          sourceBatch: {
            sourceBatchId: "source_batch_work_signal",
            createdAt: NOW,
            sources: [{ sourceId: "source_work_signal", type: "hh_search_url", url: "https://hh.ru/search/vacancy", label: "HH", enabled: true, notes: "", tags: [], importRowNumber: null, validationState: "valid", sourceAttributionKey: "source_work_signal", originalUrl: "https://hh.ru/search/vacancy" }],
          },
        },
      },
    });
    await vi.waitFor(() => expect(browser.runBridge).toHaveBeenCalled());

    expect(runtime.runtimeWorkActive()).toBe(true);
    await runtime.handle({
      kind: "runtime.command",
      command: { commandId: "pause_session", commandInstanceId: "pause_work_signal", sessionId: "session_work_signal", issuedAt: NOW, payload: {} },
    });
    await vi.waitFor(() => expect(runtime.runtimeWorkActive()).toBe(false));

    expect(runtime.runtimeBindingLocked()).toBe(true);
    expect(bindingChanges).toHaveBeenCalled();
    runtime.dispose();
  });

  it("completes Pause only after the page-agent cancellation has released local execution", async () => {
    const deferred = deferredPromise();
    const cancelPageAgentJobs = vi.fn(() => deferred.promise);
    const { runtime, store } = await runtimeFixture(cancelPageAgentJobs);
    const response = runtime.handle(runtimeCommand("pause_session"));
    let settled = false;
    void response.then(() => { settled = true; });

    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(settled).toBe(false);
    expect(cancelPageAgentJobs).toHaveBeenCalledWith({
      sessionId: "session_1",
      controlEpoch: 1,
      cancellationKeys: ["bridge_open_1", "operation_open_1"],
      reason: "pause_session",
    });
    expect((await store.readSession("session_1"))?.sessionState).toBe("paused_by_user");
    deferred.resolve();
    await response;
    expect(settled).toBe(true);
    expect(runtime.runtimeBindingLocked()).toBe(true);
    runtime.dispose();
  });

  it("waits for restart cancellation dispatch before completing the command", async () => {
    const deferred = deferredPromise();
    const cancelPageAgentJobs = vi.fn(() => deferred.promise);
    const { runtime, store } = await runtimeFixture(cancelPageAgentJobs);
    const response = runtime.handle(runtimeCommand("restart_session"));
    let settled = false;
    void response.then(() => { settled = true; });

    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(cancelPageAgentJobs).toHaveBeenCalledWith(expect.objectContaining({ controlEpoch: 1, reason: "restart_session" }));
    expect(settled).toBe(false);
    deferred.resolve();
    await response;
    expect((await store.readSession("session_1"))?.sessionState).toBe("restarted_by_user");
    expect(runtime.runtimeBindingLocked()).toBe(false);
    runtime.dispose();
  });

  it("pauses and cancels an active session during browser shutdown", async () => {
    const cancelPageAgentJobs = vi.fn(async () => undefined);
    const store = createMemoryRuntimeSessionStore();
    const runtime = new DesktopRuntime(browserFixture(cancelPageAgentJobs), store);
    await runtime.initialize();
    const state = createInitialRuntimeState("session_1", NOW);
    await store.writeSession({
      ...state,
      sessionState: "processing",
      bridgeJobLedger: { envelopes: [openBridgeEnvelope()], records: [] },
    });

    await runtime.shutdown();

    expect(await store.readSession("session_1")).toMatchObject({ sessionState: "paused_by_user", controlEpoch: 1 });
    expect(cancelPageAgentJobs).toHaveBeenCalledWith({
      sessionId: "session_1",
      controlEpoch: 1,
      cancellationKeys: ["bridge_open_1", "operation_open_1"],
      reason: "pause_session",
    });
  });

  it("fences an active session during system suspend without resetting its results", async () => {
    const cancelPageAgentJobs = vi.fn(async () => undefined);
    const store = createMemoryRuntimeSessionStore();
    const runtime = new DesktopRuntime(browserFixture(cancelPageAgentJobs), store);
    await runtime.initialize();
    const state = createInitialRuntimeState("session_suspend", NOW);
    await store.writeSession({
      ...state,
      sessionState: "processing",
      queue: [{ vacancyId: "vacancy_suspend" }] as never,
      queueCursor: 1,
      bridgeJobLedger: { envelopes: [openBridgeEnvelope("session_suspend")], records: [] },
    });

    await runtime.suspend();

    expect(await store.readSession("session_suspend")).toMatchObject({
      sessionState: "paused_by_user",
      controlEpoch: 1,
      queue: [{ vacancyId: "vacancy_suspend" }],
      queueCursor: 1,
    });
    expect(cancelPageAgentJobs).toHaveBeenCalledWith({
      sessionId: "session_suspend",
      controlEpoch: 1,
      cancellationKeys: ["bridge_open_1", "operation_open_1"],
      reason: "pause_session",
    });
    expect(await runtime.handle({ kind: "runtime.projection" })).not.toMatchObject({ errorCode: "desktop_runtime_disposed" });
    runtime.dispose();
  });

  it("archives an accepted Stage-1 result before Reset clears runtime state", async () => {
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    const upsertEntities = vi.fn(async () => undefined);
    const crmStore = { readEntities: vi.fn(async () => []), upsertEntities } as unknown as CandidateCrmStore;
    const store = createMemoryRuntimeSessionStore();
    const runtime = new DesktopRuntime(browserFixture(), store, () => undefined, {
      store: crmStore,
      currentHhSpaceId: () => "hh-1",
      currentHhSubjectKey: async () => subject,
      onError: vi.fn(),
    });
    await runtime.initialize();
    const state = createInitialRuntimeState("session_1", NOW);
    await store.writeSession({
      ...state,
      sessionState: "processing",
      sessionSnapshot: {
        sessionSnapshotId: "snapshot_stage1_reset",
        sessionId: state.sessionId,
        mode: state.mode,
        sessionPlan: { planId: "plan_stage1_reset", name: "Stage 1 reset", createdAt: NOW, updatedAt: NOW, launchKind: "current_context", sources: [], validationSummary: {}, sourceStats: {} },
        hhSpaceId: "hh-1",
        hhSubjectKey: subject,
        createdAt: NOW,
        sourceOfTruthEventSeq: 0,
        aiDataTransferConsentAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
      },
      currentVacancy: { vacancyId: "stage1-100", sourceId: "source-1", url: "https://hh.ru/vacancy/stage1-100", title: "Sales Lead", company: "Acme", employerContacts: [{ name: "Recruiter", email: "hr@acme.test", phones: [] }], descriptionText: "Description", observedAt: NOW },
      stage1: { route: "ROUTE_GOOD", fitCapsule: { match: "Strong fit" } },
    });

    await runtime.handle(runtimeCommand("restart_session"));

    expect(upsertEntities).toHaveBeenCalledWith([expect.objectContaining({ payload: expect.objectContaining({ vacancyId: "stage1-100", terminalKind: "analysis_ready", vacancySnapshot: expect.objectContaining({ employerContacts: [expect.objectContaining({ email: "hr@acme.test" })] }) }) })]);
    const reset = await store.readSession("session_1");
    expect(reset).toMatchObject({ sessionState: "restarted_by_user" });
    expect(reset?.stage1).toBeUndefined();
    runtime.dispose();
  });

  it("streams changed vacancy evaluations to analytics before the session completes", async () => {
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    const archiveRuntimeState = vi.fn(async () => undefined);
    const store = createMemoryRuntimeSessionStore();
    const runtime = new DesktopRuntime(browserFixture(), store, () => undefined, {
      store: { readEntities: vi.fn(async () => []), upsertEntities: vi.fn(async () => undefined) } as unknown as CandidateCrmStore,
      currentHhSpaceId: () => "hh-1",
      currentHhSubjectKey: async () => subject,
      archiveRuntimeState,
      onError: vi.fn(),
    });
    await runtime.initialize();
    const state = createInitialRuntimeState("session_1", NOW);
    await store.writeSession({
      ...state,
      sessionState: "processing",
      sessionSnapshot: {
        sessionSnapshotId: "snapshot_live_analytics",
        sessionId: state.sessionId,
        mode: state.mode,
        sessionPlan: { planId: "plan_live_analytics", name: "Live analytics", createdAt: NOW, updatedAt: NOW, launchKind: "current_context", sources: [], validationSummary: {}, sourceStats: {} },
        hhSpaceId: "hh-1",
        hhSubjectKey: subject,
        createdAt: NOW,
        sourceOfTruthEventSeq: 0,
        aiDataTransferConsentAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
      },
      hhVacancyTerminals: [{
        terminalRecordId: "terminal_live_analytics",
        sessionId: state.sessionId,
        vacancyId: "live-100",
        terminalKind: "route_bad",
        reasonCode: "route_bad",
        route: "ROUTE_BAD",
        recordedAt: NOW,
        evidenceRefs: [],
      }],
    });

    await runtime.handle(runtimeCommand("pause_session"));

    expect(archiveRuntimeState).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: state.sessionId,
      sessionState: "paused_by_user",
      hhVacancyTerminals: [expect.objectContaining({ vacancyId: "live-100" })],
    }));
    runtime.dispose();
  });

  it("retries a failed non-required CRM sync with the latest persisted state", async () => {
    vi.useFakeTimers();
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    const upsertEntities = vi.fn()
      .mockRejectedValueOnce(new Error("sqlite_busy"))
      .mockResolvedValue(undefined);
    const store = createMemoryRuntimeSessionStore();
    const runtime = new DesktopRuntime(browserFixture(), store, () => undefined, {
      store: { readEntities: vi.fn(async () => []), upsertEntities } as unknown as CandidateCrmStore,
      currentHhSpaceId: () => "hh-1",
      currentHhSubjectKey: async () => subject,
      onError: vi.fn(),
    });
    try {
      await runtime.initialize();
      await store.writeSession(crmSyncRuntimeState(subject));

      await runtime.handle(runtimeCommand("pause_session"));
      expect(upsertEntities).toHaveBeenCalledTimes(1);
      const paused = await store.readSession("session_1");
      await store.writeSession({ ...paused!, stage2PlanningText: "latest persisted plan" });

      await vi.advanceTimersByTimeAsync(500);

      expect(upsertEntities).toHaveBeenCalledTimes(2);
      expect(upsertEntities).toHaveBeenLastCalledWith([
        expect.objectContaining({ payload: expect.objectContaining({ stage2PlanningText: "latest persisted plan" }) }),
      ]);
    } finally {
      runtime.dispose();
      vi.useRealTimers();
    }
  });

  it("stops retrying a persistently failing non-required CRM sync", async () => {
    vi.useFakeTimers();
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    const upsertEntities = vi.fn(async () => { throw new Error("sqlite_busy"); });
    const store = createMemoryRuntimeSessionStore();
    const runtime = new DesktopRuntime(browserFixture(), store, () => undefined, {
      store: { readEntities: vi.fn(async () => []), upsertEntities } as unknown as CandidateCrmStore,
      currentHhSpaceId: () => "hh-1",
      currentHhSubjectKey: async () => subject,
      onError: vi.fn(),
    });
    try {
      await runtime.initialize();
      await store.writeSession(crmSyncRuntimeState(subject));

      await runtime.handle(runtimeCommand("pause_session"));
      await vi.advanceTimersByTimeAsync(10_000);

      expect(upsertEntities).toHaveBeenCalledTimes(3);
    } finally {
      runtime.dispose();
      vi.useRealTimers();
    }
  });

  it("fences and cancels Reset before a slow CRM archival write completes", async () => {
    const archive = deferredPromise();
    const archiveStarted = deferredPromise();
    const upsertEntities = vi.fn(async () => {
      archiveStarted.resolve();
      await archive.promise;
    });
    const cancelPageAgentJobs = vi.fn(async () => undefined);
    const archiveRuntimeState = vi.fn(async () => undefined);
    const store = createMemoryRuntimeSessionStore();
    const runtime = new DesktopRuntime(browserFixture(cancelPageAgentJobs), store, () => undefined, {
      store: { readEntities: vi.fn(async () => []), upsertEntities } as unknown as CandidateCrmStore,
      currentHhSpaceId: () => "hh-1",
      currentHhSubjectKey: async () => `hh_subject_v2_${"a".repeat(64)}`,
      archiveRuntimeState,
      onError: vi.fn(),
    });
    await runtime.initialize();
    const state = createInitialRuntimeState("session_reset_fence", NOW);
    await store.writeSession({
      ...state,
      sessionState: "processing",
      sessionSnapshot: {
        sessionSnapshotId: "snapshot_reset_fence",
        sessionId: state.sessionId,
        mode: state.mode,
        sessionPlan: { planId: "plan_reset_fence", name: "Reset fence", createdAt: NOW, updatedAt: NOW, launchKind: "current_context", sources: [], validationSummary: {}, sourceStats: {} },
        hhSubjectKey: `hh_subject_v2_${"a".repeat(64)}`,
        createdAt: NOW,
        sourceOfTruthEventSeq: 0,
        aiDataTransferConsentAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
      },
      currentVacancy: { vacancyId: "fence-100", sourceId: "source-1", url: "https://hh.ru/vacancy/fence-100", title: "Role", descriptionText: "Description", observedAt: NOW },
      stage1: { route: "ROUTE_BAD", fitCapsule: {} },
      bridgeJobLedger: { envelopes: [openBridgeEnvelope()], records: [] },
    });

    const reset = runtime.handle({ ...runtimeCommand("restart_session"), command: { ...runtimeCommand("restart_session").command, sessionId: state.sessionId } });
    await archiveStarted.promise;

    expect(cancelPageAgentJobs).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: state.sessionId,
      controlEpoch: 1,
      reason: "restart_session",
    }));
    expect(await store.readSession(state.sessionId)).toMatchObject({ sessionState: "paused_by_user", controlEpoch: 1 });
    archive.resolve();
    await reset;
    expect(await store.readSession(state.sessionId)).toMatchObject({ sessionState: "restarted_by_user", controlEpoch: 2 });
    expect(archiveRuntimeState).toHaveBeenCalledWith(expect.objectContaining({ sessionId: state.sessionId, sessionState: "paused_by_user" }), {
      endedAt: NOW,
      endReason: "restarted_by_user",
    });
    runtime.dispose();
  });

  it("fences and cancels browser shutdown before slow CRM archival completes", async () => {
    const archive = deferredPromise();
    const archiveStarted = deferredPromise();
    const cancelPageAgentJobs = vi.fn(async () => undefined);
    const archiveRuntimeState = vi.fn(async () => undefined);
    const store = createMemoryRuntimeSessionStore();
    const runtime = new DesktopRuntime(browserFixture(cancelPageAgentJobs), store, () => undefined, {
      store: {
        readEntities: vi.fn(async () => []),
        upsertEntities: vi.fn(async () => { archiveStarted.resolve(); await archive.promise; }),
      } as unknown as CandidateCrmStore,
      currentHhSpaceId: () => "hh-1",
      currentHhSubjectKey: async () => `hh_subject_v2_${"a".repeat(64)}`,
      archiveRuntimeState,
      onError: vi.fn(),
    });
    await runtime.initialize();
    const state = createInitialRuntimeState("session_shutdown_fence", NOW);
    await store.writeSession({
      ...state,
      sessionState: "processing",
      sessionSnapshot: {
        sessionSnapshotId: "snapshot_shutdown_fence",
        sessionId: state.sessionId,
        mode: state.mode,
        sessionPlan: { planId: "plan_shutdown_fence", name: "Shutdown fence", createdAt: NOW, updatedAt: NOW, launchKind: "current_context", sources: [], validationSummary: {}, sourceStats: {} },
        hhSubjectKey: `hh_subject_v2_${"a".repeat(64)}`,
        createdAt: NOW,
        sourceOfTruthEventSeq: 0,
        aiDataTransferConsentAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
      },
      hhVacancyTerminals: [{ terminalRecordId: "terminal_shutdown_fence", sessionId: state.sessionId, vacancyId: "fence-101", terminalKind: "route_bad", reasonCode: "route_bad", recordedAt: NOW, evidenceRefs: [] }],
      bridgeJobLedger: { envelopes: [openBridgeEnvelope()], records: [] },
    });

    const shutdown = runtime.shutdown();
    await archiveStarted.promise;

    expect(cancelPageAgentJobs).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: state.sessionId,
      controlEpoch: 1,
      reason: "pause_session",
    }));
    expect(await store.readSession(state.sessionId)).toMatchObject({ sessionState: "paused_by_user", controlEpoch: 1 });
    archive.resolve();
    await shutdown;
    // Закрытие браузера больше не заканчивает сессию: она ждет продолжения.
    expect(await store.readSession(state.sessionId)).toMatchObject({ sessionState: "paused_by_user", controlEpoch: 1 });
    expect(archiveRuntimeState).toHaveBeenCalledWith(expect.objectContaining({ sessionId: state.sessionId, sessionState: "paused_by_user" }));
  });

  it("cancels orphaned page-agent work in a paused session before archival", async () => {
    const archive = deferredPromise();
    const archiveStarted = deferredPromise();
    const cancelPageAgentJobs = vi.fn(async () => undefined);
    const store = createMemoryRuntimeSessionStore();
    const runtime = new DesktopRuntime(browserFixture(cancelPageAgentJobs), store, () => undefined, {
      store: {
        readEntities: vi.fn(async () => []),
        upsertEntities: vi.fn(async () => { archiveStarted.resolve(); await archive.promise; }),
      } as unknown as CandidateCrmStore,
      currentHhSpaceId: () => "hh-1",
      currentHhSubjectKey: async () => `hh_subject_v2_${"a".repeat(64)}`,
      onError: vi.fn(),
    });
    await runtime.initialize();
    const state = createInitialRuntimeState("session_paused_orphan", NOW);
    await store.writeSession({
      ...state,
      sessionState: "paused_by_user",
      controlEpoch: 1,
      sessionSnapshot: {
        sessionSnapshotId: "snapshot_paused_orphan",
        sessionId: state.sessionId,
        mode: state.mode,
        sessionPlan: { planId: "plan_paused_orphan", name: "Paused orphan fence", createdAt: NOW, updatedAt: NOW, launchKind: "current_context", sources: [], validationSummary: {}, sourceStats: {} },
        hhSubjectKey: `hh_subject_v2_${"a".repeat(64)}`,
        createdAt: NOW,
        sourceOfTruthEventSeq: 0,
        aiDataTransferConsentAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
      },
      hhVacancyTerminals: [{ terminalRecordId: "terminal_paused_orphan", sessionId: state.sessionId, vacancyId: "fence-102", terminalKind: "route_bad", reasonCode: "route_bad", recordedAt: NOW, evidenceRefs: [] }],
      bridgeJobLedger: { envelopes: [openBridgeEnvelope()], records: [] },
    });

    const shutdown = runtime.shutdown();
    await archiveStarted.promise;

    expect(cancelPageAgentJobs).toHaveBeenCalledWith(expect.objectContaining({ sessionId: state.sessionId, controlEpoch: 1, reason: "pause_session" }));
    archive.resolve();
    await shutdown;
    expect(await store.readSession(state.sessionId)).toMatchObject({ sessionState: "paused_by_user", controlEpoch: 1 });
  });

  it("does not clear runtime terminals when CRM archival fails during shutdown", async () => {
    const store = createMemoryRuntimeSessionStore();
    const crmStore = {
      readEntities: vi.fn(async () => []),
      upsertEntities: vi.fn(async () => { throw new Error("candidate_crm_storage_unavailable"); }),
    } as unknown as CandidateCrmStore;
    const runtime = new DesktopRuntime(browserFixture(), store, () => undefined, {
      store: crmStore,
      currentHhSpaceId: () => "hh-1",
      currentHhSubjectKey: async () => `hh_subject_v2_${"a".repeat(64)}`,
      onError: vi.fn(),
    });
    await runtime.initialize();
    const state = createInitialRuntimeState("session_archive_failure", NOW);
    await store.writeSession({
      ...state,
      sessionState: "processing",
      sessionSnapshot: {
        sessionSnapshotId: "snapshot_archive_failure",
        sessionId: state.sessionId,
        mode: state.mode,
        sessionPlan: {
          planId: "plan_archive_failure",
          name: "Archive barrier test",
          createdAt: NOW,
          updatedAt: NOW,
          launchKind: "current_context",
          sources: [],
          validationSummary: {},
          sourceStats: {},
        },
        hhSubjectKey: `hh_subject_v2_${"a".repeat(64)}`,
        createdAt: NOW,
        sourceOfTruthEventSeq: 0,
        aiDataTransferConsentAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
      },
      hhVacancyTerminals: [{
        terminalRecordId: "terminal_archive_failure",
        sessionId: state.sessionId,
        vacancyId: "100",
        terminalKind: "route_bad",
        reasonCode: "route_bad",
        recordedAt: NOW,
        evidenceRefs: [],
      }],
    });

    await expect(runtime.shutdown()).rejects.toThrow("candidate_crm_storage_unavailable");

    expect(await store.readSession(state.sessionId)).toMatchObject({
      sessionState: "paused_by_user",
      controlEpoch: 1,
      hhVacancyTerminals: [{ vacancyId: "100", terminalKind: "route_bad" }],
    });
  });

  it("allows shutdown archival to be retried after a transient CRM write failure", async () => {
    const store = createMemoryRuntimeSessionStore();
    const upsertEntities = vi.fn()
      .mockRejectedValueOnce(new Error("candidate_crm_storage_unavailable"))
      .mockResolvedValueOnce(undefined);
    const crmStore = {
      readEntities: vi.fn(async () => []),
      upsertEntities,
    } as unknown as CandidateCrmStore;
    const runtime = new DesktopRuntime(browserFixture(), store, () => undefined, {
      store: crmStore,
      currentHhSpaceId: () => "hh-1",
      currentHhSubjectKey: async () => `hh_subject_v2_${"a".repeat(64)}`,
      onError: vi.fn(),
    });
    await runtime.initialize();
    const state = createInitialRuntimeState("session_archive_retry", NOW);
    await store.writeSession({
      ...state,
      sessionState: "processing",
      sessionSnapshot: {
        sessionSnapshotId: "snapshot_archive_retry",
        sessionId: state.sessionId,
        mode: state.mode,
        sessionPlan: { planId: "plan_archive_retry", name: "Archive retry", createdAt: NOW, updatedAt: NOW, launchKind: "current_context", sources: [], validationSummary: {}, sourceStats: {} },
        hhSpaceId: "hh-1",
        hhSubjectKey: `hh_subject_v2_${"a".repeat(64)}`,
        createdAt: NOW,
        sourceOfTruthEventSeq: 0,
        aiDataTransferConsentAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
      },
      hhVacancyTerminals: [{ terminalRecordId: "terminal_archive_retry", sessionId: state.sessionId, vacancyId: "101", terminalKind: "route_bad", reasonCode: "route_bad", recordedAt: NOW, evidenceRefs: [] }],
    });

    await expect(runtime.shutdown()).rejects.toThrow("candidate_crm_storage_unavailable");
    await expect(runtime.shutdown()).resolves.toBeUndefined();

    expect(upsertEntities).toHaveBeenCalledTimes(2);
    expect(await store.readSession(state.sessionId)).toMatchObject({ sessionState: "paused_by_user", controlEpoch: 1 });
  });

  it("retries required CRM archival for a completed session before treating it as unlocked on reopen", async () => {
    const store = createMemoryRuntimeSessionStore();
    const state = createInitialRuntimeState("session_completed_archive_retry", NOW);
    await store.writeSession({
      ...state,
      sessionState: "done",
      sessionSnapshot: {
        sessionSnapshotId: "snapshot_completed_archive_retry",
        sessionId: state.sessionId,
        mode: state.mode,
        sessionPlan: { planId: "plan_completed_archive_retry", name: "Completed archive retry", createdAt: NOW, updatedAt: NOW, launchKind: "current_context", sources: [], validationSummary: {}, sourceStats: {} },
        hhSpaceId: "hh-1",
        hhSubjectKey: `hh_subject_v2_${"a".repeat(64)}`,
        createdAt: NOW,
        sourceOfTruthEventSeq: 0,
        aiDataTransferConsentAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
      },
      hhVacancyTerminals: [{ terminalRecordId: "terminal_completed_archive_retry", sessionId: state.sessionId, vacancyId: "102", terminalKind: "route_bad", reasonCode: "route_bad", recordedAt: NOW, evidenceRefs: [] }],
    });
    const upsertEntities = vi.fn()
      .mockRejectedValueOnce(new Error("candidate_crm_storage_unavailable"))
      .mockResolvedValueOnce(undefined);
    const runtime = new DesktopRuntime(browserFixture(), store, () => undefined, {
      store: { readEntities: vi.fn(async () => []), upsertEntities } as unknown as CandidateCrmStore,
      currentHhSpaceId: () => "hh-1",
      currentHhSubjectKey: async () => `hh_subject_v2_${"a".repeat(64)}`,
      onError: vi.fn(),
    });

    await runtime.initialize();

    expect(upsertEntities).toHaveBeenCalledTimes(2);
    expect(await store.readSession(state.sessionId)).toMatchObject({ sessionState: "done", hhVacancyTerminals: [{ vacancyId: "102" }] });
    runtime.dispose();
  });

  it("archives the previously active completed session before a fresh start with another session id", async () => {
    const store = createMemoryRuntimeSessionStore();
    const upsertEntities = vi.fn(async () => undefined);
    const crmStore = {
      readEntities: vi.fn(async () => []),
      upsertEntities,
      bindHhSubject: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const runtime = new DesktopRuntime(browserFixture(), store, () => undefined, {
      store: crmStore,
      currentHhSpaceId: () => "hh-1",
      currentHhSubjectKey: async () => `hh_subject_v2_${"a".repeat(64)}`,
      onError: vi.fn(),
    });
    await runtime.initialize();
    const previous = createInitialRuntimeState("session_previous_completed", NOW);
    await store.writeSession({
      ...previous,
      sessionState: "done",
      sessionSnapshot: {
        sessionSnapshotId: "snapshot_previous_completed",
        sessionId: previous.sessionId,
        mode: previous.mode,
        sessionPlan: { planId: "plan_previous_completed", name: "Previous completed", createdAt: NOW, updatedAt: NOW, launchKind: "current_context", sources: [], validationSummary: {}, sourceStats: {} },
        hhSpaceId: "hh-1",
        hhSubjectKey: `hh_subject_v2_${"a".repeat(64)}`,
        createdAt: NOW,
        sourceOfTruthEventSeq: 0,
        aiDataTransferConsentAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
      },
      hhVacancyTerminals: [{ terminalRecordId: "terminal_previous_completed", sessionId: previous.sessionId, vacancyId: "103", terminalKind: "route_bad", reasonCode: "route_bad", recordedAt: NOW, evidenceRefs: [] }],
    });

    await runtime.handle({
      kind: "runtime.command",
      command: { commandId: "start_or_resume", commandInstanceId: "start_fresh_after_completed", sessionId: "session_fresh", issuedAt: NOW, payload: { mode: "collect" } },
    });

    expect(upsertEntities).toHaveBeenCalledWith([expect.objectContaining({ payload: expect.objectContaining({ sessionId: previous.sessionId, vacancyId: "103" }) })]);
    expect(await store.readSession(previous.sessionId)).toBeUndefined();
    expect(await store.readSession("session_fresh")).toMatchObject({ sessionId: "session_fresh" });
    runtime.dispose();
  });
});

async function runtimeFixture(cancelPageAgentJobs: ElectronRuntimeBrowserPort["cancelPageAgentJobs"]) {
  const store = createMemoryRuntimeSessionStore();
  const runtime = new DesktopRuntime(browserFixture(cancelPageAgentJobs), store);
  await runtime.initialize();
  await new Promise<void>((resolve) => setImmediate(resolve));
  const state = createInitialRuntimeState("session_1", NOW);
  await store.writeSession({
    ...state,
    sessionState: "processing",
    bridgeJobLedger: { envelopes: [openBridgeEnvelope()], records: [] },
  });
  return { runtime, store };
}

function browserFixture(cancelPageAgentJobs: ElectronRuntimeBrowserPort["cancelPageAgentJobs"] = async () => undefined): ElectronRuntimeBrowserPort {
  return {
    getBoundPage: async () => ({ tabId: 1, url: "https://hh.ru/", title: "HH", active: false, loading: false }),
    inspectDeepSeekSpaces: async () => [],
    runBridge: vi.fn(async () => { throw new Error("unexpected_page_agent_call"); }),
    showBoundSpace: async () => undefined,
    cancelPageAgentJobs: vi.fn(cancelPageAgentJobs),
  };
}

function crmSyncRuntimeState(subject: string): RuntimeState {
  const state = createInitialRuntimeState("session_1", NOW);
  return {
    ...state,
    sessionState: "processing",
    sessionSnapshot: {
      sessionSnapshotId: "snapshot_crm_retry",
      sessionId: state.sessionId,
      mode: state.mode,
      sessionPlan: { planId: "plan_crm_retry", name: "CRM retry", createdAt: NOW, updatedAt: NOW, launchKind: "current_context", sources: [], validationSummary: {}, sourceStats: {} },
      hhSpaceId: "hh-1",
      hhSubjectKey: subject,
      createdAt: NOW,
      sourceOfTruthEventSeq: 0,
      aiDataTransferConsentAccepted: true,
      finalSelectedSettingsPreviewAccepted: true,
    },
    currentVacancy: { vacancyId: "crm-retry-100", sourceId: "source-1", url: "https://hh.ru/vacancy/crm-retry-100", title: "Role", company: "Company", descriptionText: "Description", observedAt: NOW },
    stage1: { route: "ROUTE_GOOD", fitCapsule: { match: "Fit" } },
  };
}

function runtimeCommand(commandId: "pause_session" | "restart_session") {
  return {
    kind: "runtime.command",
    command: { commandId, commandInstanceId: `${commandId}_1`, sessionId: "session_1", issuedAt: NOW, payload: {} },
  };
}

function openBridgeEnvelope(sessionId = "session_1"): BridgeJobEnvelope {
  return {
    bridgeJobId: "bridge_open_1",
    sessionId,
    correlationId: "correlation_1",
    controlEpoch: 0,
    commandId: "hh.collect_search_page",
    tabId: 1,
    executionWorld: "isolated",
    frameMetadata: { tabId: 1, executionWorld: "isolated" },
    timeoutMs: 30_000,
    cancellation: { cancellationKey: "operation_open_1" },
    attempt: 1,
    diagnostics: {},
    payload: {},
    createdAt: NOW,
  };
}

function deferredPromise() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}
