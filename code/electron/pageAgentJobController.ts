import type { WebContents } from "electron";
import { isDeepSeekBrowserUrl } from "../src/adapters/deepseek/browser-surface/deepSeekBrowserSurface";
import { DEEPSEEK_COMMAND_IDS } from "../src/adapters/deepseek/contracts/deepseekCommandIds";
import { isHhBrowserUrl } from "../src/adapters/hh/browser-surface/hhBrowserSurface";
import { isGoogleFormsBrowserUrl } from "../src/adapters/google-forms/googleFormsPage";
import type { BridgeJobEnvelope } from "../src/runtime/contracts/BridgeJobEnvelope";
import type { BridgeJobResultRecord } from "../src/runtime/contracts/BridgeJobResultRecord";
import {
  PAGE_AGENT_IPC,
  PAGE_AGENT_PROTOCOL_VERSION,
  createPageAgentCancellationRequest,
  pageAgentResponseMatchesRequest,
  parsePageAgentRequest,
  parsePageAgentResponse,
  type PageAgentCancellationReason,
  type PageAgentRequest,
  type PageAgentTarget,
} from "../src/desktop/pageAgentProtocol";

type PendingPageAgentJob = {
  webContentsId: number;
  request: PageAgentRequest;
  cancel: (reason: PageAgentCancellationReason) => void;
  resolve: (result: BridgeJobResultRecord) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
  cleanup: () => void;
};

type PendingBridgePreparation = {
  envelope: BridgeJobEnvelope;
  cancel: (reason: PageAgentCancellationReason) => void;
  fail: (error: Error) => void;
  webContentsId: () => number | null;
  timeout: ReturnType<typeof setTimeout>;
};

export type BridgePreparation = {
  finish: () => void;
  isFinished: () => boolean;
  waitFor: <T>(operation: Promise<T>) => Promise<T>;
};

export class PageAgentJobController {
  readonly #jobs = new Map<string, PendingPageAgentJob>();
  readonly #preparations = new Map<string, PendingBridgePreparation>();
  readonly #controlFences = new Map<string, { controlEpoch: number; reason: "pause_session" | "restart_session" }>();

  assertCanStart(envelope: BridgeJobEnvelope): void {
    const fence = this.#controlFences.get(envelope.sessionId);
    if (fence && envelope.controlEpoch !== undefined && envelope.controlEpoch < fence.controlEpoch) throw new Error(`page_agent_${fence.reason}`);
  }

  prepare(
    envelope: BridgeJobEnvelope,
    webContentsId: () => number | null,
    stopCurrentLoad: () => void,
  ): BridgePreparation {
    let finished = false;
    let rejectPreparation!: (error: Error) => void;
    const cancelled = new Promise<never>((_, reject) => { rejectPreparation = reject; });
    const fail = (error: Error) => {
      if (finished) return;
      finished = true;
      stopCurrentLoad();
      rejectPreparation(error);
    };
    const cancel = (reason: PageAgentCancellationReason) => fail(new Error(reason.startsWith("page_agent_") ? reason : `page_agent_${reason}`));
    const timeout = setTimeout(() => cancel("page_agent_timeout"), Math.max(1, envelope.timeoutMs));
    const pending = { envelope, cancel, fail, webContentsId, timeout };
    this.#preparations.set(envelope.bridgeJobId, pending);

    return {
      finish: () => {
        if (!finished) finished = true;
        clearTimeout(timeout);
        if (this.#preparations.get(envelope.bridgeJobId) === pending) this.#preparations.delete(envelope.bridgeJobId);
      },
      isFinished: () => finished,
      waitFor: <T>(operation: Promise<T>) => Promise.race([operation, cancelled]),
    };
  }

  send(webContents: WebContents, target: PageAgentTarget, envelope: BridgeJobEnvelope): Promise<BridgeJobResultRecord> {
    const request = parsePageAgentRequest({ version: PAGE_AGENT_PROTOCOL_VERSION, target, envelope });
    const deadline = Date.now() + envelope.timeoutMs;
    if (this.#jobs.has(envelope.bridgeJobId)) throw new Error("page_agent_job_duplicate");
    return new Promise((resolve, reject) => {
      let recoverAfterNavigation = false;
      let recoveryRequest: PageAgentRequest | null = null;
      const onDidStartNavigation = (details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
        if (!details.isMainFrame || details.isSameDocument || !isPageAgentTargetUrl(target, details.url)) return;
        recoveryRequest = deepSeekNavigationRecoveryRequest(request, Math.max(1, deadline - Date.now()));
        recoverAfterNavigation = recoveryRequest !== null;
      };
      const onDidFinishLoad = () => {
        if (!recoverAfterNavigation || !recoveryRequest || !this.#jobs.has(envelope.bridgeJobId) || webContents.isDestroyed()) return;
        recoverAfterNavigation = false;
        try {
          webContents.send(PAGE_AGENT_IPC.request, recoveryRequest);
        } catch {
          // A later navigation may recreate the renderer before the outer deadline.
        }
      };
      const cleanup = () => {
        webContents.removeListener("did-start-navigation", onDidStartNavigation);
        webContents.removeListener("did-finish-load", onDidFinishLoad);
      };
      webContents.on("did-start-navigation", onDidStartNavigation);
      webContents.on("did-finish-load", onDidFinishLoad);
      const cancel = (reason: PageAgentCancellationReason) => {
        try {
          if (!webContents.isDestroyed()) webContents.send(PAGE_AGENT_IPC.cancel, createPageAgentCancellationRequest(request, reason));
        } catch {
          // Local rejection remains authoritative if the renderer vanished first.
        }
      };
      const timeout = setTimeout(() => {
        const pending = this.#takeJob(envelope.bridgeJobId);
        if (!pending) return;
        pending.cancel("page_agent_timeout");
        pending.reject(new Error("page_agent_timeout"));
      }, Math.max(1, envelope.timeoutMs));
      this.#jobs.set(envelope.bridgeJobId, { webContentsId: webContents.id, request, cancel, resolve, reject, timeout, cleanup });
      try {
        webContents.send(PAGE_AGENT_IPC.request, request);
      } catch {
        this.#takeJob(envelope.bridgeJobId);
        reject(new Error("page_agent_send_failed"));
      }
    });
  }

  acceptResponse(senderId: number, value: unknown): void {
    let response;
    try {
      response = parsePageAgentResponse(value);
    } catch {
      return;
    }
    if (!response.bridgeJobId) return;
    const candidate = this.#jobs.get(response.bridgeJobId);
    if (!candidate || candidate.webContentsId !== senderId) return;
    const pending = this.#takeJob(response.bridgeJobId)!;
    if (!pageAgentResponseMatchesRequest(response, pending.request)) {
      pending.cancel("page_agent_response_mismatch");
      pending.reject(new Error("page_agent_response_mismatch"));
      return;
    }
    if (response.ok) pending.resolve(response.result);
    else pending.reject(new Error(`page_agent_${response.errorCode}`));
  }

  cancelSession(input: {
    sessionId: string;
    controlEpoch: number;
    cancellationKeys?: string[];
    reason: "pause_session" | "restart_session";
  }): void {
    if (input.controlEpoch < Number.MAX_SAFE_INTEGER) {
      const previous = this.#controlFences.get(input.sessionId);
      if (!previous || input.controlEpoch > previous.controlEpoch) this.#controlFences.set(input.sessionId, { controlEpoch: input.controlEpoch, reason: input.reason });
    }
    const keys = new Set(input.cancellationKeys ?? []);
    this.#cancelMatching((envelope) => {
      const keyMatched = keys.has(envelope.bridgeJobId)
        || Boolean(envelope.cancellation.cancellationKey && keys.has(envelope.cancellation.cancellationKey));
      const epochMatched = envelope.sessionId === input.sessionId
        && (envelope.controlEpoch === undefined || envelope.controlEpoch < input.controlEpoch);
      return keyMatched || epochMatched;
    }, input.reason);
  }

  cancelAll(reason: PageAgentCancellationReason): void {
    this.#cancelMatching(() => true, reason);
  }

  cancelForContents(webContentsId: number, reason: PageAgentCancellationReason): void {
    this.#cancelMatching((_envelope, pendingContentsId) => pendingContentsId === webContentsId, reason);
  }

  failForContents(webContentsId: number, code: string): void {
    for (const [bridgeJobId, pending] of this.#preparations) {
      if (pending.webContentsId() !== webContentsId) continue;
      this.#preparations.delete(bridgeJobId);
      clearTimeout(pending.timeout);
      pending.fail(new Error(code));
    }
    for (const [bridgeJobId, pending] of this.#jobs) {
      if (pending.webContentsId !== webContentsId) continue;
      this.#takeJob(bridgeJobId);
      pending.reject(new Error(code));
    }
  }

  dispose(): void {
    this.cancelAll("page_agent_disposed");
  }

  #cancelMatching(
    matches: (envelope: BridgeJobEnvelope, webContentsId: number | null) => boolean,
    reason: PageAgentCancellationReason,
  ): void {
    for (const [bridgeJobId, pending] of this.#preparations) {
      if (!matches(pending.envelope, pending.webContentsId())) continue;
      this.#preparations.delete(bridgeJobId);
      clearTimeout(pending.timeout);
      pending.cancel(reason);
    }
    for (const [bridgeJobId, pending] of this.#jobs) {
      if (!matches(pending.request.envelope, pending.webContentsId)) continue;
      this.#takeJob(bridgeJobId);
      pending.cancel(reason);
      pending.reject(new Error(reason.startsWith("page_agent_") ? reason : `page_agent_${reason}`));
    }
  }

  #takeJob(bridgeJobId: string): PendingPageAgentJob | null {
    const pending = this.#jobs.get(bridgeJobId);
    if (!pending) return null;
    this.#jobs.delete(bridgeJobId);
    clearTimeout(pending.timeout);
    pending.cleanup();
    return pending;
  }
}

function deepSeekNavigationRecoveryRequest(request: PageAgentRequest, remainingTimeoutMs: number): PageAgentRequest | null {
  if (request.target !== "deepseek") return null;
  const command = request.envelope.payload;
  if (command.commandId !== DEEPSEEK_COMMAND_IDS.createFreshChat
    && command.commandId !== DEEPSEEK_COMMAND_IDS.resetWithFreshChat
    && command.commandId !== DEEPSEEK_COMMAND_IDS.submitPrompt) return null;
  return {
    ...request,
    envelope: {
      ...request.envelope,
      payload: {
        ...command,
        timeoutMs: remainingTimeoutMs,
        ...(command.commandId === DEEPSEEK_COMMAND_IDS.submitPrompt ? { resumeWaitingOnly: true } : {}),
      },
    },
  };
}

function isPageAgentTargetUrl(target: PageAgentTarget, url: string): boolean {
  return target === "hh" ? isHhBrowserUrl(url) : target === "deepseek" ? isDeepSeekBrowserUrl(url) : isGoogleFormsBrowserUrl(url);
}
