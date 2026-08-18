import { describe, expect, it } from "vitest";
import type { AdapterCommandResult } from "../contracts/AdapterCommandResult";
import type { AiAttemptRecord } from "../ai-queue";
import type { AiProviderPort } from "../ports/AiProviderPort";
import type { BoundStableAnswer } from "../../adapters/deepseek/contracts/deepseekObservations";
import type { DeepSeekRunStageCommand } from "../../adapters/deepseek/contracts/deepseekCommands";
import type { ResumePolicySnapshot } from "../../domain/resume/ResumePolicySnapshot";
import { stableHash, type PromptRenderResult } from "../../prompts/renderPrompt";
import { createInitialRuntimeState } from "../state/RuntimeState";
import { DEEPSEEK_LOCAL_REFUSAL_PHRASE } from "../hh-ai-stages/deepSeekRefusal";
import { PROVIDER_BUSY_CURRENT_VACANCY_SKIPPED_REASON, runHhAiStageCommand } from "../hh-ai-stages/runHhAiStageCommand";
import { renderHhAiResponsePlanPrompt } from "../hh-ai-stages/renderHhAiStagePrompt";
import { DEEPSEEK_COMMAND_IDS } from "../../adapters/deepseek/contracts/deepseekCommandIds";
import { DEEPSEEK_PROVIDER_INTERRUPTION_REASONS, shouldParkDeepSeekProviderInterruptionImmediately } from "../../adapters/deepseek/contracts/deepSeekProviderInterruptionPolicy";

describe("runHhAiStageCommand", () => {
  it("prepares a fresh verified-settings chat before Stage 1 prompt submission", async () => {
    const calls: DeepSeekRunStageCommand[] = [];
    const setupCalls: string[] = [];
    const ai = sequenceAiPort(calls, (command) => success(command, "ROUTE_GOOD"), setupCalls);

    const result = await runHhAiStageCommand(createInitialRuntimeState("session_fresh_chat_setup"), ai, "stage1_route_fit_capsule", "route", routePrompt());

    expect(result.accepted).toBe(true);
    expect(setupCalls).toEqual(["ai_session_fresh_chat_setup_unknown_vacancy_stage1_route_fit_capsule"]);
    expect(calls).toHaveLength(1);
  });

  it("does not submit a Stage 1 prompt when fresh chat settings are unverified", async () => {
    const calls: DeepSeekRunStageCommand[] = [];
    const ai = sequenceAiPort(calls, (command) => success(command, "ROUTE_GOOD"), [], () => ({
      kind: "local_blocker",
      reason: "provider_settings_unverified",
      retryable: false,
      diagnostics: { operationId: "op_setup", commandId: "deepseek.create_fresh_chat", confidence: "high" as const, evidenceRefs: ["settings_fixture"], notes: ["deepthink_mismatch"] },
    }));

    const result = await runHhAiStageCommand(createInitialRuntimeState("session_unverified_settings"), ai, "stage1_route_fit_capsule", "route", routePrompt());

    expect(result).toMatchObject({ accepted: false, reason: "provider_settings_unverified", retryable: false, providerHealthStatus: "provider_unavailable", evidenceRefs: ["settings_fixture"], diagnosticsNotes: ["deepthink_mismatch"] });
    expect(calls).toHaveLength(0);
  });

  it("uses the remaining ready DeepSeek Space after Resume drops a stale assignment", async () => {
    const calls: DeepSeekRunStageCommand[] = [];
    const ai = sequenceAiPort(calls, (command) => success(command, "Use the fixed resume and write a concise response."));
    const state = {
      ...createInitialRuntimeState("session_resume_space_fallback"),
      deepSeekSpacePool: {
        spaceIds: ["deepseek-a", "deepseek-b"],
        assignments: { unknown_vacancy: "deepseek-a" },
        statuses: {
          "deepseek-a": { state: "login_required" as const },
          "deepseek-b": { state: "ready" as const },
        },
      },
    };

    const result = await runHhAiStageCommand(state, ai, "stage2_response_plan", "resume_choice_and_letter_draft", prompt());

    expect(result.accepted).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.deepSeekSpaceId).toBe("deepseek-b");
    expect(result.aiAttemptRecords?.[0]?.deepSeekSpaceId).toBe("deepseek-b");
  });

  it("does not call DeepSeek when the frozen pool has no ready Space", async () => {
    const calls: DeepSeekRunStageCommand[] = [];
    const setupCalls: string[] = [];
    const ai = sequenceAiPort(calls, (command) => success(command, "ROUTE_GOOD"), setupCalls);
    const state = {
      ...createInitialRuntimeState("session_no_ready_space"),
      deepSeekSpacePool: {
        spaceIds: ["deepseek-a"],
        assignments: { unknown_vacancy: "deepseek-a" },
        statuses: { "deepseek-a": { state: "login_required" as const } },
      },
    };

    const result = await runHhAiStageCommand(state, ai, "stage1_route_fit_capsule", "route", routePrompt());

    expect(result).toMatchObject({ accepted: false, reason: "deepseek_space_pool_exhausted", retryable: false });
    expect(setupCalls).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("blocks exact normalized DeepSeek local refusal without retrying", async () => {
    const calls: DeepSeekRunStageCommand[] = [];
    const ai = sequenceAiPort(calls, (command) => success(command, `\n ${DEEPSEEK_LOCAL_REFUSAL_PHRASE.replace(" ", "\n\t")} \n`));

    const result = await runHhAiStageCommand(createInitialRuntimeState("session_refusal"), ai, "stage2_response_plan", "resume_choice_and_letter_draft", prompt());

    expect(result).toMatchObject({ accepted: false, reason: "provider_refusal_local", retryable: false });
    expect(calls).toHaveLength(1);
  });

  it("does not classify refusal-like surrounding text as the exact DeepSeek refusal", async () => {
    const calls: DeepSeekRunStageCommand[] = [];
    const ai = sequenceAiPort(calls, (command) => success(command, `${DEEPSEEK_LOCAL_REFUSAL_PHRASE}\nUse the fixed resume and write a concise response.`));

    const result = await runHhAiStageCommand(createInitialRuntimeState("session_refusal_substring"), ai, "stage2_response_plan", "resume_choice_and_letter_draft", prompt());

    expect(result.accepted).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("retries retryable adapter failures before accepting a bound answer", async () => {
    const calls: DeepSeekRunStageCommand[] = [];
    const ai = sequenceAiPort(calls, (command) => {
      if (command.attemptNumber === 1) return timeout(command);
      if (command.attemptNumber === 2) return retryable(command);
      return success(command, "Use the fixed resume and write a concise response.");
    });

    const result = await runHhAiStageCommand(createInitialRuntimeState("session_retry"), ai, "stage2_response_plan", "resume_choice_and_letter_draft", prompt());

    expect(result.accepted).toBe(true);
    expect(calls.map((call) => call.attemptNumber)).toEqual([1, 2, 3]);
    expect(result.aiAttemptRecords).toHaveLength(3);
    expect(result.aiAttemptRecords?.map((record) => record.status)).toEqual(["timed_out", "not_accepted_retrying", "accepted"]);
    expect(result.aiAttemptRecords?.at(-1)).toMatchObject({
      aiTaskId: "ai_session_retry_unknown_vacancy_stage2_response_plan",
      stage: "stage2_response_plan",
      attemptNumber: 3,
      promptHash: prompt().promptHash,
      validatorOutcome: { accepted: true },
      bindingEvidence: { promptHash: prompt().promptHash, stable: true },
    });
    expect(JSON.stringify(result.aiAttemptRecords)).not.toContain("Use the fixed resume and write a concise response.");
  });

  it("resets the cashier and resubmits the same vacancy after a full bound-answer timeout", async () => {
    const calls: DeepSeekRunStageCommand[] = [];
    const setupCommandIds: string[] = [];
    const ai = sequenceAiPort(calls, (command) => {
      if (command.attemptNumber === 1) {
        return {
          kind: "timeout",
          operation: DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.waitForBoundAnswer,
          diagnostics: {
            ...diagnostics(command),
            deepSeek: {
              aiTaskId: command.aiTaskId,
              purpose: command.stage,
              stage: command.stage,
              promptHash: command.promptHash,
              submittedPromptHash: command.promptHash,
              promptInsertedExact: true,
              preSubmitAssistantCount: 7,
              preSubmitLatestAssistantHash: "before_hash",
            },
          },
        };
      }
      return success(command, "Use the fixed resume and write a concise response.");
    }, [], (command) => {
      setupCommandIds.push(command.commandId);
      return {
        kind: "success",
        observation: {
          observationName: "fresh_chat_settings_verified",
          aiTaskId: command.aiTaskId,
          operationId: command.operationId,
          requestedSettings: command.settings,
          observedSettings: command.settings,
          composerReady: true,
          submitReady: false,
          evidenceRefs: ["fresh_chat_reset"],
        },
        diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" as const, attemptNumber: 1 },
      };
    });

    const result = await runHhAiStageCommand(createInitialRuntimeState("session_resume_waiting"), ai, "stage2_response_plan", "resume_choice_and_letter_draft", prompt());

    expect(result.accepted).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({
      attemptNumber: 2,
      resumeWaitingOnly: false,
      preSubmitAssistantCount: 0,
    });
    expect(calls[1]?.preSubmitLatestAssistantHash).toBeUndefined();
    expect(setupCommandIds).toEqual([DEEPSEEK_COMMAND_IDS.resetWithFreshChat]);
    expect(result.aiAttemptRecords?.[0]).toMatchObject({
      status: "timed_out",
      promptInsertedExact: true,
      bindingEvidence: {
        preSubmitAssistantCount: 7,
        preSubmitLatestAssistantHash: "before_hash",
        stable: false,
      },
    });
  });

  it("opens a clean chat before retrying any page-agent timeout", async () => {
    const calls: DeepSeekRunStageCommand[] = [];
    const setupCommandIds: string[] = [];
    const ai = sequenceAiPort(calls, (command) => timeout(command), [], (command) => {
      setupCommandIds.push(command.commandId);
      return {
        kind: "success",
        observation: {
          observationName: "fresh_chat_settings_verified",
          aiTaskId: command.aiTaskId,
          operationId: command.operationId,
          requestedSettings: command.settings,
          observedSettings: command.settings,
          settingsApplied: true,
          composerReady: true,
          submitReady: false,
          evidenceRefs: [],
        },
        diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high", evidenceRefs: [] },
      };
    });

    await runHhAiStageCommand(createInitialRuntimeState("session_any_timeout_fresh_chat"), ai, "stage2_response_plan", "resume_choice_and_letter_draft", prompt());

    expect(calls).toHaveLength(3);
    expect(setupCommandIds).toEqual(["deepseek.reset_with_fresh_chat", "deepseek.reset_with_fresh_chat"]);
  });

  it("does not resubmit after a prior full bound-answer wait cycle", async () => {
    const calls: DeepSeekRunStageCommand[] = [];
    const setupCalls: string[] = [];
    const promptResult = routePrompt();
    const state = {
      ...createInitialRuntimeState("session_stale_bound_wait"),
      aiAttemptRecords: [1, 2, 3].map((attemptNumber) => boundAnswerWaitRecord({
        aiTaskId: "ai_session_stale_bound_wait_unknown_vacancy_stage1_route_fit_capsule",
        promptHash: promptResult.promptHash,
        attemptNumber,
      })),
    };
    const ai = sequenceAiPort(calls, (command) => success(command, "ROUTE_GOOD"), setupCalls);

    const result = await runHhAiStageCommand(state, ai, "stage1_route_fit_capsule", "route", promptResult);

    expect(result).toMatchObject({
      accepted: false,
      reason: "ai_stage_attempt_budget_exhausted",
      retryable: false,
      answerHash: undefined,
    });
    expect(setupCalls).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it("does not spend all AI attempts on a dead DeepSeek content bridge", async () => {
    const calls: DeepSeekRunStageCommand[] = [];
    const ai = sequenceAiPort(calls, (command) => ({
      kind: "retryable_infrastructure_error",
      reason: "deepseek_content_bridge_timeout",
      diagnostics: { ...diagnostics(command), evidenceRefs: ["deepseek_tab_reset_after_bridge_timeout"] },
    }));

    const result = await runHhAiStageCommand(createInitialRuntimeState("session_dead_bridge"), ai, "stage2_response_plan", "resume_choice_and_letter_draft", prompt());

    expect(result).toMatchObject({
      accepted: false,
      reason: "deepseek_content_bridge_timeout",
      retryable: false,
      evidenceRefs: ["deepseek_tab_reset_after_bridge_timeout"],
    });
    expect(calls).toHaveLength(1);
    expect(result.aiAttemptRecords).toHaveLength(1);
    expect(result.aiAttemptRecords?.[0]).toMatchObject({ attemptNumber: 1, retryScheduled: false });
  });

  it("uses a scoped Instant Mode fallback for Stage 1 when DeepSeek reports busy expert capacity", async () => {
    const calls: DeepSeekRunStageCommand[] = [];
    const setupSettings: string[] = [];
    const ai: AiProviderPort = {
      async prepareFreshChat(command) {
        setupSettings.push(`${command.commandId}:${command.settings.responseMode}:${command.settings.deepThinkEnabled}`);
        return {
          kind: "success",
          observation: {
            observationName: "fresh_chat_settings_verified",
            aiTaskId: command.aiTaskId,
            operationId: command.operationId,
            requestedSettings: command.settings,
            observedSettings: command.settings,
            composerReady: true,
            submitReady: false,
            evidenceRefs: ["fresh_chat_setup"],
          },
          diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high", attemptNumber: 1 },
        };
      },
      async runStage(command) {
        calls.push(command);
        return command.attemptNumber === 1
          ? { kind: "retryable_infrastructure_error", reason: "provider_busy_instant_available", diagnostics: diagnostics(command) }
          : success(command, "ROUTE_GOOD\nFIT_CAPSULE_START\nROLE: Automation role.\nMATCH: Candidate matches automation work.\nMISMATCH: No major mismatch is visible.\nFIT_CAPSULE_END");
      },
    };

    const result = await runHhAiStageCommand(createInitialRuntimeState("session_busy_fallback"), ai, "stage1_route_fit_capsule", "route", routePrompt());

    expect(result).toMatchObject({ accepted: true, providerFallbackUsed: "instant_after_provider_busy" });
    expect(setupSettings).toEqual([
      `${DEEPSEEK_COMMAND_IDS.createFreshChat}:expert:true`,
      `${DEEPSEEK_COMMAND_IDS.resetWithFreshChat}:instant:false`,
    ]);
    expect(calls.map((call) => call.attemptNumber)).toEqual([1, 2]);
  });

  it("uses a scoped Instant Mode fallback for Stage 3 provider busy without losing command binding", async () => {
    const calls: DeepSeekRunStageCommand[] = [];
    const setupSettings: string[] = [];
    const ai: AiProviderPort = {
      async prepareFreshChat(command) {
        setupSettings.push(`${command.commandId}:${command.settings.responseMode}:${command.settings.deepThinkEnabled}`);
        return {
          kind: "success",
          observation: {
            observationName: "fresh_chat_settings_verified",
            aiTaskId: command.aiTaskId,
            operationId: command.operationId,
            requestedSettings: command.settings,
            observedSettings: command.settings,
            composerReady: true,
            submitReady: false,
            evidenceRefs: ["fresh_chat_setup"],
          },
          diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high", attemptNumber: 1 },
        };
      },
      async runStage(command) {
        calls.push(command);
        return command.attemptNumber === 1
          ? { kind: "retryable_infrastructure_error", reason: "provider_busy_instant_available", diagnostics: diagnostics(command) }
          : success(command, "COVER_LETTER_START\nЗдравствуйте, готов обсудить роль.\nCOVER_LETTER_FINISH");
      },
    };

    const result = await runHhAiStageCommand(createInitialRuntimeState("session_busy_stage3_fallback"), ai, "stage3_cover_letter", "final_letter_validation", prompt());

    expect(result).toMatchObject({ accepted: true, providerFallbackUsed: "instant_after_provider_busy" });
    expect(setupSettings).toEqual([`${DEEPSEEK_COMMAND_IDS.resetWithFreshChat}:instant:false`]);
    expect(calls.map((call) => call.attemptNumber)).toEqual([1, 2]);
  });

  it("skips only the current vacancy when provider busy remains after Instant fallback", async () => {
    const calls: DeepSeekRunStageCommand[] = [];
    const ai: AiProviderPort = {
      async prepareFreshChat(command) {
        return {
          kind: "success",
          observation: {
            observationName: "fresh_chat_settings_verified",
            aiTaskId: command.aiTaskId,
            operationId: command.operationId,
            requestedSettings: command.settings,
            observedSettings: command.settings,
            composerReady: true,
            submitReady: false,
            evidenceRefs: ["fresh_chat_setup"],
          },
          diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high", attemptNumber: 1 },
        };
      },
      async runStage(command) {
        calls.push(command);
        return { kind: "retryable_infrastructure_error", reason: "provider_busy_instant_available", diagnostics: diagnostics(command) };
      },
    };

    const result = await runHhAiStageCommand(createInitialRuntimeState("session_busy_stage3_skip"), ai, "stage3_cover_letter", "final_letter_validation", prompt());

    expect(result).toMatchObject({
      accepted: false,
      reason: PROVIDER_BUSY_CURRENT_VACANCY_SKIPPED_REASON,
      retryable: false,
    });
    expect("providerHealthStatus" in result ? result.providerHealthStatus : undefined).toBeUndefined();
    expect(calls.map((call) => call.attemptNumber)).toEqual([1, 2]);
  });

  it("parks provider rate-limit without Instant fallback or repeat prompt submits", async () => {
    const calls: DeepSeekRunStageCommand[] = [];
    const setupSettings: string[] = [];
    const ai: AiProviderPort = {
      async prepareFreshChat(command) {
        setupSettings.push(`${command.settings.responseMode}:${command.settings.deepThinkEnabled}`);
        return {
          kind: "success",
          observation: {
            observationName: "fresh_chat_settings_verified",
            aiTaskId: command.aiTaskId,
            operationId: command.operationId,
            requestedSettings: command.settings,
            observedSettings: command.settings,
            composerReady: true,
            submitReady: false,
            evidenceRefs: ["fresh_chat_setup"],
          },
          diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high", attemptNumber: 1 },
        };
      },
      async runStage(command) {
        calls.push(command);
        return { kind: "retryable_infrastructure_error", reason: "provider_rate_limited_too_frequent", diagnostics: { ...diagnostics(command), evidenceRefs: ["provider_rate_limited_too_frequent"] } };
      },
    };

    const result = await runHhAiStageCommand(createInitialRuntimeState("session_rate_limited"), ai, "stage1_route_fit_capsule", "route", routePrompt());

    expect(result).toMatchObject({
      accepted: false,
      reason: "provider_rate_limited_too_frequent",
      retryable: false,
      providerHealthStatus: "degraded",
      evidenceRefs: ["provider_rate_limited_too_frequent"],
    });
    expect(setupSettings).toEqual(["expert:true"]);
    expect(calls.map((call) => call.attemptNumber)).toEqual([1]);
  });

  it("opens a fresh chat before retrying Stage 2 after a parked rate-limit", async () => {
    const state = createInitialRuntimeState("session_rate_limit_stage2_recovery");
    const calls: DeepSeekRunStageCommand[] = [];
    const setupCalls: string[] = [];
    const aiTaskId = "ai_session_rate_limit_stage2_recovery_unknown_vacancy_stage2_response_plan";
    const ai = sequenceAiPort(calls, (command) => success(command, "Use the fixed resume and write a concise response."), setupCalls);

    const result = await runHhAiStageCommand({
      ...state,
      aiAttemptRecords: [rateLimitAttemptRecord(state.sessionId, aiTaskId, prompt().promptHash, "stage2_response_plan")],
    }, ai, "stage2_response_plan", "resume_choice_and_letter_draft", prompt());

    expect(result.accepted).toBe(true);
    expect(setupCalls).toEqual([aiTaskId]);
    expect(calls).toHaveLength(1);
  });

  it("does not immediate-park alive-chat timeouts or recoverable DeepSeek adapter interruptions", () => {
    expect(shouldParkDeepSeekProviderInterruptionImmediately(DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.providerRateLimitedTooFrequent)).toBe(true);
    expect(shouldParkDeepSeekProviderInterruptionImmediately(DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.waitForBoundAnswer)).toBe(false);
    expect(shouldParkDeepSeekProviderInterruptionImmediately(DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.composerMissing)).toBe(false);
    expect(shouldParkDeepSeekProviderInterruptionImmediately(DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.providerBusyInstantAvailable)).toBe(false);
  });

  it("carries assistant answer count into same-chat retries after malformed bound answers", async () => {
    const calls: DeepSeekRunStageCommand[] = [];
    const ai = sequenceAiPort(calls, (command) => command.attemptNumber === 1
      ? success(command, "RESUME_CHOICE_START\nKEY: R1\nTITLE: Wrong for fixed mode\nRESUME_CHOICE_END")
      : success(command, "Use the fixed resume and write a concise response."));

    const result = await runHhAiStageCommand(createInitialRuntimeState("session_same_chat_retry"), ai, "stage2_response_plan", "resume_choice_and_letter_draft", prompt());

    expect(result.accepted).toBe(true);
    expect(calls.map((call) => call.preSubmitAssistantCount)).toEqual([0, 1]);
  });

  it("does not retry non-retryable adapter blockers", async () => {
    const calls: DeepSeekRunStageCommand[] = [];
    const ai = sequenceAiPort(calls, (command) => ({ kind: "local_blocker", reason: "login_gate", retryable: false, diagnostics: diagnostics(command) }));

    const result = await runHhAiStageCommand(createInitialRuntimeState("session_blocker"), ai, "stage2_response_plan", "resume_choice_and_letter_draft", prompt());

    expect(result).toMatchObject({ accepted: false, reason: "login_gate", retryable: false, providerHealthStatus: "provider_blocked" });
    expect(calls).toHaveLength(1);
  });

  it("classifies lost DeepSeek composer as provider unavailable after retries", async () => {
    const calls: DeepSeekRunStageCommand[] = [];
    const ai = sequenceAiPort(calls, (command) => ({ kind: "retryable_infrastructure_error", reason: "composer_missing", diagnostics: diagnostics(command) }));

    const result = await runHhAiStageCommand(createInitialRuntimeState("session_composer_missing"), ai, "stage2_response_plan", "resume_choice_and_letter_draft", prompt());

    expect(result).toMatchObject({ accepted: false, reason: "composer_missing", retryable: false, providerHealthStatus: "provider_unavailable" });
    expect(calls.map((call) => call.attemptNumber)).toEqual([1, 2, 3]);
  });

  it("validates semantic resume choice against current runtime-generated key and title options", async () => {
    const calls: DeepSeekRunStageCommand[] = [];
    const state = semanticResumeState();
    const ai = sequenceAiPort(calls, (command) => success(command, "Plan\nRESUME_CHOICE_START\nKEY: R2\nTITLE: Backend Automation\nRESUME_CHOICE_END"));

    const result = await runHhAiStageCommand(state, ai, "stage2_response_plan", "resume_choice_and_letter_draft", prompt());

    expect(result.accepted).toBe(true);
    expect(result.accepted && (result.value as { selectedResumeId?: string }).selectedResumeId).toBe("resume-backend");
  });

  it("does not render semantic Stage 2 when selected resume titles were not captured into the session snapshot", async () => {
    const state = semanticResumeState({ selectedResumes: [] });

    const promptResult = await renderHhAiResponsePlanPrompt(state);

    expect(promptResult).toMatchObject({ disabledReason: "semantic_resume_options_missing" });
  });
});

function sequenceAiPort(
  calls: DeepSeekRunStageCommand[],
  next: (command: DeepSeekRunStageCommand) => AdapterCommandResult<BoundStableAnswer>,
  setupCalls: string[] = [],
  setupResult?: (command: Parameters<AiProviderPort["prepareFreshChat"]>[0]) => Awaited<ReturnType<AiProviderPort["prepareFreshChat"]>>,
): AiProviderPort {
  return {
    async prepareFreshChat(command) {
      setupCalls.push(command.aiTaskId);
      return setupResult?.(command) ?? {
        kind: "success",
        observation: {
          observationName: "fresh_chat_settings_verified",
          aiTaskId: command.aiTaskId,
          operationId: command.operationId,
          requestedSettings: command.settings,
          observedSettings: command.settings,
          composerReady: true,
          submitReady: false,
          evidenceRefs: ["fresh_chat_setup"],
        },
        diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high", attemptNumber: 1 },
      };
    },
    async runStage(command) {
      calls.push(command);
      return next(command);
    },
  };
}

function prompt(): PromptRenderResult {
  const text = "Prompt approved by author";
  return { templateId: "deepseek.stage2.response_plan_fixed_resume", text, promptHash: stableHash(text) };
}

function routePrompt(): PromptRenderResult {
  const text = "Route prompt approved by author";
  return { templateId: "deepseek.stage1.route_fit_capsule", text, promptHash: stableHash(text) };
}

function boundAnswerWaitRecord(input: { aiTaskId: string; promptHash: string; attemptNumber: number }): AiAttemptRecord {
  return {
    aiAttemptId: `ai_attempt_${input.aiTaskId}_${input.attemptNumber}`,
    aiTaskId: input.aiTaskId,
    sessionId: "session_stale_bound_wait",
    vacancyId: "unknown_vacancy",
    stage: "stage1_route_fit_capsule",
    operationId: `op_stage1_route_fit_capsule_unknown_vacancy_${input.attemptNumber}`,
    attemptNumber: input.attemptNumber,
    status: "timed_out",
    promptHash: input.promptHash,
    promptInputSnapshotId: `${input.aiTaskId}:${input.promptHash}`,
    timeoutMs: 300000,
    attemptDeadlineAt: "2026-01-01T00:05:00.000Z",
    promptInsertedExact: true,
    bindingEvidence: {
      promptHash: input.promptHash,
      submittedPromptHash: input.promptHash,
      preSubmitAssistantCount: 7,
      preSubmitLatestAssistantHash: "before_hash",
      stable: false,
    },
    validatorOutcome: { accepted: false, reason: DEEPSEEK_PROVIDER_INTERRUPTION_REASONS.waitForBoundAnswer },
    retryScheduled: input.attemptNumber < 3,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:05:00.000Z",
    evidenceRefs: [`prompt_hash:${input.promptHash}`],
  };
}

function rateLimitAttemptRecord(sessionId: string, aiTaskId: string, promptHash: string, stage: AiAttemptRecord["stage"]): AiAttemptRecord {
  return {
    aiAttemptId: `ai_attempt_${aiTaskId}_1`,
    aiTaskId,
    sessionId,
    vacancyId: "unknown_vacancy",
    stage,
    operationId: `op_${stage}_unknown_vacancy_1`,
    attemptNumber: 1,
    status: "provider_health_observed",
    promptHash,
    promptInputSnapshotId: `${aiTaskId}:${promptHash}`,
    providerHealthStatus: "degraded",
    retryScheduled: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:01.000Z",
    validatorOutcome: { accepted: false, reason: "provider_rate_limited_too_frequent" },
    evidenceRefs: ["provider_rate_limited_too_frequent"],
  };
}

function semanticResumeState(patch: Partial<ResumePolicySnapshot> = {}) {
  const state = createInitialRuntimeState("session_semantic_resume");
  return {
    ...state,
    sessionSnapshot: {
      sessionSnapshotId: "snapshot_semantic",
      sessionId: state.sessionId,
      mode: "collect_plus_process" as const,
      sessionPlan: {
        planId: "plan",
        name: "Semantic resume test",
        launchKind: "current_context" as const,
        sources: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        validationSummary: {},
        sourceStats: {},
      },
      resumePolicySnapshot: {
        resumePolicySnapshotId: "resume_policy",
        resumeUsageMode: "semantic_best_fit" as const,
        selectedResumeIds: ["resume-frontend", "resume-backend"],
        selectedResumes: [
          { id: "resume-frontend", title: "Frontend Product Automation" },
          { id: "resume-backend", title: "Backend Automation" },
        ],
        ignoredResumeIds: [],
        semanticDefaultResumeId: "resume-frontend",
        semanticFallbackPolicy: "allow_semantic_substitution" as const,
        instructionForSemanticResumeChoice: "Choose the resume that best matches the vacancy responsibilities.",
        capturedAt: "2026-01-01T00:00:00.000Z",
        ...patch,
      },
      createdAt: "2026-01-01T00:00:00.000Z",
      sourceOfTruthEventSeq: 0,
      aiDataTransferConsentAccepted: true,
      finalSelectedSettingsPreviewAccepted: true,
    },
  };
}

function success(command: DeepSeekRunStageCommand, text: string): AdapterCommandResult<BoundStableAnswer> {
  return {
    kind: "success",
    observation: {
      aiTaskId: command.aiTaskId,
      operationId: command.operationId,
      stage: command.stage,
      attemptNumber: command.attemptNumber,
      text,
      answerHash: stableHash(text),
      bindingEvidence: { promptHash: command.promptHash, submittedPromptHash: command.promptHash, assistantAnswerIndex: command.attemptNumber, stable: true },
    },
    diagnostics: diagnostics(command),
  };
}

function timeout(command: DeepSeekRunStageCommand): AdapterCommandResult<BoundStableAnswer> {
  return { kind: "timeout", operation: "deepseek.run_stage", diagnostics: diagnostics(command) };
}

function retryable(command: DeepSeekRunStageCommand): AdapterCommandResult<BoundStableAnswer> {
  return { kind: "retryable_infrastructure_error", reason: "deepseek_generation_not_stable", diagnostics: diagnostics(command) };
}

function diagnostics(command: DeepSeekRunStageCommand) {
  return { operationId: command.operationId, commandId: command.commandId, confidence: "high" as const, attemptNumber: command.attemptNumber };
}
