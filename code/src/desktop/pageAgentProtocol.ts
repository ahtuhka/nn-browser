import { DEEPSEEK_COMMAND_IDS } from "../adapters/deepseek/contracts/deepseekCommandIds";
import type { DeepSeekProviderCommand } from "../adapters/deepseek/contracts/deepseekCommands";
import { isDeepSeekBrowserUrl } from "../adapters/deepseek/browser-surface/deepSeekBrowserSurface";
import { HH_COMMAND_IDS } from "../adapters/hh/contracts/hhCommandIds";
import type {
  HhCollectSearchPageCommand,
  HhCollectSearchPaginationCommand,
  HhFillNativeTestAnswersCommand,
  HhExecuteResponseFlowCommand,
  HhCollectCandidateCrmCommand,
  HhSendCandidateCrmReplyCommand,
  HhRaiseResumeCommand,
  HhReadNativeTestCommand,
  HhScanResumesCommand,
  HhScrapeVacancyCommand,
  HhSubmitResponseAttemptCommand,
  HhConfirmPostClickEvidenceCommand,
} from "../adapters/hh/contracts/hhCommands";
import { isHhBrowserUrl } from "../adapters/hh/browser-surface/hhBrowserSurface";
import {
  GOOGLE_FORMS_COMMAND_IDS,
  GOOGLE_FORMS_ADVANCE_BLOCK_REASONS,
  googleFormIdFromUrl,
  isGoogleFormsBrowserUrl,
  type GoogleFormsCommand,
} from "../adapters/google-forms/googleFormsPage";
import { AI_STAGES } from "../domain/ai/AiStage";
import type { BridgeJobEnvelope, BridgeFrameMetadata } from "../runtime/contracts/BridgeJobEnvelope";
import type { BridgeJobResultRecord, BridgeJobStatus } from "../runtime/contracts/BridgeJobResultRecord";

export const PAGE_AGENT_PROTOCOL_VERSION = 1 as const;

export const PAGE_AGENT_IPC = {
  request: "nn:page-agent:request",
  cancel: "nn:page-agent:cancel",
  response: "nn:page-agent:response",
} as const;

export const PAGE_AGENT_ERROR_CODES = {
  invalidRequest: "invalid_request",
  targetMismatch: "target_mismatch",
  duplicateJob: "duplicate_job",
  executionFailed: "execution_failed",
} as const;

/* Закрытый список продуктовых площадок автоматизации. Держится массивом, а не
   голым union, чтобы его можно было перечислить в рантайме: от него зависит
   реестр хостов в `automationSurfaces.ts`, который выводит площадки из-под
   блокировщика рекламы. */
export const PAGE_AGENT_TARGETS = ["hh", "deepseek", "google_forms"] as const;

export type PageAgentTarget = (typeof PAGE_AGENT_TARGETS)[number];
export type PageAgentErrorCode = (typeof PAGE_AGENT_ERROR_CODES)[keyof typeof PAGE_AGENT_ERROR_CODES];

export type HhPageAgentCommand =
  | HhCollectSearchPageCommand
  | HhCollectSearchPaginationCommand
  | HhScrapeVacancyCommand
  | HhScanResumesCommand
  | HhRaiseResumeCommand
  | HhReadNativeTestCommand
  | HhFillNativeTestAnswersCommand
  | HhExecuteResponseFlowCommand
  | HhSubmitResponseAttemptCommand
  | HhConfirmPostClickEvidenceCommand
  | HhCollectCandidateCrmCommand
  | HhSendCandidateCrmReplyCommand;

export type PageAgentRequest =
  | { version: 1; target: "hh"; envelope: BridgeJobEnvelope<HhPageAgentCommand> }
  | { version: 1; target: "deepseek"; envelope: BridgeJobEnvelope<DeepSeekProviderCommand> }
  | { version: 1; target: "google_forms"; envelope: BridgeJobEnvelope<GoogleFormsCommand> };

export type PageAgentSuccessResponse = {
  version: 1;
  target: PageAgentTarget;
  bridgeJobId: string;
  ok: true;
  result: BridgeJobResultRecord;
};

export type PageAgentFailureResponse = {
  version: 1;
  target: PageAgentTarget | null;
  bridgeJobId: string | null;
  ok: false;
  errorCode: PageAgentErrorCode;
};

export type PageAgentResponse = PageAgentSuccessResponse | PageAgentFailureResponse;

export const PAGE_AGENT_CANCELLATION_REASONS = [
  "page_agent_timeout",
  "page_agent_disposed",
  "page_agent_response_mismatch",
  "pause_session",
  "restart_session",
] as const;

export type PageAgentCancellationReason = (typeof PAGE_AGENT_CANCELLATION_REASONS)[number];

export type PageAgentCancellationRequest = {
  version: 1;
  target: PageAgentTarget;
  bridgeJobId: string;
  cancelledAt: string;
  cancellationReason: PageAgentCancellationReason;
};

const REQUEST_KEYS = ["version", "target", "envelope"] as const;
const CANCELLATION_REQUEST_KEYS = ["version", "target", "bridgeJobId", "cancelledAt", "cancellationReason"] as const;
const ENVELOPE_REQUIRED_KEYS = ["bridgeJobId", "sessionId", "correlationId", "commandId", "tabId", "executionWorld", "frameMetadata", "timeoutMs", "cancellation", "attempt", "diagnostics", "payload", "createdAt"] as const;
const ENVELOPE_OPTIONAL_KEYS = ["controlEpoch", "frameId"] as const;
const FRAME_REQUIRED_KEYS = ["tabId", "executionWorld"] as const;
const FRAME_OPTIONAL_KEYS = ["frameId", "url"] as const;
const CANCELLATION_OPTIONAL_KEYS = ["cancellationKey", "cancelledAt", "cancellationReason"] as const;
const SUCCESS_RESPONSE_KEYS = ["version", "target", "bridgeJobId", "ok", "result"] as const;
const FAILURE_RESPONSE_KEYS = ["version", "target", "bridgeJobId", "ok", "errorCode"] as const;
const RESULT_REQUIRED_KEYS = ["bridgeJobId", "sessionId", "correlationId", "commandId", "status", "startedAt", "finishedAt", "timeoutMs", "attempt", "evidenceRefs", "diagnostics"] as const;
const RESULT_OPTIONAL_KEYS = ["target", "frameMetadata", "adapterCommandResult"] as const;
const HH_PAGE_AGENT_COMMAND_IDS = new Set<string>([
  HH_COMMAND_IDS.collectSearchPage,
  HH_COMMAND_IDS.collectSearchPagination,
  HH_COMMAND_IDS.scrapeVacancy,
  HH_COMMAND_IDS.scanResumes,
  HH_COMMAND_IDS.raiseResume,
  HH_COMMAND_IDS.collectCandidateCrm,
  HH_COMMAND_IDS.sendCandidateCrmReply,
  HH_COMMAND_IDS.readNativeTest,
  HH_COMMAND_IDS.fillNativeTestAnswers,
  HH_COMMAND_IDS.executeResponseFlow,
  HH_COMMAND_IDS.submitResponseAttempt,
  HH_COMMAND_IDS.confirmPostClickEvidence,
]);
const DEEPSEEK_PAGE_AGENT_COMMAND_IDS = new Set<string>([
  DEEPSEEK_COMMAND_IDS.createFreshChat,
  DEEPSEEK_COMMAND_IDS.resetWithFreshChat,
  DEEPSEEK_COMMAND_IDS.submitPrompt,
]);
const GOOGLE_FORMS_PAGE_AGENT_COMMAND_IDS = new Set<string>(Object.values(GOOGLE_FORMS_COMMAND_IDS));
const RESULT_STATUSES = new Set<BridgeJobStatus>(["succeeded", "failed", "timed_out", "cancelled"]);
const MAX_ID_LENGTH = 256;
const MAX_URL_LENGTH = 4096;
const MAX_TEXT_LENGTH = 1_000_000;
const MAX_ARRAY_ITEMS = 10_000;
const MAX_OBJECT_NODES = 50_000;
const MAX_OBJECT_DEPTH = 24;
const MAX_TIMEOUT_MS = 10 * 60 * 1000;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function parsePageAgentRequest(value: unknown): PageAgentRequest {
  const request = exactRecord(value, REQUEST_KEYS, "page_agent_invalid_request");
  if (request.version !== PAGE_AGENT_PROTOCOL_VERSION) throw new Error("page_agent_unsupported_version");
  const target = pageAgentTarget(request.target);
  if (target === "hh") return { version: 1, target, envelope: parseBridgeEnvelope(request.envelope, target) };
  if (target === "deepseek") return { version: 1, target, envelope: parseBridgeEnvelope(request.envelope, target) };
  return { version: 1, target, envelope: parseBridgeEnvelope(request.envelope, target) };
}

export function parsePageAgentResponse(value: unknown): PageAgentResponse {
  if (!isRecord(value)) throw new Error("page_agent_invalid_response");
  if (value.ok === true) {
    const response = exactRecord(value, SUCCESS_RESPONSE_KEYS, "page_agent_invalid_response");
    if (response.version !== PAGE_AGENT_PROTOCOL_VERSION) throw new Error("page_agent_unsupported_version");
    const target = pageAgentTarget(response.target);
    const bridgeJobId = identifier(response.bridgeJobId, "page_agent_invalid_bridge_job_id");
    const result = parseBridgeJobResult(response.result, target);
    if (result.bridgeJobId !== bridgeJobId) throw new Error("page_agent_response_job_mismatch");
    return { version: 1, target, bridgeJobId, ok: true, result };
  }

  const response = exactRecord(value, FAILURE_RESPONSE_KEYS, "page_agent_invalid_response");
  if (response.version !== PAGE_AGENT_PROTOCOL_VERSION || response.ok !== false) throw new Error("page_agent_invalid_response");
  const target = response.target === null ? null : pageAgentTarget(response.target);
  const bridgeJobId = response.bridgeJobId === null ? null : identifier(response.bridgeJobId, "page_agent_invalid_bridge_job_id");
  if (!Object.values(PAGE_AGENT_ERROR_CODES).includes(response.errorCode as PageAgentErrorCode)) throw new Error("page_agent_invalid_error_code");
  return { version: 1, target, bridgeJobId, ok: false, errorCode: response.errorCode as PageAgentErrorCode };
}

export function createPageAgentCancellationRequest(
  request: PageAgentRequest,
  cancellationReason: PageAgentCancellationReason,
  cancelledAt = new Date().toISOString(),
): PageAgentCancellationRequest {
  return parsePageAgentCancellationRequest({
    version: PAGE_AGENT_PROTOCOL_VERSION,
    target: request.target,
    bridgeJobId: request.envelope.bridgeJobId,
    cancelledAt,
    cancellationReason,
  });
}

export function parsePageAgentCancellationRequest(value: unknown): PageAgentCancellationRequest {
  const request = exactRecord(value, CANCELLATION_REQUEST_KEYS, "page_agent_invalid_cancellation_request");
  if (request.version !== PAGE_AGENT_PROTOCOL_VERSION) throw new Error("page_agent_unsupported_version");
  const cancellationReason = request.cancellationReason as PageAgentCancellationReason;
  if (!PAGE_AGENT_CANCELLATION_REASONS.includes(cancellationReason)) throw new Error("page_agent_invalid_cancellation_reason");
  return {
    version: 1,
    target: pageAgentTarget(request.target),
    bridgeJobId: identifier(request.bridgeJobId, "page_agent_invalid_bridge_job_id"),
    cancelledAt: timestamp(request.cancelledAt, "page_agent_invalid_cancellation_time"),
    cancellationReason,
  };
}

export function pageAgentResponseMatchesRequest(response: PageAgentResponse, request: PageAgentRequest): boolean {
  if (response.bridgeJobId !== request.envelope.bridgeJobId || response.target !== request.target) return false;
  if (!response.ok) return true;
  const { envelope } = request;
  const { result } = response;
  const frame = result.frameMetadata;
  const correlated = result.sessionId === envelope.sessionId
    && result.correlationId === envelope.correlationId
    && result.commandId === envelope.commandId
    && result.timeoutMs === envelope.timeoutMs
    && result.attempt === envelope.attempt
    && frame?.tabId === envelope.frameMetadata.tabId
    && frame.frameId === envelope.frameMetadata.frameId
    && frame.executionWorld === envelope.frameMetadata.executionWorld
    && frame.url === envelope.frameMetadata.url;
  return correlated && (request.target !== "google_forms" || googleFormsResponseMatchesRequest(result, request.envelope.payload as GoogleFormsCommand));
}

export function createPageAgentSuccessResponse(target: PageAgentTarget, result: BridgeJobResultRecord): PageAgentSuccessResponse {
  return { version: 1, target, bridgeJobId: result.bridgeJobId, ok: true, result };
}

export function createPageAgentFailureResponse(
  errorCode: PageAgentErrorCode,
  target: PageAgentTarget | null = null,
  bridgeJobId: string | null = null,
): PageAgentFailureResponse {
  return { version: 1, target, bridgeJobId, ok: false, errorCode };
}

function parseBridgeEnvelope(value: unknown, target: "hh"): BridgeJobEnvelope<HhPageAgentCommand>;
function parseBridgeEnvelope(value: unknown, target: "deepseek"): BridgeJobEnvelope<DeepSeekProviderCommand>;
function parseBridgeEnvelope(value: unknown, target: "google_forms"): BridgeJobEnvelope<GoogleFormsCommand>;
function parseBridgeEnvelope(value: unknown, target: PageAgentTarget): BridgeJobEnvelope<HhPageAgentCommand | DeepSeekProviderCommand | GoogleFormsCommand> {
  const envelope = recordWithKeys(value, ENVELOPE_REQUIRED_KEYS, ENVELOPE_OPTIONAL_KEYS, "page_agent_invalid_envelope");
  const bridgeJobId = identifier(envelope.bridgeJobId, "page_agent_invalid_bridge_job_id");
  const sessionId = identifier(envelope.sessionId, "page_agent_invalid_session_id");
  const correlationId = identifier(envelope.correlationId, "page_agent_invalid_correlation_id");
  const commandId = identifier(envelope.commandId, "page_agent_invalid_command_id");
  const tabId = safeInteger(envelope.tabId, 0, Number.MAX_SAFE_INTEGER, "page_agent_invalid_tab_id");
  if (envelope.executionWorld !== "isolated") throw new Error("page_agent_main_world_forbidden");
  const frameMetadata = parseFrameMetadata(envelope.frameMetadata, target, tabId);
  const frameId = optionalSafeInteger(envelope.frameId, 0, Number.MAX_SAFE_INTEGER, "page_agent_invalid_frame_id");
  if (frameId !== undefined && frameMetadata.frameId !== undefined && frameId !== frameMetadata.frameId) throw new Error("page_agent_frame_mismatch");
  const timeoutMs = safeInteger(envelope.timeoutMs, 1, MAX_TIMEOUT_MS, "page_agent_invalid_timeout");
  const attempt = safeInteger(envelope.attempt, 1, 100, "page_agent_invalid_attempt");
  const controlEpoch = optionalSafeInteger(envelope.controlEpoch, 0, Number.MAX_SAFE_INTEGER, "page_agent_invalid_control_epoch");
  const cancellation = parseCancellation(envelope.cancellation);
  const createdAt = timestamp(envelope.createdAt, "page_agent_invalid_timestamp");
  assertSafeData(envelope.diagnostics, "page_agent_invalid_diagnostics");
  if (!isRecord(envelope.diagnostics)) throw new Error("page_agent_invalid_diagnostics");
  assertSafeData(envelope.payload, "page_agent_invalid_payload");
  if (!isRecord(envelope.payload)) throw new Error("page_agent_invalid_payload");
  validateCommand(envelope.payload, target, { commandId, sessionId, correlationId, controlEpoch });

  return {
    bridgeJobId,
    sessionId,
    correlationId,
    controlEpoch,
    commandId,
    tabId,
    frameId,
    executionWorld: "isolated",
    frameMetadata,
    timeoutMs,
    cancellation,
    attempt,
    diagnostics: envelope.diagnostics,
    payload: envelope.payload as HhPageAgentCommand | DeepSeekProviderCommand | GoogleFormsCommand,
    createdAt,
  };
}

function validateCommand(
  payload: Record<string, unknown>,
  target: PageAgentTarget,
  expected: { commandId: string; sessionId: string; correlationId: string; controlEpoch?: number },
): void {
  const commandId = identifier(payload.commandId, "page_agent_invalid_command_id");
  if (commandId !== expected.commandId) throw new Error("page_agent_command_mismatch");
  if (identifier(payload.sessionId, "page_agent_invalid_session_id") !== expected.sessionId) throw new Error("page_agent_session_mismatch");
  if (identifier(payload.correlationId, "page_agent_invalid_correlation_id") !== expected.correlationId) throw new Error("page_agent_correlation_mismatch");
  const controlEpoch = optionalSafeInteger(payload.controlEpoch, 0, Number.MAX_SAFE_INTEGER, "page_agent_invalid_control_epoch");
  if (controlEpoch !== expected.controlEpoch) throw new Error("page_agent_control_epoch_mismatch");
  identifier(payload.operationId, "page_agent_invalid_operation_id");

  if (target === "hh") {
    if (!HH_PAGE_AGENT_COMMAND_IDS.has(commandId)) throw new Error("page_agent_hh_command_forbidden");
    validateHhCommand(payload, commandId);
    return;
  }
  if (target === "deepseek") {
    if (!DEEPSEEK_PAGE_AGENT_COMMAND_IDS.has(commandId)) throw new Error("page_agent_deepseek_command_forbidden");
    validateDeepSeekCommand(payload, commandId);
    return;
  }
  if (!GOOGLE_FORMS_PAGE_AGENT_COMMAND_IDS.has(commandId)) throw new Error("page_agent_google_forms_command_forbidden");
  validateGoogleFormsCommand(payload, commandId);
}

function validateGoogleFormsCommand(payload: Record<string, unknown>, commandId: string): void {
  const baseKeys = ["commandId", "operationId", "sessionId", "correlationId", "formId"] as const;
  const optionalKeys = ["controlEpoch"] as const;
  if (commandId === GOOGLE_FORMS_COMMAND_IDS.inspect) {
    recordWithKeys(payload, baseKeys, optionalKeys, "page_agent_invalid_google_form_command");
  } else if (commandId === GOOGLE_FORMS_COMMAND_IDS.fillCurrentPage) {
    recordWithKeys(payload, [...baseKeys, "expectedSchemaHash", "answers"] as const, optionalKeys, "page_agent_invalid_google_form_command");
  } else {
    recordWithKeys(payload, [...baseKeys, "expectedSchemaHash", "expectedAnswers", "expectedSignedInEmail", "expectedIdentityDisclosure", "action", "autopilotEnabled"] as const, optionalKeys, "page_agent_invalid_google_form_command");
  }
  identifier(payload.formId, "page_agent_invalid_google_form_id");
  if (commandId === GOOGLE_FORMS_COMMAND_IDS.fillCurrentPage) {
    schemaHash(payload.expectedSchemaHash);
    validateGoogleFormsAnswers(payload.answers);
    return;
  }
  if (commandId === GOOGLE_FORMS_COMMAND_IDS.advance) {
    schemaHash(payload.expectedSchemaHash);
    validateGoogleFormsAnswers(payload.expectedAnswers);
    if (payload.expectedSignedInEmail !== null && (typeof payload.expectedSignedInEmail !== "string" || payload.expectedSignedInEmail.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(payload.expectedSignedInEmail))) throw new Error("page_agent_invalid_google_form_identity");
    if (payload.expectedIdentityDisclosure !== null && payload.expectedIdentityDisclosure !== "not_shared" && payload.expectedIdentityDisclosure !== "shared" && payload.expectedIdentityDisclosure !== "unknown") throw new Error("page_agent_invalid_google_form_identity");
    if ((payload.action !== "next" && payload.action !== "submit") || payload.autopilotEnabled !== true) throw new Error("page_agent_invalid_google_form_advance");
  }
}

function validateGoogleFormsAnswers(value: unknown): void {
  if (!Array.isArray(value) || value.length > 500) throw new Error("page_agent_invalid_google_form_answers");
  for (const answerValue of value) {
    if (!isRecord(answerValue)) throw new Error("page_agent_invalid_google_form_answers");
    identifier(answerValue.questionId, "page_agent_invalid_google_form_question_id");
    if (answerValue.answerType === "text") {
      exactRecord(answerValue, ["questionId", "answerType", "text"] as const, "page_agent_invalid_google_form_answer");
      textValue(answerValue.text, MAX_TEXT_LENGTH, "page_agent_invalid_google_form_answer");
    } else if (answerValue.answerType === "single_choice") {
      exactRecord(answerValue, ["questionId", "answerType", "option"] as const, "page_agent_invalid_google_form_answer");
      textValue(answerValue.option, MAX_TEXT_LENGTH, "page_agent_invalid_google_form_answer");
    } else if (answerValue.answerType === "multi_choice") {
      exactRecord(answerValue, ["questionId", "answerType", "options"] as const, "page_agent_invalid_google_form_answer");
      stringArray(answerValue.options, "page_agent_invalid_google_form_answer");
    } else throw new Error("page_agent_invalid_google_form_answer");
  }
}

function validateHhCommand(payload: Record<string, unknown>, commandId: string): void {
  if (commandId === HH_COMMAND_IDS.collectSearchPage || commandId === HH_COMMAND_IDS.collectSearchPagination) {
    identifier(payload.sourceId, "page_agent_invalid_source_id");
    hhUrl(payload.url);
    optionalIdentifier(payload.sourceAttributionKey, "page_agent_invalid_source_attribution_key");
    if (commandId === HH_COMMAND_IDS.collectSearchPagination) {
      stringArray(payload.visitedNormalizedPageUrls, "page_agent_invalid_pagination_history");
      if (payload.lastCompletedPageUrl !== undefined) hhUrl(payload.lastCompletedPageUrl);
    }
    return;
  }
  if (commandId === HH_COMMAND_IDS.scrapeVacancy) {
    if (!isRecord(payload.vacancy)) throw new Error("page_agent_invalid_vacancy");
    identifier(payload.vacancy.vacancyId, "page_agent_invalid_vacancy_id");
    identifier(payload.vacancy.sourceId, "page_agent_invalid_source_id");
    identifier(payload.vacancy.sourceAttributionKey, "page_agent_invalid_source_attribution_key");
    hhUrl(payload.vacancy.url);
    return;
  }
  if (commandId === HH_COMMAND_IDS.scanResumes) {
    optionalIdentifier(payload.candidateProfileSource, "page_agent_invalid_candidate_profile_source");
    if (payload.profileUrl !== undefined) hhUrl(payload.profileUrl);
    return;
  }
  if (commandId === HH_COMMAND_IDS.raiseResume) {
    optionalIdentifier(payload.resumeId, "page_agent_invalid_resume_id");
    optionalIdentifier(payload.resumeHash, "page_agent_invalid_resume_hash");
    if (payload.explicitResumeIds !== undefined) stringArray(payload.explicitResumeIds, "page_agent_invalid_resume_ids");
    if (payload.scope !== undefined && payload.scope !== "all" && payload.scope !== "explicit_resume_ids") throw new Error("page_agent_invalid_resume_scope");
    optionalSafeInteger(payload.maxClicksPerRun, 1, 20, "page_agent_invalid_click_limit");
    optionalBoolean(payload.dryRun, "page_agent_invalid_dry_run");
    optionalSafeInteger(payload.settleAfterClickMs, 0, 60_000, "page_agent_invalid_settle_delay");
    return;
  }
  if (commandId === HH_COMMAND_IDS.collectCandidateCrm) {
    if (payload.surface !== "profile" && payload.surface !== "resumes" && payload.surface !== "negotiations" && payload.surface !== "resume_history" && payload.surface !== "employer" && payload.surface !== "employer_vacancies" && payload.surface !== "chat_index" && payload.surface !== "chat") throw new Error("page_agent_invalid_candidate_crm_surface");
    timestamp(payload.cutoffAt, "page_agent_invalid_candidate_crm_cutoff");
    optionalSafeInteger(payload.page, 0, 1_000, "page_agent_invalid_candidate_crm_page");
    optionalIdentifier(payload.resumeHash, "page_agent_invalid_resume_hash");
    optionalIdentifier(payload.chatId, "page_agent_invalid_chat_id");
    optionalIdentifier(payload.applicantId, "page_agent_invalid_applicant_id");
    optionalIdentifier(payload.employerId, "page_agent_invalid_employer_id");
    optionalIdentifier(payload.historyBeforeMessageId, "page_agent_invalid_candidate_crm_history_cursor");
    optionalBoolean(payload.includeAllHistory, "page_agent_invalid_candidate_crm_history_scope");
    optionalBoolean(payload.includeLatestBeforeCutoff, "page_agent_invalid_candidate_crm_history_scope");
    optionalBoolean(payload.markAsRead, "page_agent_invalid_candidate_crm_read_state");
    if (payload.historyBeforeMessageId !== undefined && (!/^\d{1,24}$/u.test(String(payload.historyBeforeMessageId)) || payload.includeAllHistory !== true)) throw new Error("page_agent_invalid_candidate_crm_history_cursor");
    if (payload.surface === "resume_history" && payload.resumeHash === undefined) throw new Error("page_agent_invalid_resume_hash");
    if (payload.surface === "chat" && (payload.chatId === undefined || payload.applicantId === undefined)) throw new Error("page_agent_invalid_chat_identity");
    if ((payload.surface === "employer" || payload.surface === "employer_vacancies") && payload.employerId === undefined) throw new Error("page_agent_invalid_employer_id");
    return;
  }
  if (commandId === HH_COMMAND_IDS.sendCandidateCrmReply) {
    if (!/^\d{1,24}$/u.test(identifier(payload.chatId, "page_agent_invalid_chat_id"))) throw new Error("page_agent_invalid_chat_id");
    if (!/^\d{1,24}$/u.test(identifier(payload.applicantId, "page_agent_invalid_applicant_id"))) throw new Error("page_agent_invalid_applicant_id");
    if (!/^\d{1,24}$/u.test(identifier(payload.replyToMessageId, "page_agent_invalid_message_id"))) throw new Error("page_agent_invalid_message_id");
    timestamp(payload.replyToCreatedAt, "page_agent_invalid_message_timestamp");
    if (typeof payload.expectedSourceContentHash !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(payload.expectedSourceContentHash)) throw new Error("page_agent_invalid_source_content_hash");
    const turnMessageIds = stringArray(payload.expectedExternalTurnMessageIds, "page_agent_invalid_external_turn");
    if (!turnMessageIds.length || turnMessageIds.length > 50 || new Set(turnMessageIds).size !== turnMessageIds.length || turnMessageIds.some((id) => !/^\d{1,24}$/u.test(id)) || turnMessageIds.at(-1) !== payload.replyToMessageId) throw new Error("page_agent_invalid_external_turn");
    if (typeof payload.expectedExternalTurnContentHash !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(payload.expectedExternalTurnContentHash)) throw new Error("page_agent_invalid_external_turn_hash");
    timestamp(payload.expectedExternalTurnStartedAt, "page_agent_invalid_external_turn_timestamp");
    textValue(payload.text, 4_000, "page_agent_invalid_chat_reply");
    identifier(payload.idempotencyKey, "page_agent_invalid_idempotency_key");
    if (payload.autopilotEnabled !== true) throw new Error("page_agent_invalid_autopilot_authority");
    return;
  }

  validateHhResponseSurface(payload);
  if (commandId === HH_COMMAND_IDS.executeResponseFlow) {
    recordWithKeys(payload, [
      "commandId", "operationId", "sessionId", "correlationId", "vacancyId", "canonicalUrl",
      "responseUrl", "finalCoverLetterText", "attemptNumber", "authorization",
    ] as const, [
      "controlEpoch", "responseAttemptId", "selectedResumeId", "confirmRelocationWarning",
      "nativeTestGatePassed", "nativeTestResponseFormSnapshotId",
    ] as const, "page_agent_invalid_response_flow_command");
    hhUrl(payload.responseUrl);
    textValue(payload.finalCoverLetterText, MAX_TEXT_LENGTH, "page_agent_invalid_cover_letter");
    safeInteger(payload.attemptNumber, 1, 100, "page_agent_invalid_attempt");
    optionalIdentifier(payload.selectedResumeId, "page_agent_invalid_resume_id");
    optionalBoolean(payload.confirmRelocationWarning, "page_agent_invalid_relocation_flag");
    optionalBoolean(payload.nativeTestGatePassed, "page_agent_invalid_native_test_gate");
    if (payload.nativeTestResponseFormSnapshotId !== undefined && payload.nativeTestResponseFormSnapshotId !== null) identifier(payload.nativeTestResponseFormSnapshotId, "page_agent_invalid_response_snapshot_id");
    validateResponseFlowAuthorization(payload.authorization, payload);
    return;
  }
  if (commandId === HH_COMMAND_IDS.readNativeTest) {
    optionalBoolean(payload.allowResponseSurfaceNavigation, "page_agent_invalid_navigation_flag");
    return;
  }
  if (commandId === HH_COMMAND_IDS.fillNativeTestAnswers) {
    identifier(payload.virtualMutationPlanId, "page_agent_invalid_mutation_plan_id");
    identifier(payload.responseFormSnapshotId, "page_agent_invalid_response_snapshot_id");
    identifier(payload.acceptedAnswerSetId, "page_agent_invalid_answer_set_id");
    identifier(payload.nativeTestAutomationPolicyId, "page_agent_invalid_native_test_policy_id");
    if (payload.nativeTestAutomationMode !== "answer_supported_tests" || !Array.isArray(payload.answers) || payload.answers.length > MAX_ARRAY_ITEMS) throw new Error("page_agent_invalid_native_test_answers");
    return;
  }
  if (commandId === HH_COMMAND_IDS.submitResponseAttempt) {
    identifier(payload.responseGateRecordId, "page_agent_invalid_response_gate_id");
    safeInteger(payload.attemptNumber, 1, 100, "page_agent_invalid_attempt");
    identifier(payload.beforeSubmitSnapshotRef, "page_agent_invalid_submit_snapshot");
    identifier(payload.responseFormSnapshotRef, "page_agent_invalid_response_snapshot_id");
    validateSubmitAuthorization(payload.authorization, payload);
    return;
  }
  if (commandId === HH_COMMAND_IDS.confirmPostClickEvidence) {
    const submitAttemptId = identifier(payload.submitAttemptId, "page_agent_invalid_submit_attempt_id");
    if (!isRecord(payload.submitAttempt)) throw new Error("page_agent_invalid_submit_attempt");
    const attempt = payload.submitAttempt;
    if (identifier(attempt.attemptId, "page_agent_invalid_submit_attempt_id") !== submitAttemptId) throw new Error("page_agent_submit_attempt_mismatch");
    if (identifier(attempt.vacancyId, "page_agent_invalid_vacancy_id") !== payload.vacancyId) throw new Error("page_agent_submit_attempt_mismatch");
    if (hhUrl(attempt.canonicalUrl) !== payload.canonicalUrl) throw new Error("page_agent_submit_attempt_mismatch");
    safeInteger(attempt.attemptNumber, 1, 100, "page_agent_invalid_attempt");
    identifier(attempt.responseGateRecordId, "page_agent_invalid_response_gate_id");
    if (attempt.responseSafetyAllowed !== true) throw new Error("page_agent_invalid_submit_attempt");
    if (attempt.clickStatus !== "issued" && attempt.clickStatus !== "acknowledged") throw new Error("page_agent_invalid_submit_attempt");
    if (attempt.clickConfidence !== "likely" && attempt.clickConfidence !== "known") throw new Error("page_agent_invalid_submit_attempt");
    optionalIdentifier(attempt.beforeSubmitSnapshotRef, "page_agent_invalid_submit_snapshot");
    if (attempt.clickTimestamp !== undefined) timestamp(attempt.clickTimestamp, "page_agent_invalid_submit_timestamp");
    stringArray(attempt.diagnostics, "page_agent_invalid_submit_diagnostics");
    stringArray(attempt.evidenceRefs, "page_agent_invalid_submit_evidence");
  }
}

function validateHhResponseSurface(payload: Record<string, unknown>): void {
  identifier(payload.vacancyId, "page_agent_invalid_vacancy_id");
  hhUrl(payload.canonicalUrl);
  if (payload.responseUrl !== undefined) hhUrl(payload.responseUrl);
  optionalIdentifier(payload.responseAttemptId, "page_agent_invalid_response_attempt_id");
}

function validateSubmitAuthorization(value: unknown, command: Record<string, unknown>): void {
  if (!isRecord(value)) throw new Error("page_agent_invalid_submit_authorization");
  if (value.authority !== "capital_runtime" || (value.decision !== "allow" && value.decision !== "deny") || value.capabilityFlag !== "cap.response_submit.enabled") throw new Error("page_agent_invalid_submit_authorization");
  identifier(value.authorizationId, "page_agent_invalid_submit_authorization");
  if (identifier(value.sessionId, "page_agent_invalid_session_id") !== command.sessionId) throw new Error("page_agent_submit_authorization_mismatch");
  if (identifier(value.vacancyId, "page_agent_invalid_vacancy_id") !== command.vacancyId) throw new Error("page_agent_submit_authorization_mismatch");
  if (hhUrl(value.canonicalUrl) !== command.canonicalUrl) throw new Error("page_agent_submit_authorization_mismatch");
  if (identifier(value.responseGateRecordId, "page_agent_invalid_response_gate_id") !== command.responseGateRecordId) throw new Error("page_agent_submit_authorization_mismatch");
  if (identifier(value.responseFormSnapshotRef, "page_agent_invalid_response_snapshot_id") !== command.responseFormSnapshotRef) throw new Error("page_agent_submit_authorization_mismatch");
  for (const key of ["requiredRedGateIds", "passedRedGateIds", "browserEvidenceRefs", "liveSmokeEvidenceRefs", "manualAccountEvidenceRefs", "reasonCodes"] as const) stringArray(value[key], "page_agent_invalid_submit_authorization");
  timestamp(value.issuedAt, "page_agent_invalid_submit_authorization");
}

function validateResponseFlowAuthorization(value: unknown, command: Record<string, unknown>): void {
  const authorization = exactRecord(value, [
    "authority", "decision", "authorizationId", "sessionId", "vacancyId", "canonicalUrl", "responseUrl",
    "responseGateRecordId", "capabilityFlag", "issuedAt", "reasonCodes",
  ] as const, "page_agent_invalid_response_flow_authorization");
  if (authorization.authority !== "capital_runtime" || authorization.decision !== "allow" || authorization.capabilityFlag !== "cap.response_submit.enabled") throw new Error("page_agent_invalid_response_flow_authorization");
  identifier(authorization.authorizationId, "page_agent_invalid_response_flow_authorization");
  identifier(authorization.responseGateRecordId, "page_agent_invalid_response_gate_id");
  timestamp(authorization.issuedAt, "page_agent_invalid_response_flow_authorization");
  const reasonCodes = stringArray(authorization.reasonCodes, "page_agent_invalid_response_flow_authorization");
  if (reasonCodes.length) throw new Error("page_agent_invalid_response_flow_authorization");
  if (identifier(authorization.sessionId, "page_agent_invalid_session_id") !== command.sessionId
    || identifier(authorization.vacancyId, "page_agent_invalid_vacancy_id") !== command.vacancyId
    || hhUrl(authorization.canonicalUrl) !== command.canonicalUrl
    || hhUrl(authorization.responseUrl) !== command.responseUrl) throw new Error("page_agent_response_flow_authorization_mismatch");
}

function validateDeepSeekCommand(payload: Record<string, unknown>, commandId: string): void {
  identifier(payload.aiTaskId, "page_agent_invalid_ai_task_id");
  safeInteger(payload.timeoutMs, 1, MAX_TIMEOUT_MS, "page_agent_invalid_timeout");
  if (commandId === DEEPSEEK_COMMAND_IDS.createFreshChat || commandId === DEEPSEEK_COMMAND_IDS.resetWithFreshChat) {
    validateDeepSeekSettings(payload.settings);
    return;
  }
  if (!AI_STAGES.includes(payload.stage as (typeof AI_STAGES)[number])) throw new Error("page_agent_invalid_ai_stage");
  textValue(payload.promptText, MAX_TEXT_LENGTH, "page_agent_invalid_prompt");
  identifier(payload.promptHash, "page_agent_invalid_prompt_hash");
  safeInteger(payload.attemptNumber, 1, 100, "page_agent_invalid_attempt");
  if (payload.settings !== undefined) validateDeepSeekSettings(payload.settings);
  optionalSafeInteger(payload.preSubmitAssistantCount, 0, Number.MAX_SAFE_INTEGER, "page_agent_invalid_assistant_count");
  optionalIdentifier(payload.preSubmitLatestAssistantHash, "page_agent_invalid_assistant_hash");
  optionalSafeInteger(payload.preSubmitProviderInterruptionCount, 0, Number.MAX_SAFE_INTEGER, "page_agent_invalid_interruption_count");
  optionalIdentifier(payload.preSubmitLatestProviderInterruptionHash, "page_agent_invalid_interruption_hash");
  optionalBoolean(payload.resumeWaitingOnly, "page_agent_invalid_resume_waiting_flag");
}

function validateDeepSeekSettings(value: unknown): void {
  if (!isRecord(value) || typeof value.deepThinkEnabled !== "boolean" || typeof value.searchEnabled !== "boolean" || (value.responseMode !== "instant" && value.responseMode !== "expert")) throw new Error("page_agent_invalid_deepseek_settings");
}

function parseBridgeJobResult(value: unknown, target: PageAgentTarget): BridgeJobResultRecord {
  const result = recordWithKeys(value, RESULT_REQUIRED_KEYS, RESULT_OPTIONAL_KEYS, "page_agent_invalid_result");
  const bridgeJobId = identifier(result.bridgeJobId, "page_agent_invalid_bridge_job_id");
  const sessionId = identifier(result.sessionId, "page_agent_invalid_session_id");
  const correlationId = identifier(result.correlationId, "page_agent_invalid_correlation_id");
  const commandId = identifier(result.commandId, "page_agent_invalid_command_id");
  const allowed = target === "hh" ? HH_PAGE_AGENT_COMMAND_IDS : target === "deepseek" ? DEEPSEEK_PAGE_AGENT_COMMAND_IDS : GOOGLE_FORMS_PAGE_AGENT_COMMAND_IDS;
  if (!allowed.has(commandId)) throw new Error("page_agent_result_command_mismatch");
  if (result.target !== target) throw new Error("page_agent_result_target_mismatch");
  if (!RESULT_STATUSES.has(result.status as BridgeJobStatus)) throw new Error("page_agent_invalid_result_status");
  const startedAt = timestamp(result.startedAt, "page_agent_invalid_timestamp");
  const finishedAt = timestamp(result.finishedAt, "page_agent_invalid_timestamp");
  const timeoutMs = safeInteger(result.timeoutMs, 1, MAX_TIMEOUT_MS, "page_agent_invalid_timeout");
  const attempt = safeInteger(result.attempt, 1, 100, "page_agent_invalid_attempt");
  const evidenceRefs = stringArray(result.evidenceRefs, "page_agent_invalid_evidence_refs");
  assertSafeData(result.diagnostics, "page_agent_invalid_diagnostics");
  if (!isRecord(result.diagnostics)) throw new Error("page_agent_invalid_diagnostics");
  if (result.adapterCommandResult !== undefined) assertSafeData(result.adapterCommandResult, "page_agent_invalid_adapter_result");
  if (target === "google_forms" && result.status === "succeeded") validateGoogleFormsResult(result.adapterCommandResult, commandId);
  const frameMetadata = result.frameMetadata === undefined ? undefined : parseFrameMetadata(result.frameMetadata, target);
  return {
    bridgeJobId,
    sessionId,
    correlationId,
    commandId,
    target,
    status: result.status as BridgeJobStatus,
    startedAt,
    finishedAt,
    timeoutMs,
    attempt,
    frameMetadata,
    evidenceRefs,
    adapterCommandResult: result.adapterCommandResult as BridgeJobResultRecord["adapterCommandResult"],
    diagnostics: result.diagnostics,
  };
}

function validateGoogleFormsResult(value: unknown, commandId: string): void {
  if (!isRecord(value) || value.kind !== "success" || !isRecord(value.observation)) throw new Error("page_agent_invalid_google_form_result");
  const observation = value.observation;
  identifier(observation.formId, "page_agent_invalid_google_form_result");
  schemaHash(observation.schemaHash);
  if (commandId === GOOGLE_FORMS_COMMAND_IDS.inspect && observation.observationName !== "google_form_page_observed") throw new Error("page_agent_invalid_google_form_result");
  if (commandId === GOOGLE_FORMS_COMMAND_IDS.fillCurrentPage && observation.observationName !== "google_form_page_filled") throw new Error("page_agent_invalid_google_form_result");
  if (commandId === GOOGLE_FORMS_COMMAND_IDS.advance) {
    if (observation.observationName !== "google_form_advance_scheduled" || (observation.action !== "next" && observation.action !== "submit") || typeof observation.scheduled !== "boolean") throw new Error("page_agent_invalid_google_form_result");
    if (observation.scheduled === false && !GOOGLE_FORMS_ADVANCE_BLOCK_REASONS.includes(observation.reason as (typeof GOOGLE_FORMS_ADVANCE_BLOCK_REASONS)[number])) throw new Error("page_agent_invalid_google_form_result");
    if (observation.scheduled === true && observation.reason !== undefined) throw new Error("page_agent_invalid_google_form_result");
  }
}

function googleFormsResponseMatchesRequest(result: BridgeJobResultRecord, command: GoogleFormsCommand): boolean {
  if (result.status !== "succeeded") return true;
  const adapter = result.adapterCommandResult as { kind?: unknown; observation?: unknown } | undefined;
  if (adapter?.kind !== "success" || !isRecord(adapter.observation)) return false;
  const observation = adapter.observation;
  const exactForm = observation.formId === command.formId;
  const initialShortLinkRedirect = command.commandId === GOOGLE_FORMS_COMMAND_IDS.inspect
    && typeof command.formId === "string"
    && command.formId.startsWith("short:")
    && typeof observation.url === "string"
    && isGoogleFormsBrowserUrl(observation.url)
    && googleFormIdFromUrl(observation.url) === observation.formId
    && !String(observation.formId).startsWith("short:");
  if (!exactForm && !initialShortLinkRedirect) return false;
  if (command.commandId === GOOGLE_FORMS_COMMAND_IDS.inspect) return observation.observationName === "google_form_page_observed";
  if (observation.schemaHash !== command.expectedSchemaHash) return false;
  if (command.commandId === GOOGLE_FORMS_COMMAND_IDS.fillCurrentPage) return observation.observationName === "google_form_page_filled";
  return observation.observationName === "google_form_advance_scheduled" && observation.action === command.action;
}

function parseFrameMetadata(value: unknown, target: PageAgentTarget, expectedTabId?: number): BridgeFrameMetadata {
  const frame = recordWithKeys(value, FRAME_REQUIRED_KEYS, FRAME_OPTIONAL_KEYS, "page_agent_invalid_frame_metadata");
  const tabId = safeInteger(frame.tabId, 0, Number.MAX_SAFE_INTEGER, "page_agent_invalid_tab_id");
  if (expectedTabId !== undefined && tabId !== expectedTabId) throw new Error("page_agent_tab_mismatch");
  if (frame.executionWorld !== "isolated") throw new Error("page_agent_main_world_forbidden");
  const frameId = optionalSafeInteger(frame.frameId, 0, Number.MAX_SAFE_INTEGER, "page_agent_invalid_frame_id");
  const url = frame.url === undefined ? undefined : targetUrl(frame.url, target);
  return { tabId, frameId, executionWorld: "isolated", url };
}

function parseCancellation(value: unknown): BridgeJobEnvelope["cancellation"] {
  const cancellation = recordWithKeys(value, [], CANCELLATION_OPTIONAL_KEYS, "page_agent_invalid_cancellation");
  const cancellationKey = optionalIdentifier(cancellation.cancellationKey, "page_agent_invalid_cancellation_key");
  const cancelledAt = cancellation.cancelledAt === undefined ? undefined : timestamp(cancellation.cancelledAt, "page_agent_invalid_cancellation_time");
  const cancellationReason = cancellation.cancellationReason === undefined ? undefined : textValue(cancellation.cancellationReason, 1024, "page_agent_invalid_cancellation_reason");
  return { cancellationKey, cancelledAt, cancellationReason };
}

function pageAgentTarget(value: unknown): PageAgentTarget {
  if (typeof value !== "string" || !(PAGE_AGENT_TARGETS as readonly string[]).includes(value)) throw new Error("page_agent_invalid_target");
  return value as PageAgentTarget;
}

function targetUrl(value: unknown, target: PageAgentTarget): string {
  const url = textValue(value, MAX_URL_LENGTH, "page_agent_invalid_url");
  const matches = target === "hh" ? isHhBrowserUrl(url) : target === "deepseek" ? isDeepSeekBrowserUrl(url) : isGoogleFormsBrowserUrl(url);
  if (!isHttpsUrl(url) || !matches) throw new Error("page_agent_target_url_mismatch");
  return url;
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function hhUrl(value: unknown): string {
  return targetUrl(value, "hh");
}

function identifier(value: unknown, errorCode: string): string {
  return textValue(value, MAX_ID_LENGTH, errorCode);
}

function optionalIdentifier(value: unknown, errorCode: string): string | undefined {
  return value === undefined ? undefined : identifier(value, errorCode);
}

function textValue(value: unknown, maxLength: number, errorCode: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > maxLength || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(value)) throw new Error(errorCode);
  return value;
}

function stringArray(value: unknown, errorCode: string): string[] {
  if (!Array.isArray(value) || value.length > MAX_ARRAY_ITEMS) throw new Error(errorCode);
  return value.map((item) => textValue(item, MAX_TEXT_LENGTH, errorCode));
}

function safeInteger(value: unknown, minimum: number, maximum: number, errorCode: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > maximum) throw new Error(errorCode);
  return value;
}

function optionalSafeInteger(value: unknown, minimum: number, maximum: number, errorCode: string): number | undefined {
  return value === undefined ? undefined : safeInteger(value, minimum, maximum, errorCode);
}

function optionalBoolean(value: unknown, errorCode: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") throw new Error(errorCode);
  return value;
}

function schemaHash(value: unknown): string {
  const hash = textValue(value, 64, "page_agent_invalid_google_form_schema_hash");
  if (!/^[a-f0-9]{64}$/u.test(hash)) throw new Error("page_agent_invalid_google_form_schema_hash");
  return hash;
}

function timestamp(value: unknown, errorCode: string): string {
  const text = textValue(value, 64, errorCode);
  const milliseconds = Date.parse(text);
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString() !== text) throw new Error(errorCode);
  return text;
}

function assertSafeData(value: unknown, errorCode: string): void {
  const budget = { nodes: 0 };
  visitSafeData(value, budget, 0, errorCode);
}

function visitSafeData(value: unknown, budget: { nodes: number }, depth: number, errorCode: string): void {
  budget.nodes += 1;
  if (budget.nodes > MAX_OBJECT_NODES || depth > MAX_OBJECT_DEPTH) throw new Error(errorCode);
  if (value === null || value === undefined || typeof value === "boolean") return;
  if (typeof value === "string") {
    if (value.length > MAX_TEXT_LENGTH) throw new Error(errorCode);
    return;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(errorCode);
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_ARRAY_ITEMS) throw new Error(errorCode);
    for (const item of value) visitSafeData(item, budget, depth + 1, errorCode);
    return;
  }
  if (!isRecord(value)) throw new Error(errorCode);
  for (const [key, item] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(key)) throw new Error(errorCode);
    visitSafeData(item, budget, depth + 1, errorCode);
  }
}

function exactRecord<const T extends readonly string[]>(value: unknown, keys: T, errorCode: string): Record<T[number], unknown> {
  return recordWithKeys(value, keys, [], errorCode);
}

function recordWithKeys<const R extends readonly string[], const O extends readonly string[]>(
  value: unknown,
  requiredKeys: R,
  optionalKeys: O,
  errorCode: string,
): Record<R[number] | O[number], unknown> {
  if (!isRecord(value)) throw new Error(errorCode);
  const allowed = new Set<string>([...requiredKeys, ...optionalKeys]);
  if (Object.keys(value).some((key) => !allowed.has(key) || FORBIDDEN_KEYS.has(key)) || requiredKeys.some((key) => !Object.hasOwn(value, key))) throw new Error(errorCode);
  return value as Record<R[number] | O[number], unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
