import { DEEPSEEK_BROWSER_SURFACE } from "../src/adapters/deepseek/browser-surface/deepSeekBrowserSurface";
import type { DeepSeekPrepareFreshChatCommand, DeepSeekProviderCommand, DeepSeekRunStageCommand } from "../src/adapters/deepseek/contracts/deepseekCommands";
import type { BoundStableAnswer, DeepSeekFreshChatSetupObservation } from "../src/adapters/deepseek/contracts/deepseekObservations";
import { HH_BROWSER_SURFACE, normalizeHhRuntimeTargetUrl } from "../src/adapters/hh/browser-surface/hhBrowserSurface";
import type {
  HhCollectSearchPageCommand,
  HhCollectSearchPaginationCommand,
  HhCollectCandidateCrmCommand,
  HhCommand,
  HhConfirmPostClickEvidenceCommand,
  HhFillNativeTestAnswersCommand,
  HhExecuteResponseFlowCommand,
  HhInspectCurrentContextCommand,
  HhRaiseResumeCommand,
  HhReadNativeTestCommand,
  HhScanResumesCommand,
  HhScrapeVacancyCommand,
  HhSubmitResponseAttemptCommand,
} from "../src/adapters/hh/contracts/hhCommands";
import { HH_COMMAND_IDS } from "../src/adapters/hh/contracts/hhCommandIds";
import type { HhCurrentContextObservation, HhResumeInventoryObservation, HhResumeUpkeepObservation, HhSearchPageObservation, HhVacancyObservation } from "../src/adapters/hh/contracts/hhObservations";
import { resolveCurrentHhSource } from "../src/adapters/hh/current-context/resolveCurrentHhSource";
import type { HhNativeTestFillObservation } from "../src/adapters/hh/page-recognition/response-fill/fillHhNativeTestAnswers";
import type { HhNativeTestObservation } from "../src/adapters/hh/page-recognition/response-fill/readHhNativeTest";
import type { HhSubmitAttemptObservation } from "../src/adapters/hh/submit/HhSubmitAttemptObservation";
import type { HhPostClickEvidenceObservation } from "../src/adapters/hh/submit/HhPostClickEvidenceObservation";
import { classifyHhSubmitEvidence } from "../src/adapters/hh/submit/classifyHhSubmitEvidence";
import type { HhResponseFlowObservation } from "../src/adapters/hh/response/HhResponseFlowObservation";
import type { HhEmployerObservation } from "../src/adapters/hh/candidate-crm/HhCandidateCrmObservation";
import { bridgeJobAdapterCommandResult } from "../src/runtime/bridge/bridgeJobAdapterCommandResult";
import type { AdapterCommandResult, AdapterDiagnostics } from "../src/runtime/contracts/AdapterCommandResult";
import type { BridgeJobEnvelope } from "../src/runtime/contracts/BridgeJobEnvelope";
import type { BridgeJobResultRecord } from "../src/runtime/contracts/BridgeJobResultRecord";
import type { RuntimePorts } from "../src/runtime/workflow/executeEffect";
import type { AccountSpaceKind } from "../src/desktop/contracts";
import type { PageAgentTarget } from "../src/desktop/pageAgentProtocol";
import type { DeepSeekSpaceInspection } from "../src/desktop/contracts";

export type BoundRuntimePage = {
  tabId: number;
  url: string;
  title: string;
  active: boolean;
  loading: boolean;
};

export interface ElectronRuntimeBrowserPort {
  getBoundPage(kind: AccountSpaceKind, spaceId?: string, preferredWebContentsId?: number): Promise<BoundRuntimePage>;
  getBoundPages?(kind: AccountSpaceKind, spaceId?: string): Promise<BoundRuntimePage[]>;
  openFreshBoundPage?(kind: AccountSpaceKind, targetUrl: string, spaceId?: string): Promise<BoundRuntimePage>;
  closeBoundPage?(kind: AccountSpaceKind, webContentsId: number, spaceId?: string): Promise<void>;
  runBridge(kind: AccountSpaceKind, targetUrl: string | null, envelope: BridgeJobEnvelope, ownerKey?: string, spaceId?: string, pageTarget?: PageAgentTarget, passive?: boolean): Promise<BridgeJobResultRecord>;
  releaseBridgeOwner?(kind: AccountSpaceKind, ownerKey: string, spaceId?: string): void;
  showBoundSpace(kind: AccountSpaceKind, spaceId?: string): Promise<void>;
  showBoundPage?(kind: AccountSpaceKind, tabId: number, spaceId?: string): Promise<void>;
  inspectDeepSeekSpaces(): Promise<DeepSeekSpaceInspection[]>;
  cancelPageAgentJobs(input: {
    sessionId: string;
    controlEpoch: number;
    cancellationKeys?: string[];
    reason: "pause_session" | "restart_session";
  }): Promise<void>;
}

export type HhSubjectLeaseGuard = (sessionId: string) => Promise<void>;

export type ElectronRuntimePorts = RuntimePorts & {
  adoptBoundPage(kind: AccountSpaceKind, tabId: number, spaceId?: string): void;
  probeFreshHhVacancy(command: HhScrapeVacancyCommand, spaceId?: string): Promise<{ page: BoundRuntimePage; result: AdapterCommandResult<HhVacancyObservation> }>;
  probeFreshDeepSeek(command: DeepSeekPrepareFreshChatCommand): Promise<{ page: BoundRuntimePage; result: AdapterCommandResult<DeepSeekFreshChatSetupObservation> }>;
};

export function createElectronRuntimePorts(browser: ElectronRuntimeBrowserPort, assertHhSubjectLease?: HhSubjectLeaseGuard): ElectronRuntimePorts {
  const hhResidentIds = new Map<string, number>();
  const deepSeekResidentIds = new Map<string, number>();
  const lastProbeIds = new Map<string, number>();
  return {
    adoptBoundPage(kind, tabId, spaceId) {
      (kind === "hh" ? hhResidentIds : deepSeekResidentIds).set(spaceId ?? "default", tabId);
    },
    async probeFreshHhVacancy(command, spaceId) {
      const page = await openFreshProbePage(browser, lastProbeIds, "hh", command.vacancy.url, spaceId);
      const envelope = bridgeEnvelope(command, page.tabId, "hh", hhTimeout(command));
      const bridge = await browser.runBridge("hh", normalizeHhRuntimeTargetUrl(command.vacancy.url), envelope, undefined, spaceId);
      const result = bridgeJobAdapterCommandResult<HhVacancyObservation>(bridge, diagnostics(command, [`fresh_blocker_probe:${page.tabId}`]));
      if (result.kind === "success" && result.observation.observationName !== "global_captcha_candidate" && result.observation.observationName !== "global_login_candidate") {
        hhResidentIds.set(spaceId ?? "default", page.tabId);
      }
      await browser.showBoundPage?.("hh", page.tabId, spaceId);
      return { page, result };
    },
    async probeFreshDeepSeek(command) {
      const page = await openFreshProbePage(browser, lastProbeIds, "deepseek", DEEPSEEK_BROWSER_SURFACE.rootUrl, command.deepSeekSpaceId);
      const envelope = bridgeEnvelope(command, page.tabId, "deepseek", command.timeoutMs);
      const bridge = await browser.runBridge("deepseek", DEEPSEEK_BROWSER_SURFACE.rootUrl, envelope, undefined, command.deepSeekSpaceId);
      const result = bridgeJobAdapterCommandResult<DeepSeekFreshChatSetupObservation>(bridge, diagnostics(command, [`fresh_blocker_probe:${page.tabId}`]));
      if (result.kind === "success") deepSeekResidentIds.set(command.deepSeekSpaceId ?? "default", page.tabId);
      await browser.showBoundPage?.("deepseek", page.tabId, command.deepSeekSpaceId);
      return { page, result };
    },
    cancelInFlight: ({ sessionId, controlEpoch }) => browser.cancelPageAgentJobs({ sessionId, controlEpoch, reason: "pause_session" }),
    hh: {
      inspectCurrentContext: (command) => inspectCurrentContext(browser, command),
      collectSearchPage: (command) => runHh<HhSearchPageObservation>(browser, hhResidentIds, command, command.url, assertHhSubjectLease),
      collectSearchPagination: (command) => runHh<HhSearchPageObservation>(browser, hhResidentIds, command, command.url, assertHhSubjectLease),
      scanResumes: (command) => runHh<HhResumeInventoryObservation>(browser, hhResidentIds, command, HH_BROWSER_SURFACE.resumeInventoryUrl, assertHhSubjectLease),
      raiseResume: (command) => runHh<HhResumeUpkeepObservation>(browser, hhResidentIds, command, HH_BROWSER_SURFACE.resumeInventoryUrl, assertHhSubjectLease),
      scrapeVacancy: (command) => runHh<HhVacancyObservation>(browser, hhResidentIds, command, command.vacancy.url, assertHhSubjectLease),
      collectCompany: (command) => runHh<HhEmployerObservation>(browser, hhResidentIds, command, `https://hh.ru/employer/${encodeURIComponent(command.employerId)}?tab=DESCRIPTION`, assertHhSubjectLease),
      readNativeTest: (command) => runHh<HhNativeTestObservation>(browser, hhResidentIds, command, responseTarget(command), assertHhSubjectLease),
      fillNativeTestAnswers: (command) => runHh<HhNativeTestFillObservation>(browser, hhResidentIds, command, responseTarget(command), assertHhSubjectLease),
      executeResponseFlow: (command) => runElectronResponseFlow(browser, hhResidentIds, command, assertHhSubjectLease),
      submitResponseAttempt: (command) => runHh<HhSubmitAttemptObservation>(browser, hhResidentIds, command, responseTarget(command), assertHhSubjectLease),
    },
    ai: {
      prepareFreshChat: (command) => runDeepSeek<DeepSeekFreshChatSetupObservation>(browser, deepSeekResidentIds, command, DEEPSEEK_BROWSER_SURFACE.rootUrl),
      runStage: (command) => runDeepSeek<BoundStableAnswer>(browser, deepSeekResidentIds, command, null),
    },
  };
}

async function runElectronResponseFlow(
  browser: ElectronRuntimeBrowserPort,
  residentIds: Map<string, number>,
  command: HhExecuteResponseFlowCommand,
  assertHhSubjectLease?: HhSubjectLeaseGuard,
): Promise<AdapterCommandResult<HhResponseFlowObservation>> {
  if (!validResponseFlowAuthorization(command)) return invalidTarget(command, "submit_authorization_missing_or_invalid");
  const ownerKey = `hh-response:${command.sessionId}:${command.vacancyId}`;
  try {
    const result = await runHh<HhResponseFlowObservation>(browser, residentIds, command, responseTarget(command), assertHhSubjectLease);
    if (result.kind !== "success" || result.observation.flowOutcome !== "ambiguous_after_click" || result.observation.clickStatus !== "acknowledged") return result;
    const submitAttempt = responseFlowSubmitAttempt(command, result.observation);
    const confirmCommand: HhConfirmPostClickEvidenceCommand = {
      commandId: HH_COMMAND_IDS.confirmPostClickEvidence,
      operationId: `${command.operationId}_confirm_post_click`,
      sessionId: command.sessionId,
      correlationId: command.correlationId,
      controlEpoch: command.controlEpoch,
      vacancyId: command.vacancyId,
      canonicalUrl: command.canonicalUrl,
      responseUrl: command.responseUrl,
      responseAttemptId: result.observation.attemptId,
      submitAttemptId: submitAttempt.attemptId,
      submitAttempt,
    };
    let confirmation = await runHh<HhPostClickEvidenceObservation>(browser, residentIds, confirmCommand, command.canonicalUrl, assertHhSubjectLease);
    if (confirmation.kind === "retryable_infrastructure_error" && /\bERR_ABORTED\b/u.test(confirmation.reason)) {
      confirmation = await runHh<HhPostClickEvidenceObservation>(browser, residentIds, confirmCommand, command.canonicalUrl, assertHhSubjectLease);
    }
    if (confirmation.kind !== "success") {
      const confirmationReason = "reason" in confirmation ? confirmation.reason
        : "operation" in confirmation ? confirmation.operation
          : "blockerClass" in confirmation ? confirmation.blockerClass
            : confirmation.kind;
      const confirmationDiagnostics = "diagnostics" in confirmation ? confirmation.diagnostics : confirmation.confidenceEvidence;
      const failureReason = `post_click_recheck_failed:${confirmationReason}`;
      const evidenceRefs = [...new Set([
        ...result.observation.evidenceRefs,
        failureReason,
        ...(confirmationDiagnostics.evidenceRefs ?? []),
      ])];
      return {
        ...result,
        observation: {
          ...result.observation,
          reasonCode: failureReason,
          evidenceRefs,
        },
        diagnostics: {
          ...result.diagnostics,
          evidenceRefs,
          notes: [...(result.diagnostics.notes ?? []), failureReason],
        },
      };
    }
    const classified = classifyHhSubmitEvidence(submitAttempt, confirmation.observation);
    const evidenceRefs = [...new Set([
      ...result.observation.evidenceRefs,
      ...classified.selectorEvidenceRefs,
      ...classified.textEvidenceRefs,
      `post_click_recheck:${classified.evidenceKind}`,
      ...(confirmation.diagnostics.evidenceRefs ?? []),
    ])];
    const observation: HhResponseFlowObservation = classified.evidenceKind === "direct_confirmation" || classified.evidenceKind === "post_click_applied_state"
      ? { ...result.observation, flowOutcome: "sent_confirmed", reasonCode: "sent_clean_rechecked", responseSurfacePhase: "direct_submit_confirmation", diagnostics: [], evidenceRefs }
      : classified.evidenceKind === "explicit_submit_error"
        ? { ...result.observation, flowOutcome: "local_error_after_submit", reasonCode: "submit_error_rechecked", responseSurfacePhase: "explicit_submit_error", diagnostics: [], evidenceRefs }
        : { ...result.observation, reasonCode: "submit_evidence_unresolved_after_independent_recheck", evidenceRefs };
    return {
      ...result,
      observation,
      diagnostics: {
        ...result.diagnostics,
        evidenceRefs,
        notes: [...(result.diagnostics.notes ?? []), `post_click_recheck:${classified.evidenceKind}`],
      },
    };
  } finally {
    browser.releaseBridgeOwner?.("hh", ownerKey);
  }
}

function responseFlowSubmitAttempt(command: HhExecuteResponseFlowCommand, observation: HhResponseFlowObservation): HhSubmitAttemptObservation {
  return {
    attemptId: observation.attemptId,
    vacancyId: observation.vacancyId,
    canonicalUrl: observation.canonicalUrl,
    attemptNumber: observation.attemptNumber,
    responseGateRecordId: command.authorization?.responseGateRecordId ?? "response_gate_missing",
    responseSafetyAllowed: true,
    clickStatus: "acknowledged",
    clickConfidence: "known",
    clickTimestamp: observation.clickTimestamp,
    diagnostics: observation.diagnostics,
    evidenceRefs: observation.evidenceRefs,
  };
}

async function inspectCurrentContext(
  browser: ElectronRuntimeBrowserPort,
  command: HhInspectCurrentContextCommand,
): Promise<AdapterCommandResult<HhCurrentContextObservation>> {
  try {
    const pages = browser.getBoundPages ? await browser.getBoundPages("hh") : [await browser.getBoundPage("hh")];
    const resolved = resolveCurrentHhSource({
      tabs: pages.map((page, index) => ({
        tabId: page.tabId,
        url: page.url || null,
        title: page.title || null,
        active: page.active,
        windowId: 1,
        index,
        status: page.loading ? "loading" : "complete",
      })),
      sourceBatchId: `source_batch_${safeId(command.sessionId)}_${safeId(command.operationId)}`,
      createdAt: new Date().toISOString(),
    });
    const observation: HhCurrentContextObservation = {
      observationName: resolved.status === "resolved" ? "ordinary_response_path_present" : "source_unavailable_or_error",
      resolution: resolved.sourceResolutionBranch,
      sourceType: resolved.sourceInput?.type === "current_hh_vacancy" ? "hh_vacancy" : resolved.sourceInput ? "hh_search" : undefined,
      sourceBatchId: resolved.sourceBatch.sourceBatchId,
      url: resolved.sourceInput?.url,
      diagnostics: {
        unusableActiveTab: resolved.diagnostics.includes("active_tab_unusable") || resolved.diagnostics.includes("active_tab_unusable_fallback_available"),
        inspectedOpenSearchTabs: resolved.candidates.filter((candidate) => candidate.urlClassification.kind === "hh_search_url").length,
        inspectedOpenVacancyTabs: resolved.candidates.filter((candidate) => candidate.urlClassification.kind === "hh_vacancy_url").length,
      },
    };
    return { kind: "success", observation, diagnostics: diagnostics(command, pages.map((page) => `electron_bound_page:${page.tabId}`), resolved.diagnostics) };
  } catch (error) {
    return infrastructureFailure(command, error);
  }
}

type HhBridgeCommand =
  | HhCollectSearchPageCommand
  | HhCollectSearchPaginationCommand
  | HhScanResumesCommand
  | HhRaiseResumeCommand
  | HhScrapeVacancyCommand
  | HhCollectCandidateCrmCommand
  | HhReadNativeTestCommand
  | HhFillNativeTestAnswersCommand
  | HhExecuteResponseFlowCommand
  | HhSubmitResponseAttemptCommand
  | HhConfirmPostClickEvidenceCommand;

async function runHh<TObservation>(
  browser: ElectronRuntimeBrowserPort,
  residentIds: Map<string, number>,
  command: HhBridgeCommand,
  rawTargetUrl: string | null,
  assertHhSubjectLease?: HhSubjectLeaseGuard,
): Promise<AdapterCommandResult<TObservation>> {
  const targetUrl = rawTargetUrl ? normalizeHhRuntimeTargetUrl(rawTargetUrl) : null;
  if (!targetUrl) return invalidTarget<TObservation>(command, "hh_runtime_target_invalid");
  try {
    await assertHhSubjectLease?.(command.sessionId);
    const hhSpaceId = command.commandId === HH_COMMAND_IDS.raiseResume ? command.hhSpaceId : undefined;
    const bindingKey = hhSpaceId ?? "default";
    const preferred = residentIds.get(bindingKey);
    const page = preferred === undefined
      ? await browser.getBoundPage("hh", hhSpaceId)
      : await browser.getBoundPage("hh", hhSpaceId, preferred);
    if (preferred !== undefined && page.tabId !== preferred) residentIds.delete(bindingKey);
    const envelope = bridgeEnvelope(command, page.tabId, "hh", hhTimeout(command));
    const result = await browser.runBridge("hh", targetUrl, envelope, hhResponseOwnerKey(command), hhSpaceId);
    await assertHhSubjectLease?.(command.sessionId);
    return bridgeJobAdapterCommandResult<TObservation>(result, diagnostics(command, [`electron_page_agent:${page.tabId}`]));
  } catch (error) {
    return infrastructureFailure(command, error);
  }
}

async function openFreshProbePage(
  browser: ElectronRuntimeBrowserPort,
  lastProbeIds: Map<string, number>,
  kind: AccountSpaceKind,
  targetUrl: string,
  spaceId?: string,
): Promise<BoundRuntimePage> {
  if (!browser.openFreshBoundPage) throw new Error("fresh_blocker_probe_unavailable");
  const key = `${kind}:${spaceId ?? "default"}`;
  const previous = lastProbeIds.get(key);
  const page = await browser.openFreshBoundPage(kind, targetUrl, spaceId);
  lastProbeIds.set(key, page.tabId);
  if (previous !== undefined && previous !== page.tabId) await browser.closeBoundPage?.(kind, previous, spaceId).catch(() => undefined);
  return page;
}

async function runDeepSeek<TObservation extends DeepSeekFreshChatSetupObservation | BoundStableAnswer>(
  browser: ElectronRuntimeBrowserPort,
  residentIds: Map<string, number>,
  command: DeepSeekPrepareFreshChatCommand | DeepSeekRunStageCommand,
  targetUrl: string | null,
): Promise<AdapterCommandResult<TObservation>> {
  try {
    const bindingKey = command.deepSeekSpaceId ?? "default";
    let tabId = residentIds.get(bindingKey);
    if (tabId === undefined) {
      const page = await browser.getBoundPage("deepseek", command.deepSeekSpaceId);
      tabId = page.tabId;
      residentIds.set(bindingKey, tabId);
    }
    const envelope = bridgeEnvelope(command, tabId, "deepseek", command.timeoutMs);
    // Keep workflow DeepSeek pages outside the user-facing window tree. If this
    // owner key is removed, minimizing NN Browser freezes DeepSeek DOM progress.
    // One owner per session + account also keeps fresh-chat setup and its prompt
    // on the same page while Turbo lanes stay isolated from one another.
    const ownerKey = `deepseek-session:${command.sessionId}:${bindingKey}`;
    const result = await browser.runBridge("deepseek", targetUrl, envelope, ownerKey, command.deepSeekSpaceId);
    return bridgeJobAdapterCommandResult<TObservation>(result, diagnostics(command, [`electron_page_agent:${tabId}`]));
  } catch (error) {
    return infrastructureFailure(command, error);
  }
}

function responseTarget(command: HhReadNativeTestCommand | HhFillNativeTestAnswersCommand | HhExecuteResponseFlowCommand | HhSubmitResponseAttemptCommand): string | null {
  if (command.commandId === HH_COMMAND_IDS.readNativeTest && command.allowResponseSurfaceNavigation !== true) {
    return normalizeHhRuntimeTargetUrl(command.canonicalUrl, command.canonicalUrl);
  }
  return normalizeHhRuntimeTargetUrl(command.responseUrl || command.canonicalUrl, command.canonicalUrl);
}

function hhResponseOwnerKey(command: HhBridgeCommand): string | undefined {
  return "vacancyId" in command && (
    command.commandId === HH_COMMAND_IDS.readNativeTest
    || command.commandId === HH_COMMAND_IDS.fillNativeTestAnswers
    || command.commandId === HH_COMMAND_IDS.executeResponseFlow
    || command.commandId === HH_COMMAND_IDS.submitResponseAttempt
    || command.commandId === HH_COMMAND_IDS.confirmPostClickEvidence
  ) ? `hh-response:${command.sessionId}:${command.vacancyId}` : undefined;
}

function bridgeEnvelope<TCommand extends HhCommand | DeepSeekProviderCommand>(
  command: TCommand,
  tabId: number,
  target: "hh" | "deepseek",
  timeoutMs: number,
): BridgeJobEnvelope<TCommand> {
  const attempt = "attemptNumber" in command && typeof command.attemptNumber === "number" ? command.attemptNumber : 1;
  return {
    bridgeJobId: `${target}_electron_${safeId(command.operationId)}_${Date.now()}`,
    sessionId: command.sessionId,
    correlationId: command.correlationId,
    controlEpoch: command.controlEpoch,
    commandId: command.commandId,
    tabId,
    executionWorld: "isolated",
    frameMetadata: { tabId, executionWorld: "isolated" },
    timeoutMs,
    cancellation: { cancellationKey: command.operationId },
    attempt,
    diagnostics: { target, bridge: "electron_page_agent" },
    payload: command,
    createdAt: new Date().toISOString(),
  };
}

function hhTimeout(command: HhBridgeCommand): number {
  return command.commandId === "hh.collect_search_page" || command.commandId === "hh.collect_search_pagination" || command.commandId === HH_COMMAND_IDS.executeResponseFlow ? 90_000 : 30_000;
}

function validResponseFlowAuthorization(command: HhExecuteResponseFlowCommand): boolean {
  const authorization = command.authorization;
  return Boolean(authorization
    && authorization.authority === "capital_runtime"
    && authorization.decision === "allow"
    && authorization.sessionId === command.sessionId
    && authorization.vacancyId === command.vacancyId
    && authorization.canonicalUrl === command.canonicalUrl
    && authorization.responseUrl === command.responseUrl
    && authorization.capabilityFlag === "cap.response_submit.enabled"
    && authorization.reasonCodes.length === 0);
}

function diagnostics(command: { operationId: string; commandId: string }, evidenceRefs: string[] = [], notes: string[] = []): AdapterDiagnostics {
  return { operationId: command.operationId, commandId: command.commandId, confidence: "high", evidenceRefs, notes };
}

function infrastructureFailure<TObservation>(
  command: { operationId: string; commandId: string },
  error: unknown,
): AdapterCommandResult<TObservation> {
  const reason = error instanceof Error ? error.message : "electron_page_agent_failed";
  return { kind: "retryable_infrastructure_error", reason, diagnostics: diagnostics(command, [reason]) };
}

function invalidTarget<TObservation>(
  command: { operationId: string; commandId: string },
  reason: string,
): AdapterCommandResult<TObservation> {
  return { kind: "invalid_command", reason, diagnostics: diagnostics(command, [reason]) };
}

function safeId(value: string): string {
  return value.replace(/[^a-zA-Z0-9_]/g, "_");
}
