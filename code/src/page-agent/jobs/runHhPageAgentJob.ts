import { readHhSearchPage } from "../../adapters/hh/page-recognition/search/readHhSearchPage";
import {
  countHhSearchHydrationLinks,
  isHhReliableEmptyOrBlockedSearch,
} from "../../adapters/hh/page-recognition/search/hhSearchHydrationDom";
import { readHhVacancyPageWithContacts } from "../../adapters/hh/page-recognition/vacancy/readHhVacancyPage";
import { HH_COMMAND_IDS } from "../../adapters/hh/contracts/hhCommandIds";
import { readHhResumeInventory } from "../../adapters/hh/page-recognition/resume/readHhResumeInventory";
import { raiseHhResumes } from "../../adapters/hh/page-recognition/resume/raiseHhResumes";
import { submitHhResponseAttempt } from "../../adapters/hh/page-recognition/submit/submitHhResponseAttempt";
import { readHhNativeTest } from "../../adapters/hh/page-recognition/response-fill/readHhNativeTest";
import { fillHhNativeTestAnswers } from "../../adapters/hh/page-recognition/response-fill/fillHhNativeTestAnswers";
import { executeHhResponseFlow } from "../../adapters/hh/page-recognition/submit/executeHhResponseFlow";
import { confirmHhPostClickEvidence } from "../../adapters/hh/page-recognition/submit/confirmHhPostClickEvidence";
import { collectHhCandidateCrm } from "../../adapters/hh/candidate-crm/collectHhCandidateCrm";
import { sendHhCandidateCrmReply } from "../../adapters/hh/candidate-crm/sendHhCandidateCrmReply";
import type {
  HhCollectSearchPageCommand,
  HhCollectSearchPaginationCommand,
  HhCommand,
  HhConfirmPostClickEvidenceCommand,
  HhFillNativeTestAnswersCommand,
  HhExecuteResponseFlowCommand,
  HhRaiseResumeCommand,
  HhCollectCandidateCrmCommand,
  HhSendCandidateCrmReplyCommand,
  HhReadNativeTestCommand,
  HhScanResumesCommand,
  HhScrapeVacancyCommand,
  HhSubmitResponseAttemptCommand,
} from "../../adapters/hh/contracts/hhCommands";
import type { BridgeJobEnvelope } from "../../runtime/contracts/BridgeJobEnvelope";
import type { BridgeJobResultRecord } from "../../runtime/contracts/BridgeJobResultRecord";
type BridgeCancellationToken = {
  isCancelled(): boolean;
  throwIfCancelled(): void;
};

class BridgeJobCancelledError extends Error {
  constructor(readonly reason = "bridge_job_cancelled") {
    super(reason);
  }
}

export async function runHhContentBridgeJob(
  envelope: BridgeJobEnvelope<HhCommand>,
  documentRef: Document = globalThis.document,
): Promise<BridgeJobResultRecord> {
  const startedAt = new Date().toISOString();
  const token = createCancellationToken(envelope);
  try {
    token.throwIfCancelled();
    const adapterCommandResult = await runHhDomCommand(envelope.payload, documentRef, envelope, token);
    return {
      bridgeJobId: envelope.bridgeJobId,
      sessionId: envelope.sessionId,
      correlationId: envelope.correlationId,
      commandId: envelope.commandId,
      target: "hh",
      status: "succeeded",
      startedAt,
      finishedAt: new Date().toISOString(),
      timeoutMs: envelope.timeoutMs,
      attempt: envelope.attempt,
      frameMetadata: envelope.frameMetadata,
      evidenceRefs: evidenceRefsFromAdapterResult(adapterCommandResult),
      adapterCommandResult,
      diagnostics: { pageAgentJob: "hh" },
    };
  } catch (error) {
    if (isBridgeJobCancelledError(error)) return cancelledResult(envelope, startedAt, error.reason);
    return {
      bridgeJobId: envelope.bridgeJobId,
      sessionId: envelope.sessionId,
      correlationId: envelope.correlationId,
      commandId: envelope.commandId,
      target: "hh",
      status: "failed",
      startedAt,
      finishedAt: new Date().toISOString(),
      timeoutMs: envelope.timeoutMs,
      attempt: envelope.attempt,
      frameMetadata: envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {
        pageAgentJob: "hh",
        failureReason: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

async function runHhDomCommand(command: HhCommand, documentRef: Document, envelope: BridgeJobEnvelope<HhCommand>, token: BridgeCancellationToken): Promise<NonNullable<BridgeJobResultRecord["adapterCommandResult"]>> {
  const evidenceRef = `hh_content_dom:${envelope.bridgeJobId}`;
  token.throwIfCancelled();
  if (command.commandId === HH_COMMAND_IDS.collectSearchPage || command.commandId === HH_COMMAND_IDS.collectSearchPagination) {
    const searchCommand = command as HhCollectSearchPageCommand | HhCollectSearchPaginationCommand;
    const hydration = await hydrateSearchResults(documentRef, token);
    token.throwIfCancelled();
    const observation = readHhSearchPage(documentRef, {
      sourceId: searchCommand.sourceId,
      sourceAttributionKey: searchCommand.sourceAttributionKey,
      normalizedPageUrl: searchCommand.url,
      observedAt: new Date().toISOString(),
      evidenceRef,
    });
    return {
      kind: "success",
      observation,
      diagnostics: diagnostics(command, [evidenceRef], hydrationNotes(hydration)),
    };
  }

  if (command.commandId === HH_COMMAND_IDS.scrapeVacancy) {
    const scrapeCommand = command as HhScrapeVacancyCommand;
    const observation = await readHhVacancyPageWithContacts(documentRef, {
      sourceId: scrapeCommand.vacancy.sourceId,
      observedAt: new Date().toISOString(),
    });
    return {
      kind: "success",
      observation,
      diagnostics: diagnostics(command, [evidenceRef]),
    };
  }

  if (command.commandId === HH_COMMAND_IDS.scanResumes) {
    const observation = readHhResumeInventory(documentRef);
    return {
      kind: "success",
      observation,
      diagnostics: diagnostics(command as HhScanResumesCommand, [evidenceRef, ...observation.evidenceRefs]),
    };
  }

  if (command.commandId === HH_COMMAND_IDS.raiseResume) {
    token.throwIfCancelled();
    const observation = await raiseHhResumes(documentRef, command as HhRaiseResumeCommand, token.throwIfCancelled);
    token.throwIfCancelled();
    return {
      kind: "success",
      observation,
      diagnostics: diagnostics(command as HhRaiseResumeCommand, [evidenceRef, ...observation.evidenceRefs]),
    };
  }

  if (command.commandId === HH_COMMAND_IDS.collectCandidateCrm) {
    token.throwIfCancelled();
    const observation = await collectHhCandidateCrm(documentRef, command as HhCollectCandidateCrmCommand);
    token.throwIfCancelled();
    return {
      kind: "success",
      observation,
      diagnostics: diagnostics(command as HhCollectCandidateCrmCommand, [evidenceRef]),
    };
  }

  if (command.commandId === HH_COMMAND_IDS.sendCandidateCrmReply) {
    token.throwIfCancelled();
    const observation = await sendHhCandidateCrmReply(documentRef, command as HhSendCandidateCrmReplyCommand, undefined, token.throwIfCancelled);
    token.throwIfCancelled();
    return {
      kind: "success",
      observation,
      diagnostics: diagnostics(command as HhSendCandidateCrmReplyCommand, [evidenceRef, ...observation.evidenceRefs]),
    };
  }

  if (command.commandId === HH_COMMAND_IDS.submitResponseAttempt) {
    const submitCommand = command as HhSubmitResponseAttemptCommand;
    token.throwIfCancelled();
    const observation = submitHhResponseAttempt(documentRef, submitCommand);
    return {
      kind: "success",
      observation,
      diagnostics: diagnostics(command, [evidenceRef, ...observation.evidenceRefs]),
    };
  }

  if (command.commandId === HH_COMMAND_IDS.confirmPostClickEvidence) {
    const confirmCommand = command as HhConfirmPostClickEvidenceCommand;
    token.throwIfCancelled();
    const observation = confirmHhPostClickEvidence(documentRef, confirmCommand.submitAttempt);
    return {
      kind: "success",
      observation,
      diagnostics: diagnostics(command, [evidenceRef, ...observation.selectorEvidenceRefs, ...observation.textEvidenceRefs]),
    };
  }

  if (command.commandId === HH_COMMAND_IDS.executeResponseFlow) {
    const responseCommand = command as HhExecuteResponseFlowCommand;
    token.throwIfCancelled();
    const observation = await executeHhResponseFlow(documentRef, responseCommand);
    token.throwIfCancelled();
    return {
      kind: "success",
      observation,
      diagnostics: diagnostics(command, [evidenceRef, ...observation.evidenceRefs]),
    };
  }

  if (command.commandId === HH_COMMAND_IDS.readNativeTest) {
    const readCommand = command as HhReadNativeTestCommand;
    const observation = readHhNativeTest(documentRef, readCommand.vacancyId);
    return {
      kind: "success",
      observation,
      diagnostics: diagnostics(command, [evidenceRef, ...observation.evidenceRefs]),
    };
  }

  if (command.commandId === HH_COMMAND_IDS.fillNativeTestAnswers) {
    const fillCommand = command as HhFillNativeTestAnswersCommand;
    token.throwIfCancelled();
    const observation = await fillHhNativeTestAnswers(documentRef, fillCommand);
    token.throwIfCancelled();
    return {
      kind: "success",
      observation,
      diagnostics: diagnostics(command, [evidenceRef, ...observation.evidenceRefs]),
    };
  }

  return {
    kind: "invalid_command",
    reason: "hh_content_bridge_command_not_supported",
    diagnostics: diagnostics(command, [evidenceRef]),
  };
}

function createCancellationToken(envelope: BridgeJobEnvelope<HhCommand>): BridgeCancellationToken {
  return {
    isCancelled: () => isEnvelopeCancelled(envelope),
    throwIfCancelled: () => {
      if (isEnvelopeCancelled(envelope)) throw new BridgeJobCancelledError("user_control_cancelled_bridge_job");
    },
  };
}

function isEnvelopeCancelled(envelope: BridgeJobEnvelope<HhCommand>): boolean {
  return Boolean(envelope.cancellation.cancelledAt);
}

function cancelledResult(envelope: BridgeJobEnvelope<HhCommand>, startedAt: string, reason: string): BridgeJobResultRecord {
  return {
    bridgeJobId: envelope.bridgeJobId,
    sessionId: envelope.sessionId,
    correlationId: envelope.correlationId,
    commandId: envelope.commandId,
    target: "hh",
    status: "cancelled",
    startedAt,
    finishedAt: new Date().toISOString(),
    timeoutMs: envelope.timeoutMs,
    attempt: envelope.attempt,
    frameMetadata: envelope.frameMetadata,
    evidenceRefs: [],
    diagnostics: { pageAgentJob: "hh", failureReason: reason, controlEpoch: envelope.controlEpoch },
  };
}

function isBridgeJobCancelledError(error: unknown): error is BridgeJobCancelledError {
  return error instanceof BridgeJobCancelledError;
}

function evidenceRefsFromAdapterResult(result: NonNullable<BridgeJobResultRecord["adapterCommandResult"]>): string[] {
  if ("diagnostics" in result) return result.diagnostics.evidenceRefs ?? [];
  if ("confidenceEvidence" in result) return result.confidenceEvidence.evidenceRefs ?? [];
  return [];
}

function diagnostics(command: HhCommand, evidenceRefs: string[], notes: string[] = []) {
  return {
    operationId: command.operationId,
    commandId: command.commandId,
    confidence: "high" as const,
    evidenceRefs,
    notes,
  };
}

type HydrationDiagnostics = {
  startedCount: number;
  finalCount: number;
  maxCount: number;
  iterations: number;
  reachedBottom: boolean;
  stableRounds: number;
  scrollTop: number;
  scrollHeight: number;
  bottomDistance: number;
  mutationCount: number;
  elapsedMs: number;
  mode: "scrolled" | "empty_or_blocked" | "no_scroll_environment";
};

async function hydrateSearchResults(documentRef: Document, token: BridgeCancellationToken): Promise<HydrationDiagnostics> {
  const startedAt = Date.now();
  const win = documentRef.defaultView ?? (typeof window !== "undefined" ? window : undefined);
  const scrollingElement = documentRef.scrollingElement ?? documentRef.documentElement ?? documentRef.body;
  const viewportHeight = Math.max(1, Math.floor(win?.innerHeight ?? 800));
  const stepPx = Math.max(650, Math.floor(viewportHeight * 0.85));
  const delayMs = 450;
  const stableRoundsTarget = 4;
  const finalIdleMs = 250;
  const timeoutMs = 35000;

  if (!win || !scrollingElement || !canScroll(scrollingElement)) {
    return {
      startedCount: countSearchLinks(documentRef),
      finalCount: countSearchLinks(documentRef),
      maxCount: countSearchLinks(documentRef),
      iterations: 0,
      reachedBottom: true,
      stableRounds: 0,
      scrollTop: scrollTop(scrollingElement),
      scrollHeight: scrollHeight(scrollingElement),
      bottomDistance: 0,
      mutationCount: 0,
      elapsedMs: Date.now() - startedAt,
      mode: "no_scroll_environment",
    };
  }

  token.throwIfCancelled();
  await scrollTo(scrollingElement, 0);
  token.throwIfCancelled();
  await waitForSearchReady(documentRef, timeoutMs, token);

  const initialCount = countSearchLinks(documentRef);
  if (isReliableEmptyOrBlockedSearch(documentRef)) {
    return {
      startedCount: initialCount,
      finalCount: initialCount,
      maxCount: initialCount,
      iterations: 0,
      reachedBottom: true,
      stableRounds: 0,
      scrollTop: scrollTop(scrollingElement),
      scrollHeight: scrollHeight(scrollingElement),
      bottomDistance: bottomDistance(scrollingElement, viewportHeight),
      mutationCount: 0,
      elapsedMs: Date.now() - startedAt,
      mode: "empty_or_blocked",
    };
  }

  let iterations = 0;
  let stableRounds = 0;
  let maxCount = initialCount;
  let lastCount = initialCount;
  let reachedBottom = false;

  while (Date.now() - startedAt < timeoutMs) {
    token.throwIfCancelled();
    iterations += 1;
    await scrollBy(scrollingElement, stepPx);
    token.throwIfCancelled();
    await sleep(delayMs);
    token.throwIfCancelled();

    const currentCount = countSearchLinks(documentRef);
    maxCount = Math.max(maxCount, currentCount);
    reachedBottom = bottomDistance(scrollingElement, viewportHeight) <= Math.max(24, Math.floor(viewportHeight * 0.08));
    if (currentCount > lastCount) {
      lastCount = currentCount;
      stableRounds = 0;
      continue;
    }
    stableRounds += 1;
    if (reachedBottom && stableRounds >= stableRoundsTarget) break;
  }

  token.throwIfCancelled();
  await sleep(finalIdleMs);
  token.throwIfCancelled();

  return {
    startedCount: initialCount,
    finalCount: countSearchLinks(documentRef),
    maxCount,
    iterations,
    reachedBottom,
    stableRounds,
    scrollTop: scrollTop(scrollingElement),
    scrollHeight: scrollHeight(scrollingElement),
    bottomDistance: bottomDistance(scrollingElement, viewportHeight),
    mutationCount: 0,
    elapsedMs: Date.now() - startedAt,
    mode: "scrolled",
  };
}

async function waitForSearchReady(documentRef: Document, timeoutMs: number, token: BridgeCancellationToken): Promise<void> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    token.throwIfCancelled();
    if (countSearchLinks(documentRef) > 0 || isReliableEmptyOrBlockedSearch(documentRef)) return;
    await sleep(250);
  }
}

function countSearchLinks(documentRef: Document): number {
  return countHhSearchHydrationLinks(documentRef);
}

function isReliableEmptyOrBlockedSearch(documentRef: Document): boolean {
  return isHhReliableEmptyOrBlockedSearch(documentRef);
}

function hydrationNotes(hydration: HydrationDiagnostics): string[] {
  return [
    `search_hydration:${hydration.mode}`,
    `search_hydration_counts:${hydration.startedCount}->${hydration.finalCount},max=${hydration.maxCount}`,
    `search_hydration_scroll:top=${hydration.scrollTop},height=${hydration.scrollHeight},bottom=${hydration.bottomDistance}`,
    `search_hydration_stability:iterations=${hydration.iterations},stable=${hydration.stableRounds},mutations=${hydration.mutationCount},reachedBottom=${hydration.reachedBottom}`,
  ];
}

function canScroll(element: Element): boolean {
  const target = element as Element & { scrollTo?: unknown; scrollBy?: unknown };
  return typeof target.scrollTo === "function" || typeof target.scrollBy === "function";
}

async function scrollTo(element: Element, top: number): Promise<void> {
  const target = element as Element & { scrollTo?: (options: { top: number; behavior: "auto" }) => void; scrollTop?: number };
  if (typeof target.scrollTo === "function") target.scrollTo({ top, behavior: "auto" });
  else target.scrollTop = top;
}

async function scrollBy(element: Element, top: number): Promise<void> {
  const target = element as Element & { scrollBy?: (options: { top: number; behavior: "auto" }) => void; scrollTop?: number };
  if (typeof target.scrollBy === "function") target.scrollBy({ top, behavior: "auto" });
  else target.scrollTop = (target.scrollTop ?? 0) + top;
}

function scrollTop(element: Element | null): number {
  return Number((element as { scrollTop?: number } | null)?.scrollTop ?? 0);
}

function scrollHeight(element: Element | null): number {
  return Number((element as { scrollHeight?: number } | null)?.scrollHeight ?? 0);
}

function bottomDistance(element: Element, viewportHeight: number): number {
  return Math.max(0, scrollHeight(element) - (scrollTop(element) + viewportHeight));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
