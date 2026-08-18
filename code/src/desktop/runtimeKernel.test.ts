import { describe, expect, it } from "vitest";
import { createMemoryRuntimeSessionStore } from "../runtime/storage/RuntimeSessionStore";
import { createRuntimeOrchestrator } from "../runtime/orchestrator";
import { createInitialRuntimeState, type RuntimeState } from "../runtime/state/RuntimeState";
import { createDesktopRuntimeKernel } from "./runtimeKernel";
import type { RuntimeCommandEnvelope } from "../runtime/contracts/RuntimeCommandEnvelope";
import { createFakeAiProviderPort } from "../testing/fakes/fakeAiProviderPort";
import { createFakeHhPort } from "../testing/fakes/fakeHhPort";
import { RUNTIME_BRIDGE_KINDS } from "../runtime/contracts/runtimeBridgeKinds";
import { RUNTIME_COMMAND_ID_MAP } from "../runtime/commands/runtimeCommandIds";
import { setCapabilityFlag } from "../runtime/capability/capabilityFlags";
import { testAiSessionSnapshot } from "../runtime/__tests__/fitContractTestFixture";

describe("desktop runtime kernel", () => {
  it("returns a compact projection head without building the full projection payload", async () => {
    const store = createMemoryRuntimeSessionStore();
    const state = createInitialRuntimeState("projection_head_session");
    await store.writeSession(state);

    const response = await createDesktopRuntimeKernel(state.sessionId, store).handle({ kind: RUNTIME_BRIDGE_KINDS.runtimeProjectionHead });

    expect(response).toEqual({
      ok: true,
      projectionHead: {
        sessionId: state.sessionId,
        snapshotId: `truth_${state.sessionId}_0_0_0`,
        lastEventSeq: 0,
        sessionState: state.sessionState,
        controlEpoch: state.controlEpoch,
      },
    });
    expect(response.ok && "projection" in response).toBe(false);
  });

  it("versions projections when an external bridge job starts and finishes without a runtime event", async () => {
    const store = createMemoryRuntimeSessionStore();
    const state = createInitialRuntimeState("bridge_projection_session", "2026-01-01T00:00:00.000Z");
    const envelope = {
      bridgeJobId: "bridge_1_DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE",
      sessionId: state.sessionId,
      correlationId: state.correlationId,
      commandId: "deepseek.submit_prompt",
      tabId: 1,
      executionWorld: "isolated" as const,
      frameMetadata: { tabId: 1, executionWorld: "isolated" as const },
      timeoutMs: 300_000,
      cancellation: {},
      attempt: 1,
      diagnostics: { workflowEffectType: "DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE" },
      payload: {},
      createdAt: "2026-01-01T00:00:01.000Z",
    };
    await store.writeSession(state);
    const kernel = createDesktopRuntimeKernel(state.sessionId, store);

    await store.writeSession({ ...state, bridgeJobLedger: { envelopes: [envelope], records: [] } });
    const startedHead = await kernel.handle({ kind: RUNTIME_BRIDGE_KINDS.runtimeProjectionHead });
    const startedSnapshotId = startedHead.ok ? startedHead.projectionHead.snapshotId : "";
    const startedJournal = await kernel.handle({ kind: RUNTIME_BRIDGE_KINDS.runtimeJournalPage, snapshotId: startedSnapshotId });

    expect(startedSnapshotId).toBe(`truth_${state.sessionId}_0_1_0`);
    expect(startedJournal.ok && startedJournal.journalPage.items[0]?.params).toMatchObject({ status: "in_progress" });

    await store.writeSession({
      ...state,
      bridgeJobLedger: {
        envelopes: [envelope],
        records: [{
          bridgeJobId: envelope.bridgeJobId,
          sessionId: state.sessionId,
          correlationId: state.correlationId,
          commandId: envelope.commandId,
          status: "succeeded",
          startedAt: envelope.createdAt,
          finishedAt: "2026-01-01T00:00:02.000Z",
          timeoutMs: envelope.timeoutMs,
          attempt: 1,
          frameMetadata: envelope.frameMetadata,
          evidenceRefs: [],
          diagnostics: {},
        }],
      },
    });
    const finishedHead = await kernel.handle({ kind: RUNTIME_BRIDGE_KINDS.runtimeProjectionHead });
    const finishedSnapshotId = finishedHead.ok ? finishedHead.projectionHead.snapshotId : "";
    const finishedJournal = await kernel.handle({ kind: RUNTIME_BRIDGE_KINDS.runtimeJournalPage, snapshotId: finishedSnapshotId });

    expect(finishedSnapshotId).toBe(`truth_${state.sessionId}_0_1_1`);
    expect(finishedJournal.ok && finishedJournal.journalPage.items[0]?.params).toMatchObject({ status: "succeeded" });
  });

  it("keeps the hot projection bounded and pages the complete journal on demand", async () => {
    const store = createMemoryRuntimeSessionStore();
    const base = createInitialRuntimeState("paged_projection_session", "2026-01-01T00:00:00.000Z");
    const state: RuntimeState = {
      ...base,
      events: Array.from({ length: 250 }, (_, index) => ({
        eventId: `event_${index + 1}`,
        eventSeq: index + 1,
        sessionId: base.sessionId,
        correlationId: base.correlationId,
        type: "TEST_RUNTIME_EVENT",
        occurredAt: new Date(Date.parse("2026-01-01T00:00:00.000Z") + index * 1_000).toISOString(),
        payload: { index },
      })),
    };
    await store.writeSession(state);
    const kernel = createDesktopRuntimeKernel(state.sessionId, store);
    const snapshotId = `truth_${state.sessionId}_250_0_0`;

    const hot = await kernel.handle({ kind: RUNTIME_BRIDGE_KINDS.runtimeProjection });
    await store.writeSession({
      ...state,
      events: [...state.events, {
        eventId: "event_251",
        eventSeq: 251,
        sessionId: base.sessionId,
        correlationId: base.correlationId,
        type: "TEST_RUNTIME_EVENT",
        occurredAt: "2026-01-01T00:04:10.000Z",
        payload: { index: 250 },
      }],
    });
    const first = await kernel.handle({ kind: RUNTIME_BRIDGE_KINDS.runtimeJournalPage, snapshotId, limit: 200 });
    const second = await kernel.handle({ kind: RUNTIME_BRIDGE_KINDS.runtimeJournalPage, snapshotId, afterSeq: 200, limit: 200 });

    expect(hot.ok && hot.projection.journalEvents).toHaveLength(100);
    expect(hot.ok && hot.projection.journalEvents[0]?.eventSeq).toBe(151);
    expect(first.ok && first.journalPage).toMatchObject({ snapshotId, total: 250, nextAfterSeq: 200 });
    expect(first.ok && first.journalPage.items).toHaveLength(200);
    expect(second.ok && second.journalPage).toMatchObject({ snapshotId, total: 250, nextAfterSeq: null });
    expect(second.ok && second.journalPage.items.map((event) => event.eventSeq)).toEqual(
      Array.from({ length: 50 }, (_, index) => index + 201),
    );
    await expect(kernel.handle({ kind: RUNTIME_BRIDGE_KINDS.runtimeJournalPage, snapshotId: "stale", limit: 200 }))
      .rejects.toThrow("runtime_projection_stale");
  });

  it("serializes the full read-route-write transaction for concurrent commands", async () => {
    const store = createMemoryRuntimeSessionStore();
    const kernel = createDesktopRuntimeKernel("desktop_session", store);
    const command = (instance: string): RuntimeCommandEnvelope => ({
      commandId: RUNTIME_COMMAND_ID_MAP.addUnwantedKeywordRule,
      commandInstanceId: instance,
      sessionId: "concurrent_command_session",
      issuedAt: "2026-01-01T00:00:00.000Z",
      payload: { keywordRule: instance },
    });

    await Promise.all([
      kernel.handle({ kind: RUNTIME_BRIDGE_KINDS.runtimeCommand, command: command("first") }),
      kernel.handle({ kind: RUNTIME_BRIDGE_KINDS.runtimeCommand, command: command("second") }),
    ]);

    const state = await store.readSession("concurrent_command_session");
    expect(state?.events.map((event) => event.payload.commandId)).toEqual([
      RUNTIME_COMMAND_ID_MAP.addUnwantedKeywordRule,
      RUNTIME_COMMAND_ID_MAP.addUnwantedKeywordRule,
    ]);
  });

  it("commits a deferred runtime command exactly once", async () => {
    const backing = createMemoryRuntimeSessionStore();
    let writes = 0;
    const store = { ...backing, writeSession: async (state: RuntimeState) => { writes += 1; await backing.writeSession(state); } };
    const kernel = createDesktopRuntimeKernel("desktop_session", store, undefined, 1, { deferDurableWorkflow: true });
    const command: RuntimeCommandEnvelope = {
      commandId: RUNTIME_COMMAND_ID_MAP.startOrResume,
      commandInstanceId: "deferred_single_commit",
      sessionId: "deferred_single_commit_session",
      issuedAt: "2026-01-01T00:00:00.000Z",
      payload: { mode: "collect", externalAiConsentAccepted: false, candidateProfileContextAccepted: false, finalSelectedSettingsPreviewAccepted: true },
    };

    await kernel.handle({ kind: RUNTIME_BRIDGE_KINDS.runtimeCommand, command });

    expect(writes).toBe(1);
  });

  it("exports final companion reports as runtime-generated text snapshots", async () => {
    const store = createMemoryRuntimeSessionStore();
    const state = {
      ...createInitialRuntimeState("report_export_session", "2026-01-01T00:00:00.000Z"),
      companionState: {
        ...createInitialRuntimeState("report_export_session", "2026-01-01T00:00:00.000Z").companionState,
        finalSessionReport: {
          companionFinalSessionReportId: "companion_report_1",
          sessionId: "report_export_session",
          status: "ready" as const,
          sessionHealthDetailed: "Detailed final companion report.",
          sessionHealthShortPreview: "Report ready.",
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:01:00.000Z",
        },
      },
    };
    await store.writeSession(state);

    const response = await createDesktopRuntimeKernel("report_export_session", store).handle({
      kind: RUNTIME_BRIDGE_KINDS.reportExport,
      reportKind: "final_companion_report",
    });

    expect(response.ok).toBe(true);
    if (!response.ok) return;
    expect(response.reportTextExport).toMatchObject({
      sourceReportId: "companion_report_1",
      sourceReportUpdatedAt: "2026-01-01T00:01:00.000Z",
      sourceSnapshotId: "companion_report_1:2026-01-01T00:01:00.000Z",
      explicitUserExport: true,
      exportKind: "Final Companion Report",
      sessionId: "report_export_session",
      format: "txt",
      content: "Detailed final companion report.",
    });
    expect(response.reportTextExport?.fileName).toMatch(/^NN-Fortress_report_export_session_final-report_\d{8}T\d{6}/);
    expect(response.reportTextExport?.contentSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(response.projection.identity.sessionId).toBe("report_export_session");
  });

  it("fails closed when report text export is not ready", async () => {
    const store = createMemoryRuntimeSessionStore();
    await store.writeSession(createInitialRuntimeState("empty_report_export_session"));

    const response = await createDesktopRuntimeKernel("empty_report_export_session", store).handle({
      kind: RUNTIME_BRIDGE_KINDS.reportExport,
      reportKind: "final_companion_report",
    });

    expect(response).toEqual({
      ok: false,
      errorCode: "report_export_not_ready",
      message: "final_companion_report is not ready for export.",
    });
  });

  it("restores the active runtime session through the session store", async () => {
    const store = createMemoryRuntimeSessionStore();
    const command: RuntimeCommandEnvelope = {
      commandId: RUNTIME_COMMAND_ID_MAP.startOrResume,
      commandInstanceId: "cmd_start_persisted",
      sessionId: "persisted_session",
      issuedAt: "2026-01-01T00:00:00.000Z",
      payload: { mode: "collect", externalAiConsentAccepted: false, candidateProfileContextAccepted: false, finalSelectedSettingsPreviewAccepted: true },
    };

    const firstKernel = createDesktopRuntimeKernel("desktop_session", store);
    const started = await firstKernel.handle({ kind: RUNTIME_BRIDGE_KINDS.runtimeCommand, command });
    expect(started.ok && started.projection.status).toBe("collecting");

    const restartedKernel = createDesktopRuntimeKernel("desktop_session", store);
    const restored = await restartedKernel.handle({ kind: RUNTIME_BRIDGE_KINDS.runtimeProjection });

    expect(restored.ok && restored.projection.identity.sessionId).toBe("persisted_session");
    expect(restored.ok && restored.projection.status).toBe("collecting");
  });

  it("carries authoritative rolling response usage into a new session", async () => {
    const store = createMemoryRuntimeSessionStore();
    const recordedAt = new Date(Date.now() - 60 * 60 * 1_000).toISOString();
    const prior = createInitialRuntimeState("prior_response_session", recordedAt);
    await store.writeSession({
      ...prior,
      responseLedger: {
        sessionId: prior.sessionId,
        records: [{
          responseLedgerRecordId: "prior_confirmed_response",
          sessionId: prior.sessionId,
          vacancyId: "vacancy_prior",
          outcome: "sent_confirmed",
          submittedAt: recordedAt,
          recordedAt,
          countsTowardRolling24h: true,
          conservativeAmbiguityCount: false,
          evidenceRefs: ["submit:confirmed"],
          reasonCode: "sent_clean",
          responseGateRecordId: "prior_response_gate",
        }],
      },
      responseSafetyLedger: {
        ...prior.responseSafetyLedger,
        responseGateRecords: [{
          responseGateRecordId: "prior_response_gate",
          sessionId: prior.sessionId,
          vacancyId: "vacancy_prior",
          gateScope: "final_submit",
          checkedAt: recordedAt,
          allowed: true,
          gateDecisions: [],
          finalReasonCode: "response_submit_ready",
          submitEvidenceGateRecord: {
            submitEvidenceGateRecordId: "prior_submit_evidence_gate",
            sessionId: prior.sessionId,
            vacancyId: "vacancy_prior",
            checkedAt: recordedAt,
            clickPhase: "post_click_recheck",
            clickConfidence: "known",
            confirmationRecheckEvidenceRefs: ["submit:confirmed"],
            evidenceKind: "direct_confirmation",
            alreadyAppliedAfterClickEvidenceRefs: [],
            passed: true,
            reasonCodes: [],
          },
        }],
      },
    });

    const command: RuntimeCommandEnvelope = {
      commandId: RUNTIME_COMMAND_ID_MAP.startOrResume,
      commandInstanceId: "cmd_start_after_prior_response",
      sessionId: "next_response_session",
      issuedAt: new Date().toISOString(),
      payload: { mode: "collect", externalAiConsentAccepted: false, candidateProfileContextAccepted: false, finalSelectedSettingsPreviewAccepted: true },
    };
    const response = await createDesktopRuntimeKernel("desktop_session", store).handle({ kind: RUNTIME_BRIDGE_KINDS.runtimeCommand, command });
    const next = await store.readSession(command.sessionId);

    expect(response.ok && response.projection.ledgers.rolling24hSentCount).toBe(1);
    expect(next?.responseSubmissionHistory.records.map((record) => record.responseLedgerRecordId)).toEqual(["prior_confirmed_response"]);
    expect(next?.responseLedger.records).toHaveLength(0);
  });

  it("uses the runtime step budget as the product kernel default", async () => {
    const store = createMemoryRuntimeSessionStore();
    const orchestrator = createRuntimeOrchestrator({
      hh: createRouteBadQueueHhPort(3),
      ai: createRouteBadAiPort(),
    }, store);
    const command: RuntimeCommandEnvelope = {
      commandId: RUNTIME_COMMAND_ID_MAP.startOrResume,
      commandInstanceId: "cmd_start_kernel_step_budget",
      sessionId: "kernel_step_budget_session",
      issuedAt: "2026-01-01T00:00:00.000Z",
      payload: {
        mode: "collect_plus_process",
        externalAiConsentAccepted: true,
        candidateProfileContextAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
        sessionSnapshot: testAiSessionSnapshot("kernel_step_budget_session", "collect_plus_process", "2026-01-01T00:00:00.000Z"),
      },
    };
    const initial = createInitialRuntimeState(command.sessionId, command.issuedAt);
    await store.writeSession({
      ...initial,
      releaseCapabilityFlags: setCapabilityFlag(initial.releaseCapabilityFlags, "cap.ai_processing.enabled", true, "ready_for_ai_processing", command.issuedAt, ["acceptance:ai_processing"]),
    });

    const response = await createDesktopRuntimeKernel("desktop_session", store, orchestrator).handle({ kind: RUNTIME_BRIDGE_KINDS.runtimeCommand, command });
    const state = await store.readSession("kernel_step_budget_session");

    expect(response.ok && response.projection.status).toBe("done");
    expect(state?.hhVacancyTerminals).toHaveLength(3);
    expect(state?.events.some((event) => event.payload.reason === "durable_loop_step_budget_exhausted")).toBe(false);
  });

});

function createRouteBadQueueHhPort(count: number) {
  const base = createFakeHhPort();
  return {
    ...base,
    async collectSearchPage(command: Parameters<typeof base.collectSearchPage>[0]) {
      const queueCandidates = Array.from({ length: count }, (_, index) => ({
        sourceId: command.sourceId,
        sourceAttributionKey: "kernel-step-budget",
        vacancyId: `hh:kernel-bad-${index + 1}`,
        canonicalUrl: `https://hh.ru/vacancy/kernel-bad-${index + 1}`,
        title: `Bad Fit ${index + 1}`,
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
