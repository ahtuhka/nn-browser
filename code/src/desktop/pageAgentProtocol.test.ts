import { describe, expect, it } from "vitest";
import { DEEPSEEK_COMMAND_IDS } from "../adapters/deepseek/contracts/deepseekCommandIds";
import { HH_COMMAND_IDS } from "../adapters/hh/contracts/hhCommandIds";
import type { HhCollectCandidateCrmCommand, HhCollectSearchPageCommand, HhConfirmPostClickEvidenceCommand, HhExecuteResponseFlowCommand } from "../adapters/hh/contracts/hhCommands";
import type { DeepSeekRunStageCommand } from "../adapters/deepseek/contracts/deepseekCommands";
import { GOOGLE_FORMS_COMMAND_IDS, type GoogleFormsAdvanceCommand, type GoogleFormsInspectCommand } from "../adapters/google-forms/googleFormsPage";
import type { BridgeJobEnvelope } from "../runtime/contracts/BridgeJobEnvelope";
import type { BridgeJobResultRecord } from "../runtime/contracts/BridgeJobResultRecord";
import {
  createPageAgentCancellationRequest,
  createPageAgentSuccessResponse,
  pageAgentResponseMatchesRequest,
  parsePageAgentCancellationRequest,
  parsePageAgentRequest,
  parsePageAgentResponse,
} from "./pageAgentProtocol";

const NOW = "2026-07-11T12:00:00.000Z";

describe("page-agent protocol", () => {
  it("accepts a bounded isolated HH bridge envelope", () => {
    const envelope = hhEnvelope();
    const request = parsePageAgentRequest({ version: 1, target: "hh", envelope });

    expect(request.target).toBe("hh");
    expect(request.envelope.payload.commandId).toBe(HH_COMMAND_IDS.collectSearchPage);
    expect(request.envelope.executionWorld).toBe("isolated");
  });

  it("accepts the employer-vacancies surface used by Candidate CRM", () => {
    const envelope = hhCandidateCrmEnvelope();
    const request = parsePageAgentRequest({ version: 1, target: "hh", envelope });

    expect(request.envelope.payload).toMatchObject({
      commandId: HH_COMMAND_IDS.collectCandidateCrm,
      surface: "employer_vacancies",
      employerId: "99",
    });
  });

  it("accepts only boolean history and read-state controls for Candidate CRM chat reads", () => {
    const envelope = hhCandidateCrmEnvelope();
    const payload = { ...envelope.payload, surface: "chat", chatId: "42", applicantId: "7", includeAllHistory: true, historyBeforeMessageId: "10", markAsRead: true };

    expect(parsePageAgentRequest({ version: 1, target: "hh", envelope: { ...envelope, payload } })).toMatchObject({
      envelope: { payload: { surface: "chat", includeAllHistory: true, historyBeforeMessageId: "10", markAsRead: true } },
    });
    expect(() => parsePageAgentRequest({
      version: 1,
      target: "hh",
      envelope: { ...envelope, payload: { ...payload, includeAllHistory: "yes" } },
    })).toThrow("page_agent_invalid_candidate_crm_history_scope");
    expect(() => parsePageAgentRequest({
      version: 1,
      target: "hh",
      envelope: { ...envelope, payload: { ...payload, includeAllHistory: false } },
    })).toThrow("page_agent_invalid_candidate_crm_history_cursor");
    expect(() => parsePageAgentRequest({
      version: 1,
      target: "hh",
      envelope: { ...envelope, payload: { ...payload, markAsRead: "yes" } },
    })).toThrow("page_agent_invalid_candidate_crm_read_state");
  });

  it("accepts only a post-click HH recheck bound to the exact submit attempt", () => {
    const envelope = hhConfirmEnvelope();
    const request = parsePageAgentRequest({ version: 1, target: "hh", envelope });

    expect(request.envelope.payload).toMatchObject({
      commandId: HH_COMMAND_IDS.confirmPostClickEvidence,
      vacancyId: "123",
      submitAttemptId: "attempt_submit_123",
      submitAttempt: { attemptId: "attempt_submit_123", vacancyId: "123" },
    });
    expect(() => parsePageAgentRequest({
      version: 1,
      target: "hh",
      envelope: {
        ...envelope,
        payload: {
          ...envelope.payload,
          submitAttempt: { ...envelope.payload.submitAttempt, attemptId: "attempt_other" },
        },
      },
    })).toThrow("page_agent_submit_attempt_mismatch");
  });

  it("rejects malformed or unbound execute-response commands before renderer execution", () => {
    const envelope = hhExecuteResponseEnvelope();
    expect(parsePageAgentRequest({ version: 1, target: "hh", envelope })).toMatchObject({
      envelope: { payload: { commandId: HH_COMMAND_IDS.executeResponseFlow, vacancyId: "123", attemptNumber: 1 } },
    });

    const payload = envelope.payload;
    const without = (key: keyof typeof payload) => Object.fromEntries(
      Object.entries(payload).filter(([name]) => name !== key),
    );
    const invalidPayloads: unknown[] = [
      without("responseUrl"),
      without("finalCoverLetterText"),
      without("authorization"),
      { ...payload, finalCoverLetterText: "" },
      { ...payload, attemptNumber: 0 },
      { ...payload, selectedResumeId: 42 },
      { ...payload, unexpectedMutationFlag: true },
      { ...payload, authorization: { ...payload.authorization, vacancyId: "999" } },
      { ...payload, authorization: { ...payload.authorization, responseUrl: "https://hh.ru/applicant/vacancy_response?vacancyId=999" } },
      { ...payload, authorization: { ...payload.authorization, decision: "deny" } },
      { ...payload, authorization: { ...payload.authorization, reasonCodes: ["gate_failed"] } },
    ];

    for (const invalidPayload of invalidPayloads) {
      expect(() => parsePageAgentRequest({
        version: 1,
        target: "hh",
        envelope: { ...envelope, payload: invalidPayload },
      })).toThrow();
    }
  });

  it("accepts the DeepSeek command used by the durable runtime", () => {
    const envelope = deepSeekEnvelope();
    const request = parsePageAgentRequest({ version: 1, target: "deepseek", envelope });

    expect(request.target).toBe("deepseek");
    expect(request.envelope.payload.commandId).toBe(DEEPSEEK_COMMAND_IDS.submitPrompt);
  });

  it("accepts a Google Forms command only on the Google Forms target", () => {
    const envelope = googleFormsEnvelope();
    expect(parsePageAgentRequest({ version: 1, target: "google_forms", envelope })).toMatchObject({ target: "google_forms", envelope: { commandId: GOOGLE_FORMS_COMMAND_IDS.inspect } });
    expect(() => parsePageAgentRequest({ version: 1, target: "hh", envelope })).toThrow("page_agent_target_url_mismatch");
  });

  it("accepts and validates the expected answers bound to a Google Forms advance", () => {
    const envelope = googleFormsAdvanceEnvelope();

    expect(parsePageAgentRequest({ version: 1, target: "google_forms", envelope })).toMatchObject({
      envelope: { payload: { commandId: GOOGLE_FORMS_COMMAND_IDS.advance, expectedAnswers: [{ questionId: "101", answerType: "text", text: "Ответ NN" }] } },
    });
    expect(() => parsePageAgentRequest({
      version: 1,
      target: "google_forms",
      envelope: { ...envelope, payload: { ...envelope.payload, expectedAnswers: [{ questionId: "101", answerType: "text", text: 42 }] } },
    })).toThrow("page_agent_invalid_google_form_answer");
  });

  it("accepts both safe Google Forms advance blockers and rejects unknown reasons", () => {
    const envelope = googleFormsAdvanceEnvelope();
    const result = (reason?: string): BridgeJobResultRecord => ({
      bridgeJobId: envelope.bridgeJobId,
      sessionId: envelope.sessionId,
      correlationId: envelope.correlationId,
      commandId: envelope.commandId,
      target: "google_forms",
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: envelope.timeoutMs,
      attempt: envelope.attempt,
      frameMetadata: envelope.frameMetadata,
      evidenceRefs: [],
      adapterCommandResult: {
        kind: "success",
        observation: { observationName: "google_form_advance_scheduled", formId: envelope.payload.formId, schemaHash: envelope.payload.expectedSchemaHash, action: envelope.payload.action, scheduled: false, reason, evidenceRefs: [] },
        diagnostics: { operationId: envelope.payload.operationId, commandId: envelope.payload.commandId, confidence: "high" },
      },
      diagnostics: {},
    });

    expect(parsePageAgentResponse(createPageAgentSuccessResponse("google_forms", result("manual_input_changed")))).toMatchObject({ ok: true });
    expect(parsePageAgentResponse(createPageAgentSuccessResponse("google_forms", result("identity_changed")))).toMatchObject({ ok: true });
    expect(() => parsePageAgentResponse(createPageAgentSuccessResponse("google_forms", result("unknown_reason")))).toThrow("page_agent_invalid_google_form_result");
  });

  it("rejects main-world, unsupported, cross-target, and extended requests", () => {
    expect(() => parsePageAgentRequest({ version: 1, target: "hh", envelope: { ...hhEnvelope(), executionWorld: "main" } })).toThrow("page_agent_main_world_forbidden");

    const unsupported = hhEnvelope() as unknown as Record<string, unknown>;
    unsupported.commandId = HH_COMMAND_IDS.inspectResponsePath;
    unsupported.payload = { ...(unsupported.payload as Record<string, unknown>), commandId: HH_COMMAND_IDS.inspectResponsePath };
    expect(() => parsePageAgentRequest({ version: 1, target: "hh", envelope: unsupported })).toThrow("page_agent_hh_command_forbidden");

    expect(() => parsePageAgentRequest({ version: 1, target: "deepseek", envelope: hhEnvelope() })).toThrow("page_agent_target_url_mismatch");
    expect(() => parsePageAgentRequest({ version: 1, target: "hh", envelope: hhEnvelope(), executableSource: "alert(1)" })).toThrow("page_agent_invalid_request");

    const insecure = hhEnvelope();
    insecure.frameMetadata.url = "http://hh.ru/search/vacancy";
    expect(() => parsePageAgentRequest({ version: 1, target: "hh", envelope: insecure })).toThrow("page_agent_target_url_mismatch");
  });

  it("validates page-agent results before main trusts them", () => {
    const result: BridgeJobResultRecord = {
      bridgeJobId: "bridge_hh_collect_1",
      sessionId: "session_1",
      correlationId: "correlation_1",
      commandId: HH_COMMAND_IDS.collectSearchPage,
      target: "hh",
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: 90_000,
      attempt: 1,
      frameMetadata: { tabId: 7, executionWorld: "isolated", url: "https://hh.ru/search/vacancy" },
      evidenceRefs: ["hh_content_dom:bridge_hh_collect_1"],
      adapterCommandResult: { kind: "success", observation: {}, diagnostics: { operationId: "op_1", commandId: HH_COMMAND_IDS.collectSearchPage, confidence: "high" } },
      diagnostics: { contentScript: "hhContentScript" },
    };

    expect(parsePageAgentResponse(createPageAgentSuccessResponse("hh", result))).toMatchObject({ ok: true, bridgeJobId: result.bridgeJobId, target: "hh" });
    expect(() => parsePageAgentResponse({ ...createPageAgentSuccessResponse("hh", result), bridgeJobId: "different_job" })).toThrow("page_agent_response_job_mismatch");
    expect(() => parsePageAgentResponse(createPageAgentSuccessResponse("deepseek", result))).toThrow("page_agent_result_command_mismatch");
  });

  it("correlates every security-relevant result field with its request", () => {
    const request = parsePageAgentRequest({ version: 1, target: "hh", envelope: hhEnvelope() });
    const result: BridgeJobResultRecord = {
      bridgeJobId: request.envelope.bridgeJobId,
      sessionId: request.envelope.sessionId,
      correlationId: request.envelope.correlationId,
      commandId: request.envelope.commandId,
      target: request.target,
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: request.envelope.timeoutMs,
      attempt: request.envelope.attempt,
      frameMetadata: request.envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {},
    };
    const response = parsePageAgentResponse(createPageAgentSuccessResponse("hh", result));

    expect(pageAgentResponseMatchesRequest(response, request)).toBe(true);
    for (const mismatch of [
      { ...result, sessionId: "other_session" },
      { ...result, correlationId: "other_correlation" },
      { ...result, commandId: HH_COMMAND_IDS.scanResumes },
      { ...result, timeoutMs: result.timeoutMs + 1 },
      { ...result, attempt: result.attempt + 1 },
      { ...result, frameMetadata: { ...result.frameMetadata!, tabId: 99 } },
    ]) {
      expect(pageAgentResponseMatchesRequest(parsePageAgentResponse(createPageAgentSuccessResponse("hh", mismatch)), request)).toBe(false);
    }
  });

  it("accepts only exact, correlated cancellation messages", () => {
    const request = parsePageAgentRequest({ version: 1, target: "hh", envelope: hhEnvelope() });
    const cancellation = createPageAgentCancellationRequest(request, "page_agent_timeout", NOW);

    expect(parsePageAgentCancellationRequest(cancellation)).toEqual(cancellation);
    expect(createPageAgentCancellationRequest(request, "pause_session", NOW).cancellationReason).toBe("pause_session");
    expect(createPageAgentCancellationRequest(request, "restart_session", NOW).cancellationReason).toBe("restart_session");
    expect(() => parsePageAgentCancellationRequest({ ...cancellation, bridgeJobId: "" })).toThrow("page_agent_invalid_bridge_job_id");
    expect(() => parsePageAgentCancellationRequest({ ...cancellation, cancellationReason: "arbitrary" })).toThrow("page_agent_invalid_cancellation_reason");
    expect(() => parsePageAgentCancellationRequest({ ...cancellation, extra: true })).toThrow("page_agent_invalid_cancellation_request");
  });
});

function hhEnvelope(): BridgeJobEnvelope<HhCollectSearchPageCommand> {
  const payload: HhCollectSearchPageCommand = {
    commandId: HH_COMMAND_IDS.collectSearchPage,
    operationId: "op_1",
    sessionId: "session_1",
    correlationId: "correlation_1",
    controlEpoch: 2,
    sourceId: "source_1",
    sourceAttributionKey: "current_hh_search:source_1",
    url: "https://hh.ru/search/vacancy?text=typescript",
  };
  return {
    bridgeJobId: "bridge_hh_collect_1",
    sessionId: payload.sessionId,
    correlationId: payload.correlationId,
    controlEpoch: payload.controlEpoch,
    commandId: payload.commandId,
    tabId: 7,
    executionWorld: "isolated",
    frameMetadata: { tabId: 7, executionWorld: "isolated", url: payload.url },
    timeoutMs: 90_000,
    cancellation: { cancellationKey: payload.operationId },
    attempt: 1,
    diagnostics: { target: "hh" },
    payload,
    createdAt: NOW,
  };
}

function hhCandidateCrmEnvelope(): BridgeJobEnvelope<HhCollectCandidateCrmCommand> {
  const payload: HhCollectCandidateCrmCommand = {
    commandId: HH_COMMAND_IDS.collectCandidateCrm,
    operationId: "crm_employer_vacancies_1",
    sessionId: "candidate_crm_collection",
    correlationId: "crm_employer_vacancies_1",
    controlEpoch: 2,
    surface: "employer_vacancies",
    cutoffAt: NOW,
    page: 0,
    employerId: "99",
  };
  return {
    bridgeJobId: "bridge_hh_crm_employer_vacancies_1",
    sessionId: payload.sessionId,
    correlationId: payload.correlationId,
    controlEpoch: payload.controlEpoch,
    commandId: payload.commandId,
    tabId: 7,
    executionWorld: "isolated",
    frameMetadata: { tabId: 7, executionWorld: "isolated", url: "https://hh.ru/employer/99?tab=VACANCIES" },
    timeoutMs: 60_000,
    cancellation: { cancellationKey: payload.operationId },
    attempt: 1,
    diagnostics: { target: "hh" },
    payload,
    createdAt: NOW,
  };
}

function hhConfirmEnvelope(): BridgeJobEnvelope<HhConfirmPostClickEvidenceCommand> {
  const submitAttempt = {
    attemptId: "attempt_submit_123",
    vacancyId: "123",
    canonicalUrl: "https://hh.ru/vacancy/123",
    attemptNumber: 1,
    responseGateRecordId: "response_gate_123",
    responseSafetyAllowed: true as const,
    clickStatus: "acknowledged" as const,
    clickConfidence: "known" as const,
    beforeSubmitSnapshotRef: "snapshot_123",
    clickTimestamp: NOW,
    diagnostics: [],
    evidenceRefs: ["response_gate:allowed", "hh_submit:clicked"],
  };
  const payload: HhConfirmPostClickEvidenceCommand = {
    commandId: HH_COMMAND_IDS.confirmPostClickEvidence,
    operationId: "op_confirm_123",
    sessionId: "session_1",
    correlationId: "correlation_1",
    controlEpoch: 2,
    vacancyId: "123",
    canonicalUrl: "https://hh.ru/vacancy/123",
    responseUrl: "https://hh.ru/applicant/vacancy_response?vacancyId=123",
    responseAttemptId: submitAttempt.attemptId,
    submitAttemptId: submitAttempt.attemptId,
    submitAttempt,
  };
  return {
    bridgeJobId: "bridge_hh_confirm_123",
    sessionId: payload.sessionId,
    correlationId: payload.correlationId,
    controlEpoch: payload.controlEpoch,
    commandId: payload.commandId,
    tabId: 7,
    executionWorld: "isolated",
    frameMetadata: { tabId: 7, executionWorld: "isolated", url: payload.canonicalUrl },
    timeoutMs: 30_000,
    cancellation: { cancellationKey: payload.operationId },
    attempt: 1,
    diagnostics: { target: "hh" },
    payload,
    createdAt: NOW,
  };
}

function hhExecuteResponseEnvelope(): BridgeJobEnvelope<HhExecuteResponseFlowCommand> {
  const responseUrl = "https://hh.ru/applicant/vacancy_response?vacancyId=123";
  const payload: HhExecuteResponseFlowCommand = {
    commandId: HH_COMMAND_IDS.executeResponseFlow,
    operationId: "op_execute_123",
    sessionId: "session_1",
    correlationId: "correlation_1",
    controlEpoch: 2,
    vacancyId: "123",
    canonicalUrl: "https://hh.ru/vacancy/123",
    responseUrl,
    responseAttemptId: "response_attempt_123",
    finalCoverLetterText: "Здравствуйте!",
    attemptNumber: 1,
    selectedResumeId: "resume_1",
    confirmRelocationWarning: true,
    nativeTestGatePassed: false,
    nativeTestResponseFormSnapshotId: null,
    authorization: {
      authority: "capital_runtime",
      decision: "allow",
      authorizationId: "authorization_123",
      sessionId: "session_1",
      vacancyId: "123",
      canonicalUrl: "https://hh.ru/vacancy/123",
      responseUrl,
      responseGateRecordId: "response_gate_123",
      capabilityFlag: "cap.response_submit.enabled",
      issuedAt: NOW,
      reasonCodes: [],
    },
  };
  return {
    bridgeJobId: "bridge_hh_execute_123",
    sessionId: payload.sessionId,
    correlationId: payload.correlationId,
    controlEpoch: payload.controlEpoch,
    commandId: payload.commandId,
    tabId: 7,
    executionWorld: "isolated",
    frameMetadata: { tabId: 7, executionWorld: "isolated", url: responseUrl },
    timeoutMs: 90_000,
    cancellation: { cancellationKey: payload.operationId },
    attempt: 1,
    diagnostics: { target: "hh" },
    payload,
    createdAt: NOW,
  };
}

function deepSeekEnvelope(): BridgeJobEnvelope<DeepSeekRunStageCommand> {
  const payload: DeepSeekRunStageCommand = {
    commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
    operationId: "op_ai_1",
    sessionId: "session_1",
    correlationId: "correlation_1",
    controlEpoch: 2,
    aiTaskId: "ai_task_1",
    stage: "stage1_route_fit_capsule",
    promptText: "Оцени соответствие вакансии профилю.",
    promptHash: "prompt_hash_1",
    settings: { deepThinkEnabled: true, searchEnabled: false, responseMode: "expert" },
    timeoutMs: 300_000,
    attemptNumber: 1,
  };
  return {
    bridgeJobId: "bridge_deepseek_1",
    sessionId: payload.sessionId,
    correlationId: payload.correlationId,
    controlEpoch: payload.controlEpoch,
    commandId: payload.commandId,
    tabId: 8,
    executionWorld: "isolated",
    frameMetadata: { tabId: 8, executionWorld: "isolated", url: "https://chat.deepseek.com/" },
    timeoutMs: payload.timeoutMs,
    cancellation: { cancellationKey: payload.operationId },
    attempt: 1,
    diagnostics: { target: "deepseek" },
    payload,
    createdAt: NOW,
  };
}

function googleFormsEnvelope(): BridgeJobEnvelope<GoogleFormsInspectCommand> {
  const payload: GoogleFormsInspectCommand = {
    commandId: GOOGLE_FORMS_COMMAND_IDS.inspect,
    operationId: "op_form_1",
    sessionId: "candidate_crm_autopilot",
    correlationId: "questionnaire_1234567890abcdef12345678",
    formId: "e/1FAIpQLSc123456789",
  };
  return {
    bridgeJobId: "bridge_google_forms_1",
    sessionId: payload.sessionId,
    correlationId: payload.correlationId,
    commandId: payload.commandId,
    tabId: 9,
    executionWorld: "isolated",
    frameMetadata: { tabId: 9, executionWorld: "isolated", url: "https://docs.google.com/forms/d/e/1FAIpQLSc123456789/viewform" },
    timeoutMs: 90_000,
    cancellation: { cancellationKey: payload.operationId },
    attempt: 1,
    diagnostics: { target: "google_forms" },
    payload,
    createdAt: NOW,
  };
}

function googleFormsAdvanceEnvelope(): BridgeJobEnvelope<GoogleFormsAdvanceCommand> {
  const inspect = googleFormsEnvelope();
  const payload: GoogleFormsAdvanceCommand = {
    ...inspect.payload,
    commandId: GOOGLE_FORMS_COMMAND_IDS.advance,
    expectedSchemaHash: "a".repeat(64),
    expectedAnswers: [{ questionId: "101", answerType: "text", text: "Ответ NN" }],
    expectedSignedInEmail: null,
    expectedIdentityDisclosure: null,
    action: "submit",
    autopilotEnabled: true,
  };
  return { ...inspect, commandId: payload.commandId, payload };
}
