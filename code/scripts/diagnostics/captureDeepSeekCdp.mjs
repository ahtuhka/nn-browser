import { createGzip } from "node:zlib";
import { createWriteStream, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { diagnosticOutputRoot, redactCdpEvent, requireSensitiveDiagnosticOptIn, writeDiagnosticManifest } from "./diagnosticPrivacy.mjs";

const port = Number(process.argv[2] ?? 9222);
const maxMs = Number(process.argv[3] ?? 12 * 60_000);
const stallMs = Number(process.argv[4] ?? 150_000);
const autoStart = process.argv[5] !== "manual";
const terminalGoal = Number(process.argv[6] ?? 10);
const requestedTargetId = process.argv[7];
const runtimePath = join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "nn-runtime", "runtime-sessions.v1.json");
const rawSensitive = requireSensitiveDiagnosticOptIn("--raw-sensitive");
if (rawSensitive) process.stderr.write("WARNING: --raw-sensitive may capture prompts, responses, headers and tokens. Delete the artifact after use.\n");
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outputRoot = join(diagnosticOutputRoot(), `NN_DeepSeek_diagnostic_${stamp}${requestedTargetId ? `_${requestedTargetId.slice(0, 8)}` : ""}`);
writeDiagnosticManifest(outputRoot, { kind: "deepseek_cdp_trace", sensitive: rawSensitive });
const base = join(outputRoot, "capture");
const tracePath = `${base}.trace.json.gz`;
const eventPath = `${base}.cdp.jsonl`;
const snapshotPath = `${base}.snapshots.jsonl`;
const summaryPath = `${base}.summary.json`;
const events = createWriteStream(eventPath, { encoding: "utf8" });
const snapshots = createWriteStream(snapshotPath, { encoding: "utf8" });

class Cdp {
  constructor(url, label) {
    this.label = label;
    this.ws = new WebSocket(url);
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Map();
  }
  async open() {
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
      this.ws.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.id && this.pending.has(message.id)) {
          const { resolve: done, reject: fail } = this.pending.get(message.id);
          this.pending.delete(message.id);
          if (message.error) fail(new Error(`${message.error.code}:${message.error.message}`));
          else done(message.result ?? {});
          return;
        }
        for (const listener of this.listeners.get(message.method) ?? []) listener(message.params ?? {});
        if (/^(Network|Page|Runtime|Log|Inspector)\./.test(message.method ?? "")) {
          events.write(`${JSON.stringify({ at: new Date().toISOString(), target: this.label, ...(rawSensitive ? message : redactCdpEvent(message)) })}\n`);
        }
      };
      this.ws.onclose = () => {
        for (const { reject: fail } of this.pending.values()) fail(new Error(`${this.label}_cdp_closed`));
        this.pending.clear();
      };
    });
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, listener) {
    const listeners = this.listeners.get(method) ?? [];
    listeners.push(listener);
    this.listeners.set(method, listeners);
  }
  close() { this.ws.close(); }
}

function runtimeSnapshot() {
  try {
    const document = JSON.parse(readFileSync(runtimePath, "utf8"));
    const session = document.sessions?.[document.activeSessionId];
    return session ? {
      activeSessionId: document.activeSessionId,
      state: session.sessionState,
      eventCount: session.events?.length ?? 0,
      terminalCount: session.hhVacancyTerminals?.length ?? 0,
      attemptCount: session.aiAttemptRecords?.length ?? 0,
      lastEvent: session.events?.at(-1)?.type,
      lastEventAt: session.events?.at(-1)?.occurredAt,
    } : null;
  } catch { return null; }
}

async function evaluate(client, expression) {
  const result = await client.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error("runtime_evaluate_failed");
  return result.result?.value;
}

let deepTarget;
let shellTarget;
const targetDeadline = Date.now() + 30 * 60_000;
while ((!deepTarget || !shellTarget) && Date.now() < targetDeadline) {
  const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json()).catch(() => []);
  deepTarget = targets.find((target) => target.type === "page"
    && target.url.startsWith("https://chat.deepseek.com/")
    && (!requestedTargetId || target.id === requestedTargetId));
  shellTarget = targets.find((target) => target.type === "page" && target.url === "nn://app/electron.html");
  if (!deepTarget || !shellTarget) await new Promise((resolve) => setTimeout(resolve, 1000));
}
if (!deepTarget || !shellTarget) throw new Error("required_cdp_target_missing");

const deep = new Cdp(deepTarget.webSocketDebuggerUrl, "deepseek");
const shell = new Cdp(shellTarget.webSocketDebuggerUrl, "shell");
await Promise.all([deep.open(), shell.open()]);
await Promise.all([
  deep.send("Runtime.enable"),
  deep.send("Page.enable"),
  deep.send("Network.enable", { maxTotalBufferSize: 100_000_000, maxResourceBufferSize: 5_000_000 }),
  deep.send("Log.enable"),
  deep.send("Performance.enable"),
  shell.send("Runtime.enable"),
]);

let traceStream;
let bufferFull = false;
const traceComplete = new Promise((resolve) => deep.on("Tracing.tracingComplete", (value) => { traceStream = value.stream; resolve(); }));
deep.on("Tracing.bufferUsage", ({ percentFull = 0 }) => { if (percentFull >= 0.95) bufferFull = true; });
await deep.send("Tracing.start", {
  categories: [
    "-*", "toplevel", "loading", ...(rawSensitive ? ["netlog"] : []), "blink", "blink.user_timing", "v8", "v8.execute",
    "devtools.timeline", "renderer.scheduler", "disabled-by-default-devtools.timeline",
    "disabled-by-default-v8.cpu_profiler", "disabled-by-default-renderer.scheduler",
  ].join(","),
  options: "record-until-full,enable-sampling",
  transferMode: "ReturnAsStream",
  bufferUsageReportingInterval: 1000,
});

const before = runtimeSnapshot();
if (autoStart) {
  const clicked = await evaluate(shell, `(() => {
    const button = [...document.querySelectorAll('button')].find((node) => (node.innerText || node.textContent || '').trim() === 'Старт' && !node.disabled);
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!clicked) throw new Error("start_button_not_available");
}

const startedAt = Date.now();
let lastSignature = "";
let lastProgressAt = startedAt;
let stopReason = "max_duration";
let latestPage;
let latestRuntime;
let runObserved = false;
while (Date.now() - startedAt < maxMs) {
  await new Promise((resolve) => setTimeout(resolve, 1000));
  latestPage = await evaluate(deep, `(() => {
    const assistants = [...document.querySelectorAll('.ds-assistant-message-main-content,[data-message-author-role="assistant"]')];
    const users = [...document.querySelectorAll('[data-message-author-role="user"]')];
    const composer = document.querySelector('textarea[placeholder="Message DeepSeek"],textarea[name="search"],textarea,[contenteditable="true"]');
    const stop = Boolean(document.querySelector('button[aria-label*="Stop" i],button[aria-label*="停止" i],[role="button"][aria-label*="Stop" i]'));
    const text = document.body?.innerText || document.body?.textContent || '';
    let hash = 2166136261;
    for (let i = 0; i < text.length; i += 1) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 16777619); }
    const composerText = composer ? ('value' in composer ? String(composer.value) : composer.textContent || '') : null;
    return {
      at: new Date().toISOString(), url: location.href, visibilityState: document.visibilityState,
      hidden: document.hidden, hasFocus: document.hasFocus(), performanceNow: performance.now(),
      userCount: users.length, assistantCount: assistants.length,
      latestAssistantLength: (assistants.at(-1)?.innerText || assistants.at(-1)?.textContent || '').trim().length,
      composerLength: composerText === null ? null : composerText.trim().length,
      stop, bodyTextLength: text.length, bodyTextHash: (hash >>> 0).toString(16),
    };
  })()`);
  latestRuntime = runtimeSnapshot();
  runObserved ||= Boolean(latestRuntime && before && (
    latestRuntime.activeSessionId !== before.activeSessionId
    || latestRuntime.eventCount > before.eventCount
    || !["done", "done_with_unresolved_items", "restarted_by_user", "planned"].includes(latestRuntime.state)
  ));
  snapshots.write(`${JSON.stringify({ page: latestPage, runtime: latestRuntime })}\n`);
  const signature = JSON.stringify([latestPage.url, latestPage.userCount, latestPage.assistantCount, latestPage.latestAssistantLength, latestPage.composerLength, latestPage.stop, latestPage.bodyTextHash]);
  if (signature !== lastSignature) {
    lastSignature = signature;
    lastProgressAt = Date.now();
  }
  const activeEmptyChat = /\/a\/chat\/s\//.test(latestPage.url) && latestPage.composerLength === 0 && latestPage.assistantCount === 0 && !latestPage.stop;
  if (activeEmptyChat && Date.now() - lastProgressAt >= stallMs) { stopReason = "deepseek_active_chat_stalled"; break; }
  const completedSinceStart = latestRuntime && before
    ? latestRuntime.activeSessionId === before.activeSessionId
      ? latestRuntime.terminalCount - before.terminalCount
      : latestRuntime.terminalCount
    : 0;
  if (runObserved && completedSinceStart >= terminalGoal) { stopReason = `${terminalGoal}_new_vacancies_terminal`; break; }
  if (runObserved && (latestRuntime?.state === "done" || latestRuntime?.state === "done_with_unresolved_items")) { stopReason = "session_done"; break; }
  if (bufferFull) { stopReason = "trace_buffer_full"; break; }
}

await deep.send("Tracing.end");
await traceComplete;
if (!traceStream) throw new Error("trace_stream_missing");
const gzip = createGzip({ level: 6 });
gzip.pipe(createWriteStream(tracePath));
while (true) {
  const chunk = await deep.send("IO.read", { handle: traceStream, size: 1_048_576 });
  if (chunk.data) gzip.write(chunk.base64Encoded ? Buffer.from(chunk.data, "base64") : chunk.data);
  if (chunk.eof) break;
}
await deep.send("IO.close", { handle: traceStream });
gzip.end();
await new Promise((resolve, reject) => { gzip.on("end", resolve); gzip.on("error", reject); });
events.end();
snapshots.end();
const summary = { startedAt: new Date(startedAt).toISOString(), finishedAt: new Date().toISOString(), stopReason, before, after: latestRuntime, latestPage, tracePath, eventPath, snapshotPath };
writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
process.stdout.write(JSON.stringify(summary));
deep.close();
shell.close();
