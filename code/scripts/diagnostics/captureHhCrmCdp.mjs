import { createWriteStream, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { diagnosticOutputRoot, redactDiagnosticText, redactPageSnapshot, redactUrl as safeUrl, requireSensitiveDiagnosticOptIn, writeDiagnosticManifest } from "./diagnosticPrivacy.mjs";

const port = Number(process.argv[2] ?? 9222);
const maxMs = Number(process.argv[3] ?? 45 * 60_000);
const includeSensitive = requireSensitiveDiagnosticOptIn("--include-sensitive");
if (includeSensitive) process.stderr.write("WARNING: --include-sensitive stores HH response bodies, page text and console text. Delete the run before its 24-hour expiry.\n");
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outputRoot = join(diagnosticOutputRoot(), `NN_HH_CRM_capture_${stamp}`);
const responseRoot = join(outputRoot, "responses");
const screenshotRoot = join(outputRoot, "screenshots");
const eventPath = join(outputRoot, "cdp-events.jsonl");
const snapshotPath = join(outputRoot, "dom-snapshots.jsonl");
const summaryPath = join(outputRoot, "summary.json");
const stopPath = join(outputRoot, "STOP");
mkdirSync(outputRoot, { recursive: true });
if (includeSensitive) {
  mkdirSync(responseRoot, { recursive: true });
  mkdirSync(screenshotRoot, { recursive: true });
}
writeDiagnosticManifest(outputRoot, { kind: "hh_crm_cdp_capture", sensitive: includeSensitive });
const events = createWriteStream(eventPath, { encoding: "utf8" });
const snapshots = createWriteStream(snapshotPath, { encoding: "utf8" });

function now() { return new Date().toISOString(); }
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function isHhUrl(value) {
  try {
    const url = new URL(value);
    return url.hostname === "hh.ru" || url.hostname.endsWith(".hh.ru") || url.hostname.endsWith(".hhcdn.ru");
  } catch { return false; }
}
function safeName(value) {
  return String(value ?? "response").replace(/[^a-z0-9._-]+/gi, "_").slice(0, 100) || "response";
}
function event(value) { events.write(`${JSON.stringify({ at: now(), ...value })}\n`); }

class Cdp {
  constructor(target) {
    this.target = target;
    this.ws = new WebSocket(target.webSocketDebuggerUrl);
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.inflight = new Set();
    this.responses = new Map();
    this.lastSignature = "";
    this.lastScreenshotUrl = "";
    this.responseIndex = 0;
  }
  async open() {
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
      this.ws.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.id && this.pending.has(message.id)) {
          const pending = this.pending.get(message.id);
          this.pending.delete(message.id);
          if (message.error) pending.reject(new Error(`${message.error.code}:${message.error.message}`));
          else pending.resolve(message.result ?? {});
          return;
        }
        for (const listener of this.listeners.get(message.method) ?? []) listener(message.params ?? {});
      };
      this.ws.onclose = () => {
        for (const pending of this.pending.values()) pending.reject(new Error("cdp_closed"));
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
  close() { try { this.ws.close(); } catch {} }
}

const clients = new Map();
const failures = [];
let responseCount = 0;
let snapshotCount = 0;
let screenshotCount = 0;

async function fetchTargets() {
  return fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
}

async function saveResponse(client, requestId) {
  const meta = client.responses.get(requestId);
  if (!meta || meta.saved || !isHhUrl(meta.url)) return;
  if (!(["XHR", "Fetch"].includes(meta.type)) || !/(json|text|javascript|graphql)/i.test(meta.mimeType ?? "")) return;
  meta.saved = true;
  if (!includeSensitive) {
    event({ targetId: client.target.id, kind: "response_body_redacted", url: safeUrl(meta.url), status: meta.status, mimeType: meta.mimeType });
    return;
  }
  try {
    const body = await client.send("Network.getResponseBody", { requestId });
    const data = body.base64Encoded ? Buffer.from(body.body, "base64") : body.body;
    if (Buffer.byteLength(data) > 12_000_000) {
      event({ targetId: client.target.id, kind: "response_body_skipped", url: safeUrl(meta.url), reason: "over_12mb" });
      return;
    }
    const ext = /json/i.test(meta.mimeType ?? "") ? ".json" : ".txt";
    const url = new URL(meta.url);
    const name = `${String(++responseCount).padStart(4, "0")}_${safeName(basename(url.pathname) || "root")}${ext}`;
    const path = join(responseRoot, name);
    writeFileSync(path, data);
    event({ targetId: client.target.id, kind: "response_body", url: safeUrl(meta.url), status: meta.status, mimeType: meta.mimeType, path });
  } catch (error) {
    event({ targetId: client.target.id, kind: "response_body_failed", url: safeUrl(meta.url), error: String(error?.message ?? error) });
  }
}

async function attach(target) {
  const client = new Cdp(target);
  await client.open();
  clients.set(target.id, client);
  event({ kind: "target_attached", targetId: target.id, title: includeSensitive ? target.title : redactDiagnosticText(target.title), url: safeUrl(target.url) });
  client.on("Network.requestWillBeSent", ({ requestId, request, type, documentURL, initiator, timestamp }) => {
    if (/^(data|blob):/i.test(request?.url ?? "")) return;
    if (!isHhUrl(request?.url) && !isHhUrl(documentURL)) return;
    client.inflight.add(requestId);
    event({ targetId: target.id, kind: "request", requestId, method: request?.method, type, url: safeUrl(request?.url), documentURL: safeUrl(documentURL), initiatorType: initiator?.type, timestamp });
  });
  client.on("Network.responseReceived", ({ requestId, response, type, timestamp }) => {
    if (!isHhUrl(response?.url)) return;
    const meta = { url: response.url, status: response.status, mimeType: response.mimeType, protocol: response.protocol, type };
    client.responses.set(requestId, meta);
    event({ targetId: target.id, kind: "response", requestId, type, url: safeUrl(response.url), status: response.status, mimeType: response.mimeType, protocol: response.protocol, fromDiskCache: response.fromDiskCache, fromServiceWorker: response.fromServiceWorker, timestamp });
  });
  client.on("Network.loadingFinished", ({ requestId, encodedDataLength, timestamp }) => {
    client.inflight.delete(requestId);
    const meta = client.responses.get(requestId);
    if (meta) event({ targetId: target.id, kind: "loading_finished", requestId, url: safeUrl(meta.url), encodedDataLength, timestamp, inflight: client.inflight.size });
    void saveResponse(client, requestId);
  });
  client.on("Network.loadingFailed", ({ requestId, errorText, canceled, blockedReason, type, timestamp }) => {
    client.inflight.delete(requestId);
    const meta = client.responses.get(requestId);
    event({ targetId: target.id, kind: "loading_failed", requestId, type, url: safeUrl(meta?.url ?? ""), errorText, canceled, blockedReason, timestamp, inflight: client.inflight.size });
  });
  client.on("Page.domContentEventFired", ({ timestamp }) => event({ targetId: target.id, kind: "dom_content", timestamp }));
  client.on("Page.loadEventFired", ({ timestamp }) => event({ targetId: target.id, kind: "load", timestamp }));
  client.on("Page.lifecycleEvent", ({ frameId, name, timestamp }) => event({ targetId: target.id, kind: "lifecycle", frameId, name, timestamp }));
  client.on("Page.frameNavigated", ({ frame, type }) => event({ targetId: target.id, kind: "frame_navigated", frameId: frame?.id, parentId: frame?.parentId, type, url: safeUrl(frame?.url) }));
  client.on("Log.entryAdded", ({ entry }) => event({ targetId: target.id, kind: "console", level: entry?.level, source: entry?.source, text: includeSensitive ? entry?.text : redactDiagnosticText(entry?.text), url: safeUrl(entry?.url), lineNumber: entry?.lineNumber }));
  await Promise.all([
    client.send("Runtime.enable"),
    client.send("Page.enable"),
    client.send("Page.setLifecycleEventsEnabled", { enabled: true }),
    client.send("Network.enable", { maxTotalBufferSize: 120_000_000, maxResourceBufferSize: 12_000_000 }),
    client.send("Log.enable"),
    client.send("Performance.enable"),
  ]);
}

async function snapshot(client) {
  const result = await client.send("Runtime.evaluate", {
    returnByValue: true,
    awaitPromise: true,
    expression: `(() => {
      const visible = (node) => {
        const style = getComputedStyle(node);
        const rect = node.getBoundingClientRect();
        return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
      };
      const textOf = (node) => (node.innerText || node.textContent || '').replace(/\\s+/g, ' ').trim();
      const bodyText = (document.body?.innerText || document.body?.textContent || '').replace(/\\u00a0/g, ' ').trim();
      let hash = 2166136261;
      for (let i = 0; i < bodyText.length; i += 1) { hash ^= bodyText.charCodeAt(i); hash = Math.imul(hash, 16777619); }
      const interactives = [...document.querySelectorAll('a,button,input,textarea,select,[role="button"],[role="tab"],[role="menuitem"],[role="option"],[contenteditable="true"]')]
        .filter(visible).slice(0, 700).map((node, index) => ({
          index, tag: node.tagName.toLowerCase(), role: node.getAttribute('role'), type: node.getAttribute('type'),
          text: textOf(node).slice(0, 500), ariaLabel: node.getAttribute('aria-label'), title: node.getAttribute('title'),
          href: node instanceof HTMLAnchorElement ? node.href : null, dataQa: node.getAttribute('data-qa'),
          testId: node.getAttribute('data-testid'), disabled: Boolean(node.disabled || node.getAttribute('aria-disabled') === 'true'),
        }));
      const dataQa = [...new Set([...document.querySelectorAll('[data-qa]')].map((node) => node.getAttribute('data-qa')).filter(Boolean))].sort();
      const testIds = [...new Set([...document.querySelectorAll('[data-testid]')].map((node) => node.getAttribute('data-testid')).filter(Boolean))].sort();
      const loaders = [...document.querySelectorAll('[aria-busy="true"],[role="progressbar"],[data-qa*="loading" i],[data-testid*="loading" i]')]
        .filter(visible).slice(0, 50).map((node) => ({ tag: node.tagName.toLowerCase(), text: textOf(node).slice(0, 300), dataQa: node.getAttribute('data-qa'), testId: node.getAttribute('data-testid') }));
      const navigation = performance.getEntriesByType('navigation')[0];
      return {
        capturedAt: new Date().toISOString(), url: location.href, title: document.title, readyState: document.readyState,
        visibilityState: document.visibilityState, hidden: document.hidden, hasFocus: document.hasFocus(),
        bodyTextLength: bodyText.length, bodyTextHash: (hash >>> 0).toString(16), bodyText: bodyText.slice(0, 160000),
        dataQa, testIds, loaders, interactives,
        headings: [...document.querySelectorAll('h1,h2,h3,[role="heading"]')].filter(visible).slice(0, 100).map((node) => textOf(node).slice(0, 500)),
        dialogs: [...document.querySelectorAll('[role="dialog"],dialog')].filter(visible).slice(0, 30).map((node) => textOf(node).slice(0, 4000)),
        liveRegions: [...document.querySelectorAll('[aria-live]')].filter(visible).slice(0, 30).map((node) => ({ politeness: node.getAttribute('aria-live'), text: textOf(node).slice(0, 2000) })),
        documentMetrics: { links: document.links.length, forms: document.forms.length, inputs: document.querySelectorAll('input,textarea,select').length, tables: document.querySelectorAll('table,[role="table"],[role="grid"]').length },
        navigationTiming: navigation ? { type: navigation.type, domContentLoaded: navigation.domContentLoadedEventEnd, load: navigation.loadEventEnd, responseStart: navigation.responseStart, duration: navigation.duration } : null,
      };
    })()`,
  });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text ?? "snapshot_failed");
  const value = result.result?.value;
  if (!value) return;
  const signature = JSON.stringify([value.url, value.readyState, value.bodyTextHash, value.interactives.length, value.loaders.length, client.inflight.size]);
  if (signature === client.lastSignature) return;
  client.lastSignature = signature;
  snapshotCount += 1;
  const persisted = includeSensitive ? value : redactPageSnapshot(value);
  snapshots.write(`${JSON.stringify({ targetId: client.target.id, inflight: client.inflight.size, ...persisted })}\n`);
}

const startedAt = Date.now();
writeFileSync(summaryPath, JSON.stringify({ status: "recording", startedAt: now(), outputRoot, stopPath }, null, 2));
process.stdout.write(`${JSON.stringify({ status: "recording", outputRoot, stopPath })}\n`);

while (Date.now() - startedAt < maxMs && !existsSync(stopPath)) {
  try {
    const targets = await fetchTargets();
    const hhTargets = targets.filter((target) => target.type === "page" && isHhUrl(target.url));
    for (const target of hhTargets) {
      if (!clients.has(target.id)) {
        try { await attach(target); }
        catch (error) { failures.push({ at: now(), targetId: target.id, error: String(error?.message ?? error) }); }
      }
    }
    for (const [targetId, client] of clients) {
      if (client.ws.readyState !== WebSocket.OPEN) { clients.delete(targetId); continue; }
      try { await snapshot(client); }
      catch (error) { event({ targetId, kind: "snapshot_failed", error: String(error?.message ?? error) }); }
    }
  } catch (error) {
    failures.push({ at: now(), error: String(error?.message ?? error) });
  }
  await sleep(1000);
}

for (const client of clients.values()) client.close();
await Promise.all([new Promise((resolve) => events.end(resolve)), new Promise((resolve) => snapshots.end(resolve))]);
const summary = { status: "complete", startedAt: new Date(startedAt).toISOString(), finishedAt: now(), outputRoot, eventPath, snapshotPath, responseRoot: includeSensitive ? responseRoot : null, screenshotRoot: includeSensitive ? screenshotRoot : null, responseCount, snapshotCount, screenshotCount, failures, sensitivity: includeSensitive ? "raw_sensitive" : "redacted" };
writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
process.stdout.write(`${JSON.stringify(summary)}\n`);
