import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { BridgeJobEnvelope } from "../src/runtime/contracts/BridgeJobEnvelope";
import { DEFAULT_DEEPSEEK_SETTINGS } from "../src/domain/settings/DeepSeekSettings";
import { stableHash } from "../src/prompts/stableHash";
import type { BrowserHost } from "./browserHost";
import { runCandidateCrmAi } from "./candidateCrmAi";

describe("Candidate CRM DeepSeek control", () => {
  it("reuses a fresh ready account-health snapshot instead of probing every DeepSeek Space", async () => {
    const inspectDeepSeekSpaces = vi.fn(async () => {
      throw new Error("unexpected_live_probe");
    });
    const runVisibleBridge = vi.fn(async (_kind: string, _url: string | null, envelope: BridgeJobEnvelope) => {
      const command = envelope.payload as Record<string, unknown>;
      return command.commandId === "deepseek.create_fresh_chat"
        ? success({ observationName: "fresh_chat_settings_verified" })
        : success(boundAnswer(command, "CACHED_HEALTH_ANSWER"));
    });
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: [], deepseekSpaceIds: ["deepseek-1", "deepseek-2"] }),
      cachedDeepSeekSpaces: () => [{ spaceId: "deepseek-1", label: "DeepSeek 1", status: "ready" }],
      inspectDeepSeekSpaces,
      runVisibleBridge,
    } as unknown as BrowserHost;

    await expect(runCandidateCrmAi(browser, "task-cache", "candidate_crm_chat_reply", "prompt", "hash", DEFAULT_DEEPSEEK_SETTINGS)).resolves.toMatchObject({ text: "CACHED_HEALTH_ANSWER" });

    expect(inspectDeepSeekSpaces).not.toHaveBeenCalled();
  });

  it("falls back to one live health inspection when the cached roster is incomplete", async () => {
    const inspectDeepSeekSpaces = vi.fn(async () => [
      { spaceId: "deepseek-1", label: "DeepSeek 1", status: "ready" as const },
      { spaceId: "deepseek-2", label: "DeepSeek 2", status: "ready" as const },
    ]);
    const runVisibleBridge = vi.fn(async (_kind: string, _url: string | null, envelope: BridgeJobEnvelope) => {
      const command = envelope.payload as Record<string, unknown>;
      return command.commandId === "deepseek.create_fresh_chat"
        ? success({ observationName: "fresh_chat_settings_verified" })
        : success(boundAnswer(command, "LIVE_HEALTH_ANSWER"));
    });
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: [], deepseekSpaceIds: ["deepseek-1", "deepseek-2"] }),
      cachedDeepSeekSpaces: () => [{ spaceId: "deepseek-1", label: "DeepSeek 1", status: "login_required", reason: "login_required" }],
      inspectDeepSeekSpaces,
      runVisibleBridge,
    } as unknown as BrowserHost;

    await expect(runCandidateCrmAi(browser, "task-cache-miss", "candidate_crm_chat_reply", "prompt", "hash", DEFAULT_DEEPSEEK_SETTINGS)).resolves.toMatchObject({ text: "LIVE_HEALTH_ANSWER" });

    expect(inspectDeepSeekSpaces).toHaveBeenCalledOnce();
  });

  it("does not inspect or call DeepSeek when the operational roster is empty", async () => {
    const inspectDeepSeekSpaces = vi.fn(async () => [{ spaceId: "outside-roster", label: "Outside", status: "ready" as const }]);
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: [], deepseekSpaceIds: [] }),
      cachedDeepSeekSpaces: () => [{ spaceId: "outside-roster", label: "Outside", status: "ready" }],
      inspectDeepSeekSpaces,
      runVisibleBridge: vi.fn(),
    } as unknown as BrowserHost;

    await expect(runCandidateCrmAi(browser, "task-empty", "candidate_crm_chat_reply", "prompt", "hash", DEFAULT_DEEPSEEK_SETTINGS)).rejects.toThrow("candidate_crm_autopilot_deepseek_missing");

    expect(inspectDeepSeekSpaces).not.toHaveBeenCalled();
    expect(browser.runVisibleBridge).not.toHaveBeenCalled();
  });

  it("returns bound AI provenance for the exact account, prompt, and answer", async () => {
    const answer = "BOUND_ANSWER";
    const prompt = "PROMPT_TEXT";
    const promptHash = "prompt-hash";
    const operations: Parameters<NonNullable<Parameters<typeof runCandidateCrmAi>[9]>>[0][] = [];
    const runVisibleBridge = vi.fn(async (_kind: string, _url: string | null, envelope: BridgeJobEnvelope) => {
      const command = envelope.payload as Record<string, unknown>;
      if (command.commandId === "deepseek.create_fresh_chat") return {
        status: "succeeded",
        startedAt: "2026-07-14T08:00:00.000Z",
        finishedAt: "2026-07-14T08:00:01.000Z",
        frameMetadata: { tabId: 42 },
        adapterCommandResult: { kind: "success", observation: { observationName: "fresh_chat_settings_verified" } },
      };
      return {
        status: "succeeded",
        startedAt: "2026-07-14T08:00:01.000Z",
        finishedAt: "2026-07-14T08:00:04.000Z",
        frameMetadata: { tabId: 42 },
        adapterCommandResult: { kind: "success", observation: boundAnswer(command, answer) },
      };
    });
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: [], deepseekSpaceIds: ["deepseek-1"] }),
      inspectDeepSeekSpaces: async () => [{ spaceId: "deepseek-1", label: "DeepSeek 1", status: "ready" }],
      runVisibleBridge,
    } as unknown as BrowserHost;

    const result = await runCandidateCrmAi(browser, "task-1", "candidate_crm_chat_reply", prompt, promptHash, DEFAULT_DEEPSEEK_SETTINGS, 7, undefined, undefined, (operation) => { operations.push(operation); });

    expect(result).toEqual({
      text: answer,
      deepSeekSpaceId: "deepseek-1",
      promptHash,
      aiInputHash: `sha256:${createHash("sha256").update(prompt).digest("hex")}`,
      answerHash: `sha256:${createHash("sha256").update(answer).digest("hex")}`,
      value: answer,
      attemptNumber: 1,
      bindingEvidence: {
        promptHash,
        submittedPromptHash: promptHash,
        assistantAnswerIndex: 1,
        preSubmitAssistantCount: 0,
        answerSourceMode: "fixture_bound_answer",
        stable: true,
      },
    });
    expect(operations).toMatchObject([
      { event: "operation_finished", provider: "deepseek", providerSpaceId: "deepseek-1", webContentsId: 42, commandId: "deepseek.create_fresh_chat", operationStartedAt: "2026-07-14T08:00:00.000Z", operationFinishedAt: "2026-07-14T08:00:01.000Z", errorCode: null },
      { event: "operation_finished", provider: "deepseek", providerSpaceId: "deepseek-1", webContentsId: 42, commandId: "deepseek.submit_prompt", operationStartedAt: "2026-07-14T08:00:01.000Z", operationFinishedAt: "2026-07-14T08:00:04.000Z", errorCode: null },
    ]);
  });

  it("rotates to another Space when the first answer is not bound to the submitted operation", async () => {
    let answerAttempt = 0;
    const runVisibleBridge = vi.fn(async (_kind: string, _url: string | null, envelope: BridgeJobEnvelope) => {
      const command = envelope.payload as Record<string, unknown>;
      if (command.commandId === "deepseek.create_fresh_chat") return success({ observationName: "fresh_chat_settings_verified" });
      answerAttempt += 1;
      const answer = boundAnswer(command, answerAttempt === 1 ? "STALE" : "VALID");
      if (answerAttempt === 1) answer.operationId = "another-operation";
      return success(answer);
    });
    const browser = readyBrowser(runVisibleBridge, ["deepseek-1", "deepseek-2"]);

    const result = await runCandidateCrmAi(browser, "task-1", "candidate_crm_chat_reply", "prompt", "prompt-hash", DEFAULT_DEEPSEEK_SETTINGS, 7);

    expect(result.value).toBe("VALID");
    expect(answerAttempt).toBe(2);
  });

  it("parses inside Space rotation so malformed account A cannot block valid account B", async () => {
    let answerAttempt = 0;
    const runVisibleBridge = vi.fn(async (_kind: string, _url: string | null, envelope: BridgeJobEnvelope) => {
      const command = envelope.payload as Record<string, unknown>;
      if (command.commandId === "deepseek.create_fresh_chat") return success({ observationName: "fresh_chat_settings_verified" });
      answerAttempt += 1;
      return success(boundAnswer(command, answerAttempt === 1 ? "not-json" : '{"ok":true}'));
    });
    const browser = readyBrowser(runVisibleBridge, ["deepseek-1", "deepseek-2"]);

    const result = await runCandidateCrmAi(browser, "task-1", "candidate_crm_chat_reply", "prompt", "prompt-hash", DEFAULT_DEEPSEEK_SETTINGS, 7, undefined, (text) => JSON.parse(text) as { ok: boolean });

    expect(result.value).toEqual({ ok: true });
    expect(answerAttempt).toBe(2);
  });

  it("does not rotate accounts after a user-control cancellation", async () => {
    const runVisibleBridge = vi.fn(async (_kind: string, _url: string | null, envelope: BridgeJobEnvelope) => {
      expect(envelope.cancellation.cancellationKey).toBe("task-1");
      expect(envelope.payload).toMatchObject({ controlEpoch: 7 });
      throw new Error("page_agent_pause_session");
    });
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: [], deepseekSpaceIds: ["deepseek-1", "deepseek-2"] }),
      inspectDeepSeekSpaces: async () => [
        { spaceId: "deepseek-1", label: "DeepSeek 1", status: "ready" },
        { spaceId: "deepseek-2", label: "DeepSeek 2", status: "ready" },
      ],
      runVisibleBridge,
    } as unknown as BrowserHost;

    await expect(runCandidateCrmAi(browser, "task-1", "candidate_crm_chat_reply", "prompt", "hash", DEFAULT_DEEPSEEK_SETTINGS, 7)).rejects.toThrow("page_agent_pause_session");
    expect(runVisibleBridge).toHaveBeenCalledTimes(1);
  });

  it("does not fan a shared network failure out across every DeepSeek account", async () => {
    const operations: Parameters<NonNullable<Parameters<typeof runCandidateCrmAi>[9]>>[0][] = [];
    const runVisibleBridge = vi.fn(async () => { throw new Error("ERR_INTERNET_DISCONNECTED"); });
    const browser = readyBrowser(runVisibleBridge, ["deepseek-1", "deepseek-2", "deepseek-3"]);

    await expect(runCandidateCrmAi(browser, "task-network", "candidate_crm_chat_reply", "prompt", "hash", DEFAULT_DEEPSEEK_SETTINGS, 7, undefined, undefined, (operation) => { operations.push(operation); })).rejects.toThrow("ERR_INTERNET_DISCONNECTED");

    expect(runVisibleBridge).toHaveBeenCalledTimes(1);
    expect(operations[0]?.errorCode).toBe("err_internet_disconnected");
  });

  it("treats a failed readiness probe as retryable infrastructure trouble, not a missing login", async () => {
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: [], deepseekSpaceIds: ["deepseek-1", "deepseek-2"] }),
      inspectDeepSeekSpaces: async () => [
        { spaceId: "deepseek-1", label: "DeepSeek 1", status: "unavailable", reason: "probe_failed" },
        { spaceId: "deepseek-2", label: "DeepSeek 2", status: "loading", reason: "page_loading" },
      ],
      runVisibleBridge: vi.fn(),
    } as unknown as BrowserHost;

    await expect(runCandidateCrmAi(browser, "task-probe", "candidate_crm_chat_reply", "prompt", "hash", DEFAULT_DEEPSEEK_SETTINGS)).rejects.toThrow("candidate_crm_autopilot_deepseek_failed");
    expect(browser.runVisibleBridge).not.toHaveBeenCalled();
  });

  it("runs the passive daily digest in one hidden owned renderer and releases it", async () => {
    const runBridge = vi.fn(async (_kind: string, _url: string | null, envelope: BridgeJobEnvelope, _ownerKey?: string) => {
      const command = envelope.payload as Record<string, unknown>;
      return command.commandId === "deepseek.create_fresh_chat"
        ? success({ observationName: "fresh_chat_settings_verified" })
        : success(boundAnswer(command, "DAILY_DIGEST"));
    });
    const releaseBridgeOwner = vi.fn();
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: [], deepseekSpaceIds: ["deepseek-1"] }),
      inspectDeepSeekSpaces: async () => [{ spaceId: "deepseek-1", label: "DeepSeek 1", status: "ready" }],
      runBridge,
      runVisibleBridge: vi.fn(),
      releaseBridgeOwner,
    } as unknown as BrowserHost;

    await runCandidateCrmAi(browser, "digest-1", "candidate_crm_daily_digest", "prompt", "prompt-hash", DEFAULT_DEEPSEEK_SETTINGS);

    expect(browser.runVisibleBridge).not.toHaveBeenCalled();
    expect(runBridge).toHaveBeenCalledTimes(2);
    expect(runBridge.mock.calls.map((call) => call[3])).toEqual(["candidate-crm-ai:digest-1", "candidate-crm-ai:digest-1"]);
    expect(releaseBridgeOwner).toHaveBeenCalledOnce();
    expect(releaseBridgeOwner).toHaveBeenCalledWith("deepseek", "candidate-crm-ai:digest-1", "deepseek-1");
  });

  it("keeps profile rule compilation out of visible tabs", async () => {
    const runBridge = vi.fn(async (_kind: string, _url: string | null, envelope: BridgeJobEnvelope) => {
      const command = envelope.payload as Record<string, unknown>;
      return command.commandId === "deepseek.create_fresh_chat"
        ? success({ observationName: "fresh_chat_settings_verified" })
        : success(boundAnswer(command, "FIT_CONTRACT_START\nCHECK: work_format_fit|HARD|Формат|Удалённо\nFIT_CONTRACT_END"));
    });
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: [], deepseekSpaceIds: ["deepseek-1"] }),
      inspectDeepSeekSpaces: async () => [{ spaceId: "deepseek-1", label: "DeepSeek 1", status: "ready" }],
      runBridge,
      runVisibleBridge: vi.fn(),
      releaseBridgeOwner: vi.fn(),
    } as unknown as BrowserHost;

    await runCandidateCrmAi(browser, "contract-1", "contract_compile_from_profile", "prompt", "prompt-hash", DEFAULT_DEEPSEEK_SETTINGS);

    expect(browser.runVisibleBridge).not.toHaveBeenCalled();
    expect(runBridge).toHaveBeenCalledTimes(2);
  });

  it("does not compete with the DeepSeek Space currently visible to the user", async () => {
    const runBridge = vi.fn();
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: [], deepseekSpaceIds: ["deepseek-1"] }),
      cachedDeepSeekSpaces: () => [{ spaceId: "deepseek-1", label: "DeepSeek 1", status: "ready" }],
      userVisibleSpaceId: () => "deepseek-1",
      runBridge,
    } as unknown as BrowserHost;

    await expect(runCandidateCrmAi(browser, "digest-visible", "candidate_crm_daily_digest", "prompt", "prompt-hash", DEFAULT_DEEPSEEK_SETTINGS)).rejects.toThrow("browser_execution_busy");

    expect(runBridge).not.toHaveBeenCalled();
  });

  it("uses another ready DeepSeek Space for a digest while the user works in one profile", async () => {
    const runBridge = vi.fn(async (_kind: string, _url: string | null, envelope: BridgeJobEnvelope, _ownerKey?: string, _spaceId?: string) => {
      const command = envelope.payload as Record<string, unknown>;
      return command.commandId === "deepseek.create_fresh_chat"
        ? success({ observationName: "fresh_chat_settings_verified" })
        : success(boundAnswer(command, "BACKGROUND_DIGEST"));
    });
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: [], deepseekSpaceIds: ["deepseek-1", "deepseek-2"] }),
      cachedDeepSeekSpaces: () => [
        { spaceId: "deepseek-1", label: "DeepSeek 1", status: "ready" },
        { spaceId: "deepseek-2", label: "DeepSeek 2", status: "ready" },
      ],
      userVisibleSpaceId: () => "deepseek-1",
      runBridge,
      releaseBridgeOwner: vi.fn(),
    } as unknown as BrowserHost;

    await expect(runCandidateCrmAi(browser, "digest-other", "candidate_crm_daily_digest", "prompt", "prompt-hash", DEFAULT_DEEPSEEK_SETTINGS)).resolves.toMatchObject({ deepSeekSpaceId: "deepseek-2" });

    expect(runBridge.mock.calls.every((call) => call[4] === "deepseek-2")).toBe(true);
  });

  it("stops a hidden digest when the user opens its Space between setup and submit", async () => {
    let visibleSpaceId: string | null = null;
    const runBridge = vi.fn(async (_kind: string, _url: string | null, envelope: BridgeJobEnvelope) => {
      const command = envelope.payload as Record<string, unknown>;
      visibleSpaceId = "deepseek-1";
      return command.commandId === "deepseek.create_fresh_chat"
        ? success({ observationName: "fresh_chat_settings_verified" })
        : success(boundAnswer(command, "MUST_NOT_BE_SENT"));
    });
    const releaseBridgeOwner = vi.fn();
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: [], deepseekSpaceIds: ["deepseek-1"] }),
      cachedDeepSeekSpaces: () => [{ spaceId: "deepseek-1", label: "DeepSeek 1", status: "ready" }],
      userVisibleSpaceId: () => visibleSpaceId,
      runBridge,
      releaseBridgeOwner,
    } as unknown as BrowserHost;

    await expect(runCandidateCrmAi(browser, "digest-focus-race", "candidate_crm_daily_digest", "prompt", "prompt-hash", DEFAULT_DEEPSEEK_SETTINGS)).rejects.toThrow("browser_execution_busy");

    expect(runBridge).toHaveBeenCalledOnce();
    expect(releaseBridgeOwner).toHaveBeenCalledWith("deepseek", "candidate-crm-ai:digest-focus-race", "deepseek-1");
  });
});

function success(observation: unknown) {
  return { status: "succeeded", frameMetadata: { tabId: 42 }, adapterCommandResult: { kind: "success", observation } };
}

function readyBrowser(runVisibleBridge: ReturnType<typeof vi.fn>, spaceIds: string[]): BrowserHost {
  return {
    operationalRoster: () => ({ hhSpaceIds: [], deepseekSpaceIds: spaceIds }),
    cachedDeepSeekSpaces: () => spaceIds.map((spaceId) => ({ spaceId, label: spaceId, status: "ready" })),
    inspectDeepSeekSpaces: async () => spaceIds.map((spaceId) => ({ spaceId, label: spaceId, status: "ready" })),
    runVisibleBridge,
  } as unknown as BrowserHost;
}

function boundAnswer(command: Record<string, unknown>, text: string) {
  const preSubmitAssistantCount = Number(command.preSubmitAssistantCount ?? 0);
  return {
    aiTaskId: command.aiTaskId,
    operationId: command.operationId,
    stage: command.stage,
    attemptNumber: command.attemptNumber,
    text,
    answerHash: stableHash(text),
    bindingEvidence: {
      promptHash: command.promptHash,
      submittedPromptHash: command.promptHash,
      assistantAnswerIndex: preSubmitAssistantCount + 1,
      preSubmitAssistantCount,
      answerSourceMode: "fixture_bound_answer",
      stable: true,
    },
  };
}
