import { app, BrowserWindow, type Session } from "electron";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AccountSpaceRegistry } from "./accountSpaceRegistry";
import { BrowserHost } from "./browserHost";
import { HH_COMMAND_IDS } from "../src/adapters/hh/contracts/hhCommandIds";
import { DEEPSEEK_COMMAND_IDS } from "../src/adapters/deepseek/contracts/deepseekCommandIds";
import type { HhCollectSearchPageCommand } from "../src/adapters/hh/contracts/hhCommands";
import type { DeepSeekRunStageCommand } from "../src/adapters/deepseek/contracts/deepseekCommands";
import type { BridgeJobEnvelope } from "../src/runtime/contracts/BridgeJobEnvelope";

const outputPath = process.env.NN_ELECTRON_HOST_SMOKE_OUTPUT;
if (!outputPath) throw new Error("NN_ELECTRON_HOST_SMOKE_OUTPUT is required");

const smokeRoot = mkdtempSync(join(tmpdir(), "nn-electron-host-smoke-"));
app.setPath("userData", smokeRoot);

app.whenReady().then(run).then(
  (result) => finish(result, 0),
  (error: unknown) => finish({
    schemaVersion: 1,
    targetProfile: "electron_desktop",
    passed: false,
    createdAt: new Date().toISOString(),
    error: error instanceof Error ? error.message : String(error),
  }, 1),
);

async function run() {
  const moduleDirectory = fileURLToPath(new URL(".", import.meta.url));
  const pageAgentPreloadPath = resolve(moduleDirectory, "../../dist-electron/page-agent/pageAgent.cjs");
  const registry = new AccountSpaceRegistry(join(smokeRoot, "account-spaces.v1.json"));
  const window = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } });
  const configuredSessions = new Set<Session>();
  const host = new BrowserHost(window, registry, () => undefined, () => undefined, pageAgentPreloadPath, {
    onSessionConfigured: (persistentSession) => {
      configuredSessions.add(persistentSession);
      persistentSession.protocol.handle("https", (request) => fixtureResponse(request.url));
    },
  });

  try {
    await host.initialize();
    await host.createSpace({ kind: "hh", label: "Electron host smoke HH" });
    const hhSpaceId = host.focus().hhSpaceId;
    if (!hhSpaceId) throw new Error("hh_space_not_bound");
    const hhPage = await host.getBoundPage("hh", hhSpaceId);

    const first = await host.runBridge("hh", HH_URL, hhEnvelope("bridge_electron_collect_1", hhPage.tabId), "smoke-owner", hhSpaceId);
    const second = await host.runBridge("hh", HH_URL, hhEnvelope("bridge_electron_collect_2", hhPage.tabId), "smoke-owner", hhSpaceId);
    const firstObservation = successfulObservation(first);
    const secondObservation = successfulObservation(second);
    if (!Array.isArray(firstObservation.candidates) || !firstObservation.candidates.some((candidate) => candidate && typeof candidate === "object" && (candidate as { vacancyId?: unknown }).vacancyId === "424242")) {
      throw new Error("electron_page_agent_collect_result_missing");
    }
    if (first.frameMetadata?.tabId !== second.frameMetadata?.tabId) throw new Error("electron_owner_lease_not_reused");
    if (!Array.isArray(secondObservation.candidates)) throw new Error("electron_second_collect_result_invalid");
    host.releaseBridgeOwner("hh", "smoke-owner", hhSpaceId);

    await host.createSpace({ kind: "deepseek", label: "Electron host smoke DeepSeek" });
    const deepSeekSpaceId = host.focus().deepseekSpaceId;
    if (!deepSeekSpaceId) throw new Error("deepseek_space_not_bound");
    const deepSeekPage = await host.getBoundPage("deepseek", deepSeekSpaceId);
    const pending = host.runBridge("deepseek", DEEPSEEK_URL, deepSeekEnvelope(deepSeekPage.tabId), "cancel-owner", deepSeekSpaceId);
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
    await host.cancelPageAgentJobs({ sessionId: SMOKE_SESSION_ID, controlEpoch: 2, reason: "pause_session" });
    const cancellation = await pending.then(() => "resolved", (error: unknown) => error instanceof Error ? error.message : String(error));
    if (cancellation !== "page_agent_pause_session") throw new Error(`electron_cancel_not_propagated:${cancellation}`);

    return {
      schemaVersion: 1,
      targetProfile: "electron_desktop",
      passed: true,
      createdAt: new Date().toISOString(),
      electronVersion: process.versions.electron,
      chromiumVersion: process.versions.chrome,
      checks: {
        actualElectronProcess: Boolean(process.versions.electron),
        strictPageAgentRoundTrip: true,
        ownedWebContentsReused: true,
        cancellationPropagated: true,
        isolatedExecutionWorld: first.frameMetadata?.executionWorld === "isolated",
      },
    };
  } finally {
    host.dispose();
    for (const persistentSession of configuredSessions) persistentSession.protocol.unhandle("https");
    if (!window.isDestroyed()) window.destroy();
  }
}

function fixtureResponse(url: string): Response {
  const host = new URL(url).hostname;
  const html = host === "chat.deepseek.com" ? DEEPSEEK_HTML : host === "hh.ru" || host.endsWith(".hh.ru") ? HH_HTML : "<title>Blocked</title>";
  return new Response(html, { status: host === "chat.deepseek.com" || host === "hh.ru" || host.endsWith(".hh.ru") ? 200 : 404, headers: { "content-type": "text/html; charset=utf-8" } });
}

function hhEnvelope(bridgeJobId: string, tabId: number): BridgeJobEnvelope<HhCollectSearchPageCommand> {
  const payload: HhCollectSearchPageCommand = {
    commandId: HH_COMMAND_IDS.collectSearchPage,
    operationId: `${bridgeJobId}_operation`,
    sessionId: SMOKE_SESSION_ID,
    correlationId: `${bridgeJobId}_correlation`,
    controlEpoch: 1,
    sourceId: "electron-host-smoke",
    sourceAttributionKey: "electron-host-smoke:search",
    url: HH_URL,
  };
  return envelope(bridgeJobId, tabId, payload, HH_URL, 10_000);
}

function deepSeekEnvelope(tabId: number): BridgeJobEnvelope<DeepSeekRunStageCommand> {
  const payload: DeepSeekRunStageCommand = {
    commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
    operationId: "electron_host_smoke_deepseek_operation",
    sessionId: SMOKE_SESSION_ID,
    correlationId: "electron_host_smoke_deepseek_correlation",
    controlEpoch: 1,
    aiTaskId: "electron_host_smoke_ai_task",
    stage: "stage1_route_fit_capsule",
    promptText: "Electron host cancellation smoke",
    promptHash: "electron_host_smoke_prompt_hash",
    timeoutMs: 20_000,
    attemptNumber: 1,
    preSubmitAssistantCount: 0,
  };
  return envelope("bridge_electron_deepseek_cancel", tabId, payload, DEEPSEEK_URL, 20_000);
}

function envelope<T extends HhCollectSearchPageCommand | DeepSeekRunStageCommand>(bridgeJobId: string, tabId: number, payload: T, url: string, timeoutMs: number): BridgeJobEnvelope<T> {
  return {
    bridgeJobId,
    sessionId: payload.sessionId,
    correlationId: payload.correlationId,
    controlEpoch: payload.controlEpoch,
    commandId: payload.commandId,
    tabId,
    executionWorld: "isolated",
    frameMetadata: { tabId, executionWorld: "isolated", url },
    timeoutMs,
    cancellation: { cancellationKey: payload.operationId },
    attempt: 1,
    diagnostics: { target: new URL(url).hostname },
    payload,
    createdAt: new Date().toISOString(),
  };
}

function successfulObservation(result: { status: string; adapterCommandResult?: unknown }): Record<string, unknown> {
  if (result.status !== "succeeded" || !result.adapterCommandResult || typeof result.adapterCommandResult !== "object") throw new Error("electron_page_agent_result_failed");
  const adapter = result.adapterCommandResult as { kind?: unknown; observation?: unknown };
  if (adapter.kind !== "success" || !adapter.observation || typeof adapter.observation !== "object") throw new Error("electron_page_agent_adapter_result_invalid");
  return adapter.observation as Record<string, unknown>;
}

function finish(result: Record<string, unknown>, exitCode: number): void {
  writeFileSync(outputPath!, `${JSON.stringify(result, null, 2)}\n`, "utf8");
  app.exit(exitCode);
}

const SMOKE_SESSION_ID = "session_electron_host_smoke";
const HH_URL = "https://hh.ru/search/vacancy?text=electron-host-smoke";
const DEEPSEEK_URL = "https://chat.deepseek.com/";
const HH_HTML = `<!doctype html><html><head><title>HH Electron smoke</title><link rel="canonical" href="${HH_URL}"></head><body><main><div data-qa="vacancy-serp__vacancy"><a data-qa="serp-item__title" href="https://hh.ru/vacancy/424242">Electron Host Engineer</a><a data-qa="vacancy-serp__vacancy-employer" href="https://hh.ru/employer/7">NN</a><a data-qa="vacancy-serp__vacancy_response" href="https://hh.ru/applicant/vacancy_response?vacancyId=424242">Откликнуться</a></div></main></body></html>`;
const DEEPSEEK_HTML = `<!doctype html><html><head><title>DeepSeek Electron smoke</title></head><body><main><div><div><textarea placeholder="Message DeepSeek"></textarea></div></div></main></body></html>`;
