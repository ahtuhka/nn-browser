import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const port = Number(process.argv[2] ?? 9222);
const timeoutMs = Number(process.argv[3] ?? 15 * 60_000);
const triggerSummary = process.argv.includes("--summary");
const outputPath = resolve(
  "artifacts",
  "qa",
  `candidate-crm-hidden-refresh-${new Date().toISOString().replace(/[:.]/gu, "-")}.json`,
);
const browserErrorLogPath = resolve(process.env.APPDATA ?? resolve(homedir(), "AppData", "Roaming"), "nn-runtime", "logs", "browser-errors.log");
const SAFE_RUNTIME_STATUSES = new Set(["planned", "start_blocked", "restarted_by_user", "done", "done_with_unresolved_items"]);

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.nextId = 0;
    this.pending = new Map();
  }

  async open() {
    await new Promise((resolveOpen, rejectOpen) => {
      this.ws.onopen = resolveOpen;
      this.ws.onerror = rejectOpen;
      this.ws.onmessage = ({ data }) => {
        const message = JSON.parse(String(data));
        if (!message.id || !this.pending.has(message.id)) return;
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(`${message.error.code}:${message.error.message}`));
        else pending.resolve(message.result ?? {});
      };
      this.ws.onclose = () => {
        for (const pending of this.pending.values()) pending.reject(new Error("cdp_closed"));
        this.pending.clear();
      };
    });
  }

  send(method, params = {}) {
    return new Promise((resolveSend, rejectSend) => {
      const id = ++this.nextId;
      this.pending.set(id, { resolve: resolveSend, reject: rejectSend });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    this.ws.close();
  }
}

async function targets() {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`);
  if (!response.ok) throw new Error(`cdp_target_list_${response.status}`);
  return response.json();
}

async function evaluate(client, expression) {
  const result = await client.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text ?? "runtime_evaluate_failed");
  return result.result?.value;
}

function desktopValue(result) {
  if (!result || typeof result !== "object") throw new Error("desktop_result_missing");
  if (!result.ok) throw new Error(result.error?.code ?? "desktop_result_failed");
  return result.value;
}

function compactCrm(snapshot) {
  const crm = snapshot?.crm ?? {};
  const progress = snapshot?.collection?.progress;
  return {
    at: new Date().toISOString(),
    collection: {
      status: snapshot?.collection?.status ?? null,
      runKind: snapshot?.collection?.currentRunKind ?? null,
      blockedReason: snapshot?.collection?.blockedReason ?? null,
      lastStartedAt: snapshot?.collection?.lastStartedAt ?? null,
      lastFinishedAt: snapshot?.collection?.lastFinishedAt ?? null,
      runId: progress?.runId ?? null,
      stage: progress?.stage ?? null,
      completedUnits: progress?.completedUnits ?? null,
      totalUnits: progress?.totalUnits ?? null,
      observedEntities: progress?.observedEntities ?? null,
      errorCount: progress?.errorCount ?? null,
    },
    summary: {
      source: snapshot?.summary?.source ?? null,
      state: snapshot?.summaryGeneration?.state ?? null,
      reason: snapshot?.summaryGeneration?.reason ?? null,
      inputHashSuffix: typeof snapshot?.summaryGeneration?.inputHash === "string"
        ? snapshot.summaryGeneration.inputHash.slice(-12)
        : null,
      lastAttemptAt: snapshot?.summaryGeneration?.lastAttemptAt ?? null,
      generatedAt: snapshot?.summaryGeneration?.generatedAt ?? null,
    },
    crm: {
      sourceUpdatedAt: crm.sourceUpdatedAt ?? null,
      lastCollectionAt: crm.lastCollectionAt ?? null,
      sourceCompleteness: crm.sourceCompleteness ?? null,
      freshness: crm.freshness ?? null,
      totals: crm.totals ?? null,
      sourceErrors: Array.isArray(crm.sourceErrors) ? crm.sourceErrors.slice(0, 20) : [],
      sourceOutcomes: Array.isArray(crm.sourceOutcomes) ? crm.sourceOutcomes.map((outcome) => ({
        accountSpaceId: outcome.accountSpaceId ?? null,
        surface: outcome.surface ?? null,
        status: outcome.status ?? null,
        failureKind: outcome.failureKind ?? null,
        attempts: outcome.attempts ?? null,
        observedRows: outcome.observedRows ?? null,
        durableEntities: outcome.durableEntities ?? null,
        providerTotal: outcome.providerTotal ?? null,
        providerPageCount: outcome.providerPageCount ?? null,
        diagnosticCodes: Array.isArray(outcome.diagnostics) ? outcome.diagnostics.slice(0, 20) : [],
      })).sort((left, right) => String(left.accountSpaceId).localeCompare(String(right.accountSpaceId)) || String(left.surface).localeCompare(String(right.surface))) : [],
    },
    autopilot: {
      enabled: snapshot?.autopilot?.enabled ?? null,
      armed: snapshot?.autopilot?.armed ?? null,
      running: snapshot?.autopilot?.running ?? null,
      currentTaskId: snapshot?.autopilot?.currentTaskId ?? null,
      currentAgendaTaskId: snapshot?.autopilot?.agenda?.current?.taskId ?? null,
      runEventIds: Array.isArray(snapshot?.autopilot?.runEvents)
        ? snapshot.autopilot.runEvents.map((event) => event.eventId).sort()
        : [],
      receipts: Array.isArray(snapshot?.autopilot?.actionReceipts)
        ? snapshot.autopilot.actionReceipts.map((receipt) => ({
            receiptId: receipt.receiptId,
            workItemId: receipt.workItemId,
            provider: receipt.provider,
            operationId: receipt.operationId,
            commandId: receipt.commandId,
            status: receipt.status,
            settledAt: receipt.settledAt ?? null,
            confirmationKind: receipt.confirmationKind ?? null,
            providerResultId: receipt.providerResultId ?? null,
          })).sort((left, right) => left.receiptId.localeCompare(right.receiptId))
        : [],
    },
  };
}

function compactDesktop(snapshot) {
  return {
    at: new Date().toISOString(),
    selectedTabId: snapshot?.selectedTabId ?? null,
    selectedSpaceId: snapshot?.selectedSpaceId ?? null,
    executionSpaceId: snapshot?.executionSpaceId ?? null,
    execution: snapshot?.execution ?? null,
    runtimeBindingLocked: snapshot?.runtimeBindingLocked ?? null,
    tabCount: Array.isArray(snapshot?.tabs) ? snapshot.tabs.length : 0,
    tabs: Array.isArray(snapshot?.tabs)
      ? snapshot.tabs.map((tab) => ({ id: tab.id, spaceId: tab.spaceId, url: safeTargetUrl(tab.url ?? "") })).sort((left, right) => left.id.localeCompare(right.id))
      : [],
  };
}

function compactRuntime(result) {
  if (!result || typeof result !== "object" || result.ok !== true) {
    return { ok: false, errorCode: result?.errorCode ?? "runtime_projection_failed", status: null };
  }
  return { ok: true, errorCode: null, status: result.projection?.status ?? null };
}

async function fileEvidence(path) {
  try {
    const [metadata, bytes] = await Promise.all([stat(path), readFile(path)]);
    return {
      exists: true,
      length: metadata.size,
      lastWriteTime: metadata.mtime.toISOString(),
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  } catch (error) {
    if (error?.code === "ENOENT") return { exists: false, length: 0, lastWriteTime: null, sha256: null };
    throw error;
  }
}

function timestampAdvanced(after, before) {
  const afterMs = Date.parse(after ?? "");
  const beforeMs = Date.parse(before ?? "");
  return Number.isFinite(afterMs) && (!Number.isFinite(beforeMs) || afterMs > beforeMs);
}

function targetKind(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "nn:") return "shell";
    if (parsed.hostname === "hh.ru" || parsed.hostname.endsWith(".hh.ru")) return "hh";
    if (parsed.hostname === "chat.deepseek.com") return "deepseek";
    if (parsed.hostname === "accounts.google.com") return "google_auth";
    if (parsed.hostname.endsWith("google.com") && parsed.pathname.includes("/forms/")) return "google_forms";
    return "other";
  } catch {
    return url === "about:blank" ? "about_blank" : "invalid";
  }
}

function safeTargetUrl(url) {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname
      .replace(/[0-9]{5,}/gu, ":id")
      .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/giu, ":id")
      .replace(/\/[^/]{24,}/gu, "/:id");
    return `${parsed.protocol}//${parsed.host}${path}`;
  } catch {
    return url === "about:blank" ? url : "invalid";
  }
}

async function inspectTarget(target) {
  const client = new Cdp(target.webSocketDebuggerUrl);
  try {
    await client.open();
    await client.send("Runtime.enable");
    const fingerprint = await evaluate(client, `({
      visibilityState: document.visibilityState,
      hidden: document.hidden,
      hasFocus: document.hasFocus(),
      innerWidth,
      innerHeight,
      screenWidth: screen.width,
      screenHeight: screen.height,
      webdriver: navigator.webdriver,
      userActivation: {
        isActive: navigator.userActivation?.isActive ?? false,
        hasBeenActive: navigator.userActivation?.hasBeenActive ?? false
      }
    })`);
    return { ok: true, fingerprint };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    client.close();
  }
}

let activeShell = null;

async function main() {
const initialTargets = await targets();
const shellTarget = initialTargets.find((target) => target.type === "page" && target.url === "nn://app/electron.html");
if (!shellTarget) throw new Error("nn_shell_target_missing");

const shell = new Cdp(shellTarget.webSocketDebuggerUrl);
activeShell = shell;
await shell.open();
await shell.send("Runtime.enable");

const startedAt = new Date().toISOString();
const deadline = Date.now() + timeoutMs;
const crmTimeline = [];
const desktopTimeline = [];
const targetTimeline = [];
const inspectedTargetSignatures = new Set();
let baselinePageTargets = initialTargets
  .filter((target) => target.type === "page")
  .map((target) => ({ id: target.id, kind: targetKind(target.url), url: safeTargetUrl(target.url) }))
  .sort((left, right) => left.id.localeCompare(right.id));
let baselinePageTargetIds = new Set(baselinePageTargets.map((target) => target.id));
let summaryRequested = false;
let summaryMode = null;
let summaryLiveTargetSeen = false;
let summaryActiveStateSeen = false;
let collectionRunSeen = false;
let collectionRunId = null;
let maximumCollectionErrors = 0;
let refreshSettledAt = null;
let lastCrmFingerprint = "";
let lastDesktopFingerprint = "";
let lastTargetFingerprint = "";
let quietSince = null;
let latestRuntime = null;
let lastRuntimeCheckAt = 0;
const safetyViolations = [];

let beforeCrm = compactCrm(desktopValue(await evaluate(shell, "window.nnDesktop.getCandidateCrmSnapshot()")));
let beforeDesktop = compactDesktop(desktopValue(await evaluate(shell, "window.nnDesktop.getSnapshot()")));
let beforeRuntime = compactRuntime(await evaluate(shell, "window.nnDesktop.runtimeRequest({ kind: 'runtime.projection' })"));
// A packaged launch restores resident user tabs asynchronously after the shell
// target becomes debuggable. Let the user-visible tab model and CDP page set
// settle before defining the baseline, or a restored tab is mistaken for a
// leaked background worker forever.
let settledTargets = initialTargets;
let baselineSignature = "";
let baselineStableSince = 0;
const baselineDeadline = Date.now() + 15_000;
while (Date.now() < baselineDeadline) {
  const [desktopResult, currentTargets] = await Promise.all([
    evaluate(shell, "window.nnDesktop.getSnapshot()"),
    targets(),
  ]);
  const desktop = compactDesktop(desktopValue(desktopResult));
  const signature = JSON.stringify({
    tabs: desktop.tabs,
    pages: currentTargets.filter((target) => target.type === "page").map((target) => ({ id: target.id, url: safeTargetUrl(target.url) })).sort((left, right) => left.id.localeCompare(right.id)),
  });
  if (signature === baselineSignature) {
    if (Date.now() - baselineStableSince >= 2_000) {
      beforeDesktop = desktop;
      settledTargets = currentTargets;
      break;
    }
  } else {
    baselineSignature = signature;
    baselineStableSince = Date.now();
  }
  beforeDesktop = desktop;
  settledTargets = currentTargets;
  await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
}
beforeCrm = compactCrm(desktopValue(await evaluate(shell, "window.nnDesktop.getCandidateCrmSnapshot()")));
beforeRuntime = compactRuntime(await evaluate(shell, "window.nnDesktop.runtimeRequest({ kind: 'runtime.projection' })"));
baselinePageTargets = settledTargets
  .filter((target) => target.type === "page")
  .map((target) => ({ id: target.id, kind: targetKind(target.url), url: safeTargetUrl(target.url) }))
  .sort((left, right) => left.id.localeCompare(right.id));
baselinePageTargetIds = new Set(baselinePageTargets.map((target) => target.id));
latestRuntime = beforeRuntime;
const beforeBrowserLog = await fileEvidence(browserErrorLogPath);
const preflightFailures = [
  beforeCrm.autopilot.armed !== false ? "autopilot_armed" : null,
  beforeCrm.autopilot.running !== false ? "autopilot_running" : null,
  beforeCrm.autopilot.currentTaskId ? "autopilot_task_active" : null,
  beforeCrm.autopilot.currentAgendaTaskId ? "autopilot_agenda_active" : null,
  beforeCrm.collection.status === "running" ? "collection_already_running" : null,
  beforeDesktop.executionSpaceId ? "browser_execution_space_active" : null,
  beforeDesktop.execution ? "browser_execution_active" : null,
  beforeDesktop.runtimeBindingLocked !== false ? "runtime_binding_locked" : null,
  !beforeRuntime.ok || !SAFE_RUNTIME_STATUSES.has(beforeRuntime.status) ? `runtime_${beforeRuntime.status ?? beforeRuntime.errorCode}` : null,
].filter(Boolean);
if (preflightFailures.length) throw new Error(`unsafe_live_preflight:${preflightFailures.join(",")}`);
crmTimeline.push(beforeCrm);
desktopTimeline.push(beforeDesktop);

await evaluate(shell, `(() => {
  globalThis.__nnCrmHiddenRefreshProbe = { state: "running", result: null, error: null };
  window.nnDesktop.refreshCandidateCrm().then(
    (result) => Object.assign(globalThis.__nnCrmHiddenRefreshProbe, { state: "resolved", result }),
    (error) => Object.assign(globalThis.__nnCrmHiddenRefreshProbe, { state: "rejected", error: String(error?.message ?? error) }),
  );
  return { state: "running" };
})()`);

while (Date.now() < deadline) {
  const [refreshState, crmResult, desktopResult, currentTargets] = await Promise.all([
    evaluate(shell, "globalThis.__nnCrmHiddenRefreshProbe"),
    evaluate(shell, "window.nnDesktop.getCandidateCrmSnapshot()"),
    evaluate(shell, "window.nnDesktop.getSnapshot()"),
    targets(),
  ]);
  const crm = compactCrm(desktopValue(crmResult));
  const desktop = compactDesktop(desktopValue(desktopResult));
  if (Date.now() - lastRuntimeCheckAt >= 1_000) {
    latestRuntime = compactRuntime(await evaluate(shell, "window.nnDesktop.runtimeRequest({ kind: 'runtime.projection' })"));
    lastRuntimeCheckAt = Date.now();
  }
  const loopViolations = [
    crm.autopilot.armed !== false ? "autopilot_armed_during_refresh" : null,
    crm.autopilot.running !== false ? "autopilot_running_during_refresh" : null,
    crm.autopilot.currentTaskId ? "autopilot_task_during_refresh" : null,
    crm.autopilot.currentAgendaTaskId ? "autopilot_agenda_during_refresh" : null,
    desktop.executionSpaceId ? "browser_execution_space_during_refresh" : null,
    desktop.execution ? "browser_execution_during_refresh" : null,
    desktop.runtimeBindingLocked !== false ? "runtime_binding_locked_during_refresh" : null,
    !latestRuntime?.ok || !SAFE_RUNTIME_STATUSES.has(latestRuntime.status) ? `runtime_unsafe_during_refresh:${latestRuntime?.status ?? latestRuntime?.errorCode}` : null,
  ].filter(Boolean);
  for (const violation of loopViolations) if (!safetyViolations.includes(violation)) safetyViolations.push(violation);
  if (loopViolations.length > 0) throw new Error(`unsafe_live_state_changed:${loopViolations.join(",")}`);
  if (crm.collection.status === "running" && crm.collection.runKind) {
    collectionRunSeen = true;
    collectionRunId ??= crm.collection.runId;
    maximumCollectionErrors = Math.max(maximumCollectionErrors, crm.collection.errorCount ?? 0);
  }
  if (crm.summary.state === "queued" || crm.summary.state === "generating") summaryActiveStateSeen = true;
  const crmFingerprint = JSON.stringify({ ...crm, at: undefined });
  const desktopFingerprint = JSON.stringify({ ...desktop, at: undefined });
  if (crmFingerprint !== lastCrmFingerprint) {
    crmTimeline.push(crm);
    lastCrmFingerprint = crmFingerprint;
  }
  if (desktopFingerprint !== lastDesktopFingerprint) {
    desktopTimeline.push(desktop);
    lastDesktopFingerprint = desktopFingerprint;
  }

  const compactTargets = currentTargets
    .filter((target) => target.type === "page")
    .map((target) => ({ id: target.id, kind: targetKind(target.url), url: safeTargetUrl(target.url) }))
    .sort((left, right) => left.id.localeCompare(right.id));
  const targetFingerprint = JSON.stringify(compactTargets);
  if (targetFingerprint !== lastTargetFingerprint) {
    targetTimeline.push({ at: new Date().toISOString(), targets: compactTargets });
    lastTargetFingerprint = targetFingerprint;
  }
  for (const target of currentTargets) {
    if (target.type !== "page" || target.id === shellTarget.id) continue;
    const kind = targetKind(target.url);
    if (kind === "deepseek" && !baselinePageTargetIds.has(target.id)) summaryLiveTargetSeen = true;
    const signature = `${target.id}:${kind}:${safeTargetUrl(target.url)}`;
    if (inspectedTargetSignatures.has(signature)) continue;
    inspectedTargetSignatures.add(signature);
    targetTimeline.push({
      at: new Date().toISOString(),
      target: { id: target.id, kind, url: safeTargetUrl(target.url) },
      inspection: await inspectTarget(target),
    });
  }

  if (refreshState?.state !== "running" && !refreshSettledAt) refreshSettledAt = new Date().toISOString();
  if (triggerSummary && collectionRunSeen && crm.collection.status !== "running" && !summaryRequested) {
    summaryRequested = true;
    if (crm.summary.state === "queued" || crm.summary.state === "generating" || (summaryLiveTargetSeen && (crm.summary.state === "ready" || crm.summary.state === "failed"))) {
      summaryMode = "automatic";
    } else {
      summaryMode = "explicit";
      await evaluate(shell, `(() => {
        globalThis.__nnCrmHiddenSummaryProbe = { state: "running", result: null, error: null };
        window.nnDesktop.refreshCandidateCrmSummary({ useStoredConsent: true }).then(
          (result) => Object.assign(globalThis.__nnCrmHiddenSummaryProbe, { state: "resolved", result }),
          (error) => Object.assign(globalThis.__nnCrmHiddenSummaryProbe, { state: "rejected", error: String(error?.message ?? error) }),
        );
        return { state: "running" };
      })()`);
    }
  }
  const summaryState = summaryMode === "explicit"
    ? await evaluate(shell, "globalThis.__nnCrmHiddenSummaryProbe")
    : { state: summaryMode ?? "not_requested", result: null, error: null };
  const newPageTargets = compactTargets.filter((target) => !baselinePageTargetIds.has(target.id));
  const summaryAttemptFinishedWithoutResult = crm.summary.state === "waiting"
    && timestampAdvanced(crm.summary.lastAttemptAt, beforeCrm.summary.lastAttemptAt)
    && crm.summary.reason !== null;
  const summaryTerminal = crm.summary.state === "ready" || crm.summary.state === "failed" || summaryAttemptFinishedWithoutResult;
  const summarySettled = !triggerSummary || (summaryRequested
    && summaryTerminal
    && (summaryMode !== "explicit" || summaryState?.state !== "running"));
  const operationSettled = refreshState?.state !== "running"
    && collectionRunSeen
    && crm.collection.status !== "running"
    && summarySettled;
  if (operationSettled && newPageTargets.length === 0) quietSince ??= Date.now();
  else quietSince = null;
  if (quietSince && Date.now() - quietSince >= 2_000) break;
  await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
}

const finalCrmResult = await evaluate(shell, "window.nnDesktop.getCandidateCrmSnapshot()");
const finalDesktopResult = await evaluate(shell, "window.nnDesktop.getSnapshot()");
const refreshState = await evaluate(shell, "globalThis.__nnCrmHiddenRefreshProbe");
const summaryState = summaryMode === "explicit"
  ? await evaluate(shell, "globalThis.__nnCrmHiddenSummaryProbe")
  : { state: summaryMode ?? "not_requested", result: null, error: null };
const finalCrm = compactCrm(desktopValue(finalCrmResult));
const finalDesktop = compactDesktop(desktopValue(finalDesktopResult));
const finalRuntime = compactRuntime(await evaluate(shell, "window.nnDesktop.runtimeRequest({ kind: 'runtime.projection' })"));
const afterBrowserLog = await fileEvidence(browserErrorLogPath);
const afterTargets = (await targets()).filter((target) => target.type === "page");
const afterPageTargets = afterTargets
  .map((target) => ({ id: target.id, kind: targetKind(target.url), url: safeTargetUrl(target.url) }))
  .sort((left, right) => left.id.localeCompare(right.id));
const completedAt = new Date().toISOString();
const afterNewTargets = afterPageTargets.filter((target) => !baselinePageTargetIds.has(target.id));
const afterTargetIds = new Set(afterPageTargets.map((target) => target.id));
const refreshApiSucceeded = refreshState?.state === "resolved" && refreshState?.result?.ok === true;
const summaryApiSucceeded = !triggerSummary || summaryMode === "automatic" || (summaryState?.state === "resolved" && summaryState?.result?.ok === true);
const collectionTimesAdvanced = timestampAdvanced(finalCrm.collection.lastFinishedAt, beforeCrm.collection.lastFinishedAt)
  && timestampAdvanced(finalCrm.crm.lastCollectionAt, beforeCrm.crm.lastCollectionAt);
const summaryAttemptAdvanced = timestampAdvanced(finalCrm.summary.lastAttemptAt, beforeCrm.summary.lastAttemptAt);
const summaryGeneratedAtAdvanced = timestampAdvanced(finalCrm.summary.generatedAt, beforeCrm.summary.generatedAt);
const runEventsUnchanged = JSON.stringify(finalCrm.autopilot.runEventIds) === JSON.stringify(beforeCrm.autopilot.runEventIds);
const receiptsUnchanged = JSON.stringify(finalCrm.autopilot.receipts) === JSON.stringify(beforeCrm.autopilot.receipts);
const browserLogUnchanged = JSON.stringify(afterBrowserLog) === JSON.stringify(beforeBrowserLog);
const incompleteSourceOutcomes = finalCrm.crm.sourceOutcomes.filter((outcome) => outcome.status === "partial" || outcome.status === "failed");
const plannedChatContinuation = finalCrm.crm.sourceCompleteness === "partial"
  && incompleteSourceOutcomes.length > 0
  && incompleteSourceOutcomes.every((outcome) => outcome.surface === "chat"
    && outcome.failureKind === null
    && outcome.diagnosticCodes.includes("candidate_crm_quiet_chat_backfill_backlog"));
const providerInspections = targetTimeline.filter((entry) => entry.target
  && !baselinePageTargetIds.has(entry.target.id)
  && (entry.target.kind === "hh" || entry.target.kind === "deepseek"));
const healthyFingerprint = (entry) => {
  if (!entry.inspection?.ok) return false;
  const fingerprint = entry.inspection.fingerprint;
  return fingerprint.visibilityState === "visible"
    && fingerprint.hidden === false
    && fingerprint.hasFocus === false
    && fingerprint.innerWidth > 0
    && fingerprint.innerHeight > 0
    && fingerprint.webdriver === false;
};
const hhProviderInspections = providerInspections.filter((entry) => entry.target.kind === "hh");
const deepSeekProviderInspections = providerInspections.filter((entry) => entry.target.kind === "deepseek");
const successfulHhProviderInspections = hhProviderInspections.filter((entry) => entry.inspection?.ok);
const successfulDeepSeekProviderInspections = deepSeekProviderInspections.filter((entry) => entry.inspection?.ok);
// A target can disappear between /json/list and WebSocket attachment. That is
// inconclusive, not an unhealthy fingerprint; every inspection we did obtain
// must still satisfy the full hidden-page contract.
const hiddenHhFingerprintHealthy = successfulHhProviderInspections.length > 0 && successfulHhProviderInspections.every(healthyFingerprint);
const hiddenDeepSeekFingerprintHealthy = !triggerSummary
  || (successfulDeepSeekProviderInspections.length > 0 && successfulDeepSeekProviderInspections.every(healthyFingerprint));
const providerFingerprintHealthy = hiddenHhFingerprintHealthy && hiddenDeepSeekFingerprintHealthy;

const artifact = {
  schemaVersion: 2,
  startedAt,
  completedAt,
  port,
  triggerSummary,
  timedOut: Date.now() >= deadline,
  refreshState: { state: refreshState?.state ?? "missing", ok: refreshState?.result?.ok ?? null, error: refreshState?.error ?? refreshState?.result?.error?.code ?? null },
  summaryState: { mode: summaryMode, state: summaryState?.state ?? "missing", ok: summaryState?.result?.ok ?? null, error: summaryState?.error ?? summaryState?.result?.error?.code ?? null },
  collectionRunId,
  maximumCollectionErrors,
  safetyViolations,
  baselinePageTargets,
  afterPageTargets,
  beforeRuntime,
  finalRuntime,
  beforeBrowserLog,
  afterBrowserLog,
  beforeCrm,
  finalCrm,
  beforeDesktop,
  finalDesktop,
  invariants: {
    selectedTabPreserved: beforeDesktop.selectedTabId === finalDesktop.selectedTabId,
    selectedSpacePreserved: beforeDesktop.selectedSpaceId === finalDesktop.selectedSpaceId,
    visibleTabsPreserved: JSON.stringify(beforeDesktop.tabs) === JSON.stringify(finalDesktop.tabs),
    executionLaneStayedFree: desktopTimeline.every((entry) => entry.executionSpaceId === null && entry.execution === null),
    shellTargetPreserved: afterTargetIds.has(shellTarget.id),
    noRuntimeTargetLeaked: afterNewTargets.length === 0,
    refreshApiSucceeded,
    summaryApiSucceeded,
    collectionRunObserved: collectionRunSeen && Boolean(collectionRunId),
    collectionTimesAdvanced,
    collectionFinished: finalCrm.collection.status !== "running",
    noCollectionErrors: maximumCollectionErrors === 0 && finalCrm.crm.sourceErrors.length === 0,
    collectionCompleteOrContinuing: finalCrm.crm.sourceCompleteness === "complete" || plannedChatContinuation,
    summaryLiveVerified: !triggerSummary || (summaryLiveTargetSeen && summaryActiveStateSeen && summaryAttemptAdvanced && summaryGeneratedAtAdvanced && finalCrm.summary.state === "ready"),
    providerFingerprintHealthy,
    autopilotStayedDisarmed: safetyViolations.length === 0 && finalCrm.autopilot.armed === false && finalCrm.autopilot.running === false,
    runtimeStayedSafe: finalRuntime.ok && SAFE_RUNTIME_STATUSES.has(finalRuntime.status) && finalDesktop.runtimeBindingLocked === false,
    noAutopilotEventsCreated: runEventsUnchanged,
    noActionReceiptsChanged: receiptsUnchanged,
    browserErrorLogUnchanged: browserLogUnchanged,
  },
  crmTimeline,
  desktopTimeline,
  targetTimeline,
};

await mkdir(resolve("artifacts", "qa"), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(artifact, null, 2)}\n`, "utf8");
shell.close();
activeShell = null;

console.log(JSON.stringify({ outputPath, ...artifact.invariants, refreshState: artifact.refreshState, summaryState: artifact.summaryState }, null, 2));
if (artifact.timedOut || !Object.values(artifact.invariants).every(Boolean)) process.exitCode = 1;
}

main().catch(async (error) => {
  activeShell?.close();
  activeShell = null;
  const failedArtifact = {
    schemaVersion: 2,
    startedAt: new Date().toISOString(),
    completedAt: new Date().toISOString(),
    port,
    triggerSummary,
    failed: true,
    error: error instanceof Error ? error.message : String(error),
  };
  await mkdir(resolve("artifacts", "qa"), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(failedArtifact, null, 2)}\n`, "utf8");
  console.error(JSON.stringify({ outputPath, error: failedArtifact.error }, null, 2));
  process.exitCode = 1;
});
