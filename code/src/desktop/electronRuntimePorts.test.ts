import { describe, expect, it, vi } from "vitest";
import { createElectronRuntimePorts, type ElectronRuntimeBrowserPort } from "../../electron/electronRuntimePorts";
import type { BridgeJobEnvelope } from "../runtime/contracts/BridgeJobEnvelope";

describe("Electron runtime port routing", () => {
  it("adopts a successful fresh HH blocker probe for the following workflow command", async () => {
    const getBoundPage = vi.fn(async (_kind: string, _spaceId?: string, preferred?: number) => ({ tabId: preferred ?? 101, url: "https://hh.ru/vacancy/42", title: "HH", active: false, loading: false }));
    const runBridge = vi.fn(async (_kind: "hh" | "deepseek", _targetUrl: string | null, envelope: BridgeJobEnvelope, _ownerKey?: string) => ({
      bridgeJobId: envelope.bridgeJobId, sessionId: envelope.sessionId, correlationId: envelope.correlationId, commandId: envelope.commandId,
      target: "hh" as const, status: "succeeded" as const, startedAt: envelope.createdAt, finishedAt: envelope.createdAt,
      timeoutMs: envelope.timeoutMs, attempt: envelope.attempt, evidenceRefs: [], diagnostics: {},
      adapterCommandResult: {
        kind: "success" as const,
        observation: { observationName: "ordinary_response_path_absent", vacancy: { vacancyId: "42" } },
        diagnostics: { operationId: envelope.commandId, commandId: envelope.commandId, confidence: "high" as const, evidenceRefs: [] },
      },
    }));
    const browser: ElectronRuntimeBrowserPort = {
      getBoundPage,
      openFreshBoundPage: async () => ({ tabId: 909, url: "https://hh.ru/vacancy/42", title: "HH", active: false, loading: true }),
      inspectDeepSeekSpaces: async () => [], runBridge, showBoundSpace: async () => undefined, showBoundPage: async () => undefined,
      cancelPageAgentJobs: async () => undefined,
    };
    const ports = createElectronRuntimePorts(browser);
    const command = { commandId: "hh.scrape_vacancy" as const, operationId: "probe", sessionId: "session", correlationId: "corr", vacancy: { vacancyId: "42", sourceId: "s", sourceAttributionKey: "s", url: "https://hh.ru/vacancy/42" } };

    await ports.probeFreshHhVacancy(command);
    await ports.hh.scrapeVacancy({ ...command, operationId: "continue" });

    expect(runBridge.mock.calls.map((call) => call[2].tabId)).toEqual([909, 909]);
    expect(getBoundPage).toHaveBeenCalledWith("hh", undefined, 909);
  });

  it("adopts a successful fresh DeepSeek blocker probe for the next AI stage", async () => {
    const runBridge = vi.fn(async (_kind: "hh" | "deepseek", _targetUrl: string | null, envelope: BridgeJobEnvelope) => ({
      bridgeJobId: envelope.bridgeJobId, sessionId: envelope.sessionId, correlationId: envelope.correlationId, commandId: envelope.commandId,
      target: "deepseek" as const, status: "succeeded" as const, startedAt: envelope.createdAt, finishedAt: envelope.createdAt,
      timeoutMs: envelope.timeoutMs, attempt: envelope.attempt, evidenceRefs: [], diagnostics: {},
      adapterCommandResult: {
        kind: "success" as const,
        observation: { observationName: "fresh_chat_settings_verified", aiTaskId: "task", operationId: "probe", requestedSettings: { deepThinkEnabled: true, searchEnabled: false, responseMode: "expert" }, observedSettings: { deepThinkEnabled: true, searchEnabled: false, responseMode: "expert" }, composerReady: true, submitReady: false, evidenceRefs: [] },
        diagnostics: { operationId: envelope.commandId, commandId: envelope.commandId, confidence: "high" as const, evidenceRefs: [] },
      },
    }));
    const browser: ElectronRuntimeBrowserPort = {
      getBoundPage: async () => ({ tabId: 202, url: "https://chat.deepseek.com/", title: "DeepSeek", active: false, loading: false }),
      openFreshBoundPage: async () => ({ tabId: 919, url: "https://chat.deepseek.com/", title: "DeepSeek", active: false, loading: true }),
      inspectDeepSeekSpaces: async () => [], runBridge, showBoundSpace: async () => undefined, showBoundPage: async () => undefined,
      cancelPageAgentJobs: async () => undefined,
    };
    const ports = createElectronRuntimePorts(browser);
    const setup = { commandId: "deepseek.reset_with_fresh_chat" as const, operationId: "probe", sessionId: "session", correlationId: "corr", aiTaskId: "task", deepSeekSpaceId: "space", settings: { deepThinkEnabled: true, searchEnabled: false, responseMode: "expert" as const }, timeoutMs: 1_000 };

    await ports.probeFreshDeepSeek(setup);
    await ports.ai.runStage({ ...setup, commandId: "deepseek.submit_prompt", operationId: "continue", stage: "stage1_route_fit_capsule", promptText: "prompt", promptHash: "hash", attemptNumber: 1 });

    expect(runBridge.mock.calls.map((call) => call[2].tabId)).toEqual([919, 919]);
  });

  it("routes resume upkeep to the requested HH account space", async () => {
    const getBoundPage = vi.fn(async () => ({ tabId: 303, url: "https://hh.ru/applicant/resumes", title: "HH", active: true, loading: false }));
    const runBridge = vi.fn(async (_kind: "hh" | "deepseek", _targetUrl: string | null, envelope: BridgeJobEnvelope, _ownerKey?: string, _spaceId?: string) => ({
      bridgeJobId: envelope.bridgeJobId,
      sessionId: envelope.sessionId,
      correlationId: envelope.correlationId,
      commandId: envelope.commandId,
      target: "hh" as const,
      status: "failed" as const,
      startedAt: envelope.createdAt,
      finishedAt: envelope.createdAt,
      timeoutMs: envelope.timeoutMs,
      attempt: envelope.attempt,
      evidenceRefs: [],
      diagnostics: {},
    }));
    const browser: ElectronRuntimeBrowserPort = {
      getBoundPage,
      inspectDeepSeekSpaces: async () => [],
      runBridge,
      showBoundSpace: async () => undefined,
      cancelPageAgentJobs: async () => undefined,
    };

    await createElectronRuntimePorts(browser).hh.raiseResume!({
      commandId: "hh.raise_resume",
      operationId: "raise-a",
      sessionId: "upkeep",
      correlationId: "corr-upkeep",
      hhSpaceId: "hh-space-a",
      scope: "all",
      maxClicksPerRun: 20,
    });

    expect(getBoundPage).toHaveBeenCalledWith("hh", "hh-space-a");
    expect(runBridge.mock.calls[0]?.[4]).toBe("hh-space-a");
  });

  it("routes HH and DeepSeek commands to their bound isolated pages", async () => {
    const runBridge = vi.fn(async (kind: "hh" | "deepseek", _targetUrl: string | null, envelope: BridgeJobEnvelope, _ownerKey?: string, _spaceId?: string) => ({
      bridgeJobId: envelope.bridgeJobId,
      sessionId: envelope.sessionId,
      correlationId: envelope.correlationId,
      commandId: envelope.commandId,
      target: kind,
      status: "failed" as const,
      startedAt: envelope.createdAt,
      finishedAt: envelope.createdAt,
      timeoutMs: envelope.timeoutMs,
      attempt: envelope.attempt,
      evidenceRefs: [],
      diagnostics: { test: true },
    }));
    const showBoundSpace = vi.fn(async () => undefined);
    const cancelPageAgentJobs = vi.fn(async () => undefined);
    const browser: ElectronRuntimeBrowserPort = {
      getBoundPage: async (kind) => ({ tabId: kind === "hh" ? 101 : 202, url: kind === "hh" ? "https://hh.ru/search/vacancy" : "https://chat.deepseek.com/", title: kind, active: true, loading: false }),
      inspectDeepSeekSpaces: async () => [],
      runBridge,
      showBoundSpace,
      cancelPageAgentJobs,
    };
    const ports = createElectronRuntimePorts(browser);

    await ports.hh.collectSearchPage({
      commandId: "hh.collect_search_page",
      operationId: "collect_1",
      sessionId: "session_1",
      correlationId: "corr_1",
      sourceId: "source_1",
      sourceAttributionKey: "source_1",
      url: "https://hh.ru/search/vacancy?text=typescript",
    });
    await ports.ai.prepareFreshChat({
      commandId: "deepseek.create_fresh_chat",
      operationId: "ai_1",
      sessionId: "session_1",
      correlationId: "corr_1",
      aiTaskId: "task_1",
      deepSeekSpaceId: "22222222-2222-4222-8222-222222222222",
      settings: { deepThinkEnabled: true, searchEnabled: false, responseMode: "expert" },
      timeoutMs: 30_000,
    });
    await ports.cancelInFlight?.({ sessionId: "session_1", controlEpoch: 2 });

    expect(runBridge.mock.calls[0]?.slice(0, 2)).toEqual(["hh", "https://hh.ru/search/vacancy?text=typescript"]);
    expect(runBridge.mock.calls[1]?.slice(0, 2)).toEqual(["deepseek", "https://chat.deepseek.com/"]);
    expect(runBridge.mock.calls[1]?.[3]).toBe("deepseek-session:session_1:22222222-2222-4222-8222-222222222222");
    expect(showBoundSpace).not.toHaveBeenCalled();
    expect(runBridge.mock.calls[1]?.[4]).toBe("22222222-2222-4222-8222-222222222222");
    expect(runBridge.mock.calls[0]?.[2]).toMatchObject({ tabId: 101, executionWorld: "isolated" });
    expect(runBridge.mock.calls[1]?.[2]).toMatchObject({ tabId: 202, executionWorld: "isolated" });
    expect(cancelPageAgentJobs).toHaveBeenCalledWith({ sessionId: "session_1", controlEpoch: 2, reason: "pause_session" });
  });

  it("opens the HH company description page with the existing CRM parser command", async () => {
    const runBridge = vi.fn(async (_kind: "hh" | "deepseek", _targetUrl: string | null, envelope: BridgeJobEnvelope, _ownerKey?: string) => ({
      bridgeJobId: envelope.bridgeJobId,
      sessionId: envelope.sessionId,
      correlationId: envelope.correlationId,
      commandId: envelope.commandId,
      target: "hh" as const,
      status: "failed" as const,
      startedAt: envelope.createdAt,
      finishedAt: envelope.createdAt,
      timeoutMs: envelope.timeoutMs,
      attempt: envelope.attempt,
      evidenceRefs: [],
      diagnostics: {},
    }));
    const browser: ElectronRuntimeBrowserPort = {
      getBoundPage: async () => ({ tabId: 101, url: "https://hh.ru/vacancy/42", title: "HH", active: true, loading: false }),
      inspectDeepSeekSpaces: async () => [],
      runBridge,
      showBoundSpace: async () => undefined,
      cancelPageAgentJobs: async () => undefined,
    };

    await createElectronRuntimePorts(browser).hh.collectCompany!({
      commandId: "hh.collect_candidate_crm",
      operationId: "company_9",
      sessionId: "session_1",
      correlationId: "corr_1",
      surface: "employer",
      cutoffAt: "1970-01-01T00:00:00.000Z",
      employerId: "9",
    });

    expect(runBridge.mock.calls[0]?.slice(0, 2)).toEqual(["hh", "https://hh.ru/employer/9?tab=DESCRIPTION"]);
    expect(runBridge.mock.calls[0]?.[2].payload).toMatchObject({ commandId: "hh.collect_candidate_crm", surface: "employer", employerId: "9" });
    expect(runBridge.mock.calls[0]?.[3]).toBeUndefined();
  });

  it("pins fresh-chat setup and stage execution to one hidden DeepSeek worker", async () => {
    let nextPage = 200;
    const runBridge = vi.fn(async (kind: "hh" | "deepseek", _targetUrl: string | null, envelope: BridgeJobEnvelope, _ownerKey?: string) => ({
      bridgeJobId: envelope.bridgeJobId,
      sessionId: envelope.sessionId,
      correlationId: envelope.correlationId,
      commandId: envelope.commandId,
      target: kind,
      status: "failed" as const,
      startedAt: envelope.createdAt,
      finishedAt: envelope.createdAt,
      timeoutMs: envelope.timeoutMs,
      attempt: envelope.attempt,
      evidenceRefs: [],
      diagnostics: {},
    }));
    const showBoundPage = vi.fn(async () => undefined);
    const browser: ElectronRuntimeBrowserPort = {
      getBoundPage: async () => ({ tabId: nextPage++, url: "https://chat.deepseek.com/", title: "DeepSeek", active: true, loading: false }),
      inspectDeepSeekSpaces: async () => [],
      runBridge,
      showBoundSpace: async () => undefined,
      showBoundPage,
      cancelPageAgentJobs: async () => undefined,
    };
    const ports = createElectronRuntimePorts(browser);
    const base = {
      sessionId: "session-pinned",
      correlationId: "corr-pinned",
      aiTaskId: "task-pinned",
      deepSeekSpaceId: "space-pinned",
      settings: { deepThinkEnabled: true, searchEnabled: false, responseMode: "expert" as const },
      timeoutMs: 1_000,
    };

    await ports.ai.prepareFreshChat({ ...base, commandId: "deepseek.create_fresh_chat", operationId: "prepare-pinned" });
    await ports.ai.runStage({
      ...base,
      commandId: "deepseek.submit_prompt",
      operationId: "run-pinned",
      stage: "stage1_route_fit_capsule",
      promptText: "prompt",
      promptHash: "hash",
      attemptNumber: 1,
    });

    expect(runBridge.mock.calls.map((call) => call[2].tabId)).toEqual([200, 200]);
    expect(runBridge.mock.calls.map((call) => call[3])).toEqual([
      "deepseek-session:session-pinned:space-pinned",
      "deepseek-session:session-pinned:space-pinned",
    ]);
    expect(showBoundPage).not.toHaveBeenCalled();
  });

  it("keeps response commands on one vacancy-owned page and honors read-only navigation", async () => {
    const runBridge = vi.fn(async (kind: "hh" | "deepseek", _targetUrl: string | null, envelope: BridgeJobEnvelope, _ownerKey?: string) => ({
      bridgeJobId: envelope.bridgeJobId,
      sessionId: envelope.sessionId,
      correlationId: envelope.correlationId,
      commandId: envelope.commandId,
      target: kind,
      status: "failed" as const,
      startedAt: envelope.createdAt,
      finishedAt: envelope.createdAt,
      timeoutMs: envelope.timeoutMs,
      attempt: envelope.attempt,
      evidenceRefs: [],
      diagnostics: { test: true },
    }));
    const browser: ElectronRuntimeBrowserPort = {
      getBoundPage: async () => ({ tabId: 101, url: "https://hh.ru/vacancy/42", title: "HH", active: true, loading: false }),
      inspectDeepSeekSpaces: async () => [],
      runBridge,
      showBoundSpace: async () => undefined,
      cancelPageAgentJobs: async () => undefined,
    };
    const ports = createElectronRuntimePorts(browser);
    const base = {
      operationId: "response_1",
      sessionId: "session_1",
      correlationId: "corr_1",
      vacancyId: "42",
      canonicalUrl: "https://hh.ru/vacancy/42",
      responseUrl: "https://hh.ru/applicant/vacancy_response?vacancyId=42",
      responseAttemptId: "attempt_1",
    };

    await ports.hh.readNativeTest!({ ...base, commandId: "hh.read_native_test", allowResponseSurfaceNavigation: false });
    await ports.hh.executeResponseFlow!({
      ...base,
      commandId: "hh.execute_response_flow",
      finalCoverLetterText: "Здравствуйте",
      attemptNumber: 1,
      authorization: {
        authority: "capital_runtime",
        decision: "allow",
        authorizationId: "authorization_1",
        sessionId: base.sessionId,
        vacancyId: base.vacancyId,
        canonicalUrl: base.canonicalUrl,
        responseUrl: base.responseUrl,
        responseGateRecordId: "gate_1",
        capabilityFlag: "cap.response_submit.enabled",
        issuedAt: "2026-07-12T00:00:00.000Z",
        reasonCodes: [],
      },
    });

    expect(runBridge.mock.calls[0]?.slice(0, 2)).toEqual(["hh", "https://hh.ru/vacancy/42"]);
    expect(runBridge.mock.calls[0]?.[3]).toBe("hh-response:session_1:42");
    expect(runBridge.mock.calls[1]?.slice(0, 2)).toEqual(["hh", "https://hh.ru/applicant/vacancy_response?vacancyId=42"]);
    expect(runBridge.mock.calls[1]?.[3]).toBe("hh-response:session_1:42");
  });

  it("retries an aborted canonical recheck without clicking submit again", async () => {
    let confirmationAttempt = 0;
    const runBridge = vi.fn(async (kind: "hh" | "deepseek", _targetUrl: string | null, envelope: BridgeJobEnvelope, _ownerKey?: string) => {
      const common = {
        bridgeJobId: envelope.bridgeJobId,
        sessionId: envelope.sessionId,
        correlationId: envelope.correlationId,
        commandId: envelope.commandId,
        target: kind,
        status: "succeeded" as const,
        startedAt: envelope.createdAt,
        finishedAt: envelope.createdAt,
        timeoutMs: envelope.timeoutMs,
        attempt: envelope.attempt,
        evidenceRefs: [],
        diagnostics: {},
      };
      if (envelope.commandId === "hh.confirm_post_click_evidence") {
        confirmationAttempt += 1;
        if (confirmationAttempt === 1) throw new Error("ERR_ABORTED (-3) loading 'https://hh.ru/vacancy/42'");
        return {
          ...common,
          adapterCommandResult: {
            kind: "success" as const,
            observation: {
              attemptId: "attempt_recheck",
              vacancyId: "42",
              canonicalUrl: "https://hh.ru/vacancy/42",
              observedAt: "2026-07-16T02:00:02.000Z",
              observationKind: "post_click_applied_state_candidate" as const,
              currentVacancyBinding: true,
              selectorEvidenceRefs: ['[data-qa="vacancy-response-link-view-topic"]'],
              textEvidenceRefs: ["hh_text:Вы откликнулись"],
              scopedExcludedControlDiagnostics: [],
              afterSubmitOrRecheckSnapshotRef: "hh_post_click:attempt_recheck:1",
              diagnostics: [],
            },
            diagnostics: { operationId: "response_recheck_confirm_post_click", commandId: envelope.commandId, confidence: "high" as const, evidenceRefs: ["fresh_canonical_recheck"] },
          },
        };
      }
      return {
        ...common,
        adapterCommandResult: {
          kind: "success" as const,
          observation: {
            attemptId: "attempt_recheck",
            vacancyId: "42",
            canonicalUrl: "https://hh.ru/vacancy/42",
            responseUrl: "https://hh.ru/applicant/vacancy_response?vacancyId=42",
            attemptNumber: 1,
            flowOutcome: "ambiguous_after_click" as const,
            reasonCode: "submit_click_dispatched_pending_independent_recheck",
            responseSurfacePhase: "pre_submit_modal" as const,
            letterInserted: true,
            followupLetterAttached: false,
            clickStatus: "acknowledged" as const,
            clickTimestamp: "2026-07-16T02:00:01.000Z",
            diagnostics: ["submit_evidence_missing" as const],
            evidenceRefs: ["submit_clicked"],
          },
          diagnostics: { operationId: "response_recheck", commandId: envelope.commandId, confidence: "high" as const, evidenceRefs: ["submit_clicked"] },
        },
      };
    });
    const releaseBridgeOwner = vi.fn();
    const browser: ElectronRuntimeBrowserPort = {
      getBoundPage: async () => ({ tabId: 101, url: "https://hh.ru/vacancy/42", title: "HH", active: true, loading: false }),
      inspectDeepSeekSpaces: async () => [],
      runBridge,
      releaseBridgeOwner,
      showBoundSpace: async () => undefined,
      cancelPageAgentJobs: async () => undefined,
    };
    const ports = createElectronRuntimePorts(browser);

    const result = await ports.hh.executeResponseFlow!({
      commandId: "hh.execute_response_flow",
      operationId: "response_recheck",
      sessionId: "session_1",
      correlationId: "corr_1",
      vacancyId: "42",
      canonicalUrl: "https://hh.ru/vacancy/42",
      responseUrl: "https://hh.ru/applicant/vacancy_response?vacancyId=42",
      responseAttemptId: "attempt_recheck",
      finalCoverLetterText: "Здравствуйте",
      attemptNumber: 1,
      authorization: {
        authority: "capital_runtime",
        decision: "allow",
        authorizationId: "authorization_recheck",
        sessionId: "session_1",
        vacancyId: "42",
        canonicalUrl: "https://hh.ru/vacancy/42",
        responseUrl: "https://hh.ru/applicant/vacancy_response?vacancyId=42",
        responseGateRecordId: "gate_recheck",
        capabilityFlag: "cap.response_submit.enabled",
        issuedAt: "2026-07-16T02:00:00.000Z",
        reasonCodes: [],
      },
    });

    expect(result).toMatchObject({ kind: "success", observation: { flowOutcome: "sent_confirmed", reasonCode: "sent_clean_rechecked" } });
    expect(runBridge).toHaveBeenCalledTimes(3);
    expect(runBridge.mock.calls[2]?.slice(0, 2)).toEqual(["hh", "https://hh.ru/vacancy/42"]);
    expect(runBridge.mock.calls[2]?.[2]).toMatchObject({ commandId: "hh.confirm_post_click_evidence" });
    expect(runBridge.mock.calls[2]?.[3]).toBe("hh-response:session_1:42");
    expect(releaseBridgeOwner).toHaveBeenCalledOnce();
  });

  it("preserves the exact post-click recheck failure instead of silently returning a generic ambiguity", async () => {
    const runBridge = vi.fn(async (_kind: "hh" | "deepseek", _targetUrl: string | null, envelope: BridgeJobEnvelope) => ({
      bridgeJobId: envelope.bridgeJobId,
      sessionId: envelope.sessionId,
      correlationId: envelope.correlationId,
      commandId: envelope.commandId,
      target: "hh" as const,
      status: "succeeded" as const,
      startedAt: envelope.createdAt,
      finishedAt: envelope.createdAt,
      timeoutMs: envelope.timeoutMs,
      attempt: envelope.attempt,
      evidenceRefs: [],
      diagnostics: {},
      adapterCommandResult: envelope.commandId === "hh.confirm_post_click_evidence"
        ? { kind: "timeout" as const, operation: "page_agent_timeout", diagnostics: { operationId: envelope.commandId, commandId: envelope.commandId, confidence: "high" as const, evidenceRefs: ["canonical_recheck_timeout"] } }
        : {
            kind: "success" as const,
            observation: {
              attemptId: "attempt_timeout",
              vacancyId: "42",
              canonicalUrl: "https://hh.ru/vacancy/42",
              responseUrl: "https://hh.ru/applicant/vacancy_response?vacancyId=42",
              attemptNumber: 1,
              flowOutcome: "ambiguous_after_click" as const,
              reasonCode: "submit_click_dispatched_pending_independent_recheck",
              responseSurfacePhase: "pre_submit_modal" as const,
              letterInserted: true,
              followupLetterAttached: false,
              clickStatus: "acknowledged" as const,
              clickTimestamp: "2026-07-16T02:00:01.000Z",
              diagnostics: ["submit_evidence_missing" as const],
              evidenceRefs: ["submit_clicked"],
            },
            diagnostics: { operationId: envelope.commandId, commandId: envelope.commandId, confidence: "high" as const, evidenceRefs: ["submit_clicked"] },
          },
    }));
    const browser: ElectronRuntimeBrowserPort = {
      getBoundPage: async () => ({ tabId: 101, url: "https://hh.ru/vacancy/42", title: "HH", active: true, loading: false }),
      inspectDeepSeekSpaces: async () => [],
      runBridge,
      showBoundSpace: async () => undefined,
      cancelPageAgentJobs: async () => undefined,
    };

    const result = await createElectronRuntimePorts(browser).hh.executeResponseFlow!({
      commandId: "hh.execute_response_flow",
      operationId: "response_timeout",
      sessionId: "session_1",
      correlationId: "corr_1",
      vacancyId: "42",
      canonicalUrl: "https://hh.ru/vacancy/42",
      responseUrl: "https://hh.ru/applicant/vacancy_response?vacancyId=42",
      responseAttemptId: "attempt_timeout",
      finalCoverLetterText: "Здравствуйте",
      attemptNumber: 1,
      authorization: {
        authority: "capital_runtime",
        decision: "allow",
        authorizationId: "authorization_timeout",
        sessionId: "session_1",
        vacancyId: "42",
        canonicalUrl: "https://hh.ru/vacancy/42",
        responseUrl: "https://hh.ru/applicant/vacancy_response?vacancyId=42",
        responseGateRecordId: "gate_timeout",
        capabilityFlag: "cap.response_submit.enabled",
        issuedAt: "2026-07-16T02:00:00.000Z",
        reasonCodes: [],
      },
    });

    expect(result).toMatchObject({
      kind: "success",
      observation: { flowOutcome: "ambiguous_after_click", reasonCode: "post_click_recheck_failed:page_agent_timeout" },
      diagnostics: { evidenceRefs: expect.arrayContaining(["canonical_recheck_timeout"]) },
    });
  });

  it("rejects an HH observation when the verified subject lease changes during the page-agent effect", async () => {
    const assertLease = vi.fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("candidate_crm_hh_identity_changed"));
    const browser: ElectronRuntimeBrowserPort = {
      getBoundPage: async () => ({ tabId: 101, url: "https://hh.ru/search/vacancy", title: "HH", active: true, loading: false }),
      inspectDeepSeekSpaces: async () => [],
      runBridge: vi.fn(async (_kind, _targetUrl, envelope) => ({
        bridgeJobId: envelope.bridgeJobId,
        sessionId: envelope.sessionId,
        correlationId: envelope.correlationId,
        commandId: envelope.commandId,
        target: "hh" as const,
        status: "succeeded" as const,
        startedAt: envelope.createdAt,
        finishedAt: envelope.createdAt,
        timeoutMs: envelope.timeoutMs,
        attempt: envelope.attempt,
        evidenceRefs: [],
        diagnostics: {},
        adapterCommandResult: {
          kind: "success" as const,
          observation: { observationName: "search_vacancies_collected" },
          diagnostics: { operationId: "collect_lease", commandId: "hh.collect_search_page", confidence: "high" as const, evidenceRefs: [] },
        },
      })),
      showBoundSpace: async () => undefined,
      cancelPageAgentJobs: async () => undefined,
    };

    const result = await createElectronRuntimePorts(browser, assertLease).hh.collectSearchPage({
      commandId: "hh.collect_search_page",
      operationId: "collect_lease",
      sessionId: "session_lease",
      correlationId: "corr_lease",
      sourceId: "source_lease",
      sourceAttributionKey: "source_lease",
      url: "https://hh.ru/search/vacancy",
    });

    expect(result).toMatchObject({ kind: "retryable_infrastructure_error", reason: "candidate_crm_hh_identity_changed" });
    expect(assertLease).toHaveBeenNthCalledWith(1, "session_lease");
    expect(assertLease).toHaveBeenNthCalledWith(2, "session_lease");
  });

  it("resolves an open HH search tab when the active tab is not a source", async () => {
    const browser: ElectronRuntimeBrowserPort = {
      getBoundPage: async () => ({ tabId: 1, url: "https://hh.ru/", title: "HH", active: true, loading: false }),
      getBoundPages: async () => [
        { tabId: 1, url: "https://hh.ru/", title: "HH", active: true, loading: false },
        { tabId: 2, url: "https://hh.ru/search/vacancy?text=typescript", title: "Поиск", active: false, loading: false },
      ],
      inspectDeepSeekSpaces: async () => [],
      runBridge: async () => { throw new Error("not_used"); },
      showBoundSpace: async () => undefined,
      cancelPageAgentJobs: async () => undefined,
    };

    const result = await createElectronRuntimePorts(browser).hh.inspectCurrentContext({
      commandId: "hh.inspect_current_context",
      operationId: "inspect_fallback",
      sessionId: "session_1",
      correlationId: "corr_1",
    });

    expect(result).toMatchObject({ kind: "success", observation: { resolution: "fallback_open_search_tabs", url: "https://hh.ru/search/vacancy?text=typescript" } });
  });
});
