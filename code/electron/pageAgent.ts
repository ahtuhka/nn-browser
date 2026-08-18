import { contextBridge, ipcRenderer } from "electron";
import { isDeepSeekBrowserUrl } from "../src/adapters/deepseek/browser-surface/deepSeekBrowserSurface";
import { isHhBrowserUrl } from "../src/adapters/hh/browser-surface/hhBrowserSurface";
import { isGoogleFormsBrowserUrl } from "../src/adapters/google-forms/googleFormsPage";
import { runDeepSeekContentBridgeJob } from "../src/page-agent/jobs/runDeepSeekPageAgentJob";
import { runGoogleFormsContentBridgeJob } from "../src/page-agent/jobs/runGoogleFormsPageAgentJob";
import { runHhContentBridgeJob } from "../src/page-agent/jobs/runHhPageAgentJob";
import {
  PAGE_AGENT_ERROR_CODES,
  PAGE_AGENT_IPC,
  createPageAgentFailureResponse,
  createPageAgentSuccessResponse,
  parsePageAgentCancellationRequest,
  parsePageAgentRequest,
  type PageAgentRequest,
  type PageAgentResponse,
  type PageAgentTarget,
} from "../src/desktop/pageAgentProtocol";
import { suppressAutomaticPasskeyMediation } from "./passkeyMediation";

contextBridge.executeInMainWorld({ func: suppressAutomaticPasskeyMediation });

const inFlightBridgeJobs = new Map<string, PageAgentRequest>();

ipcRenderer.on(PAGE_AGENT_IPC.request, (_event, value: unknown) => {
  let request: PageAgentRequest;
  try {
    request = parsePageAgentRequest(value);
  } catch {
    sendResponse(createPageAgentFailureResponse(PAGE_AGENT_ERROR_CODES.invalidRequest));
    return;
  }

  const bridgeJobId = request.envelope.bridgeJobId;
  if (!pageMatchesTarget(request.target)) {
    sendResponse(createPageAgentFailureResponse(PAGE_AGENT_ERROR_CODES.targetMismatch, request.target, bridgeJobId));
    return;
  }
  if (inFlightBridgeJobs.has(bridgeJobId)) {
    sendResponse(createPageAgentFailureResponse(PAGE_AGENT_ERROR_CODES.duplicateJob, request.target, bridgeJobId));
    return;
  }

  inFlightBridgeJobs.set(bridgeJobId, request);
  void execute(request)
    .then((result) => sendResponse(createPageAgentSuccessResponse(request.target, result)))
    .catch(() => sendResponse(createPageAgentFailureResponse(PAGE_AGENT_ERROR_CODES.executionFailed, request.target, bridgeJobId)))
    .finally(() => inFlightBridgeJobs.delete(bridgeJobId));
});

ipcRenderer.on(PAGE_AGENT_IPC.cancel, (_event, value: unknown) => {
  let cancellation;
  try {
    cancellation = parsePageAgentCancellationRequest(value);
  } catch {
    return;
  }
  const request = inFlightBridgeJobs.get(cancellation.bridgeJobId);
  if (!request || request.target !== cancellation.target) return;
  request.envelope.cancellation.cancelledAt = cancellation.cancelledAt;
  request.envelope.cancellation.cancellationReason = cancellation.cancellationReason;
});

async function execute(request: PageAgentRequest) {
  if (request.target === "hh") return runHhContentBridgeJob(request.envelope, document);
  if (request.target === "deepseek") return runDeepSeekContentBridgeJob(request.envelope, document);
  return runGoogleFormsContentBridgeJob(request.envelope, document);
}

function pageMatchesTarget(target: PageAgentTarget): boolean {
  const url = globalThis.location?.href;
  if (!url || !isHttpsUrl(url)) return false;
  return target === "hh" ? isHhBrowserUrl(url) : target === "deepseek" ? isDeepSeekBrowserUrl(url) : isGoogleFormsBrowserUrl(url);
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function sendResponse(response: PageAgentResponse): void {
  ipcRenderer.send(PAGE_AGENT_IPC.response, response);
}
