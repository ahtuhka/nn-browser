import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { diagnosticOutputRoot, redactDiagnosticText, redactPageSnapshot, redactUrl, requireSensitiveDiagnosticOptIn, writeDiagnosticManifest } from "./diagnosticPrivacy.mjs";

const port = Number(process.env.NN_CDP_PORT ?? 9222);
const [command = "list", requestedTarget = "", ...args] = process.argv.slice(2);
const includePageText = requireSensitiveDiagnosticOptIn("--include-page-text");
if (includePageText) process.stderr.write("WARNING: --include-page-text stores visible private HH page text and screenshots.\n");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class Cdp {
  constructor(url) { this.ws = new WebSocket(url); this.nextId = 0; this.pending = new Map(); }
  async open() {
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
      this.ws.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (!message.id || !this.pending.has(message.id)) return;
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(`${message.error.code}:${message.error.message}`));
        else pending.resolve(message.result ?? {});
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
  close() { this.ws.close(); }
}

const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
if (command === "list") {
  process.stdout.write(JSON.stringify(targets.filter((target) => ["page", "iframe"].includes(target.type)).map(({ id, type, title, url }) => ({
    id,
    type,
    title: includePageText ? title : redactDiagnosticText(title),
    url: includePageText ? url : redactUrl(url),
  })), null, 2));
  process.exit(0);
}
const target = targets.find((item) => item.type === "page" && (item.id === requestedTarget || item.id.startsWith(requestedTarget)));
if (!target) throw new Error(`target_not_found:${requestedTarget}`);
const cdp = new Cdp(target.webSocketDebuggerUrl);
await cdp.open();
await Promise.all([cdp.send("Runtime.enable"), cdp.send("Page.enable"), cdp.send("Network.enable")]);

async function evaluate(expression, contextId) {
  const result = await cdp.send("Runtime.evaluate", { expression, contextId, returnByValue: true, awaitPromise: true, userGesture: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? "evaluate_failed");
  return result.result?.value;
}
function flattenFrames(tree) {
  return [tree.frame, ...(tree.childFrames ?? []).flatMap(flattenFrames)];
}
async function waitReady(timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let stableSince = 0;
  let previous = "";
  while (Date.now() < deadline) {
    const state = await evaluate(`JSON.stringify({ readyState: document.readyState, url: location.href, textLength: (document.body?.innerText || '').length, resources: performance.getEntriesByType('resource').length })`);
    if (state === previous) stableSince ||= Date.now(); else { previous = state; stableSince = 0; }
    if (JSON.parse(state).readyState === "complete" && stableSince && Date.now() - stableSince >= 800) return JSON.parse(state);
    await sleep(200);
  }
  return JSON.parse(previous || "{}");
}

let result;
if (command === "activate") {
  await cdp.send("Page.bringToFront");
  result = true;
} else if (command === "emulate") {
  const width = Math.max(320, Number(args[0] ?? 760));
  const height = Math.max(480, Number(args[1] ?? 900));
  const deviceScaleFactor = Math.max(0.5, Number(args[2] ?? 1));
  await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor, mobile: false });
  result = { width, height, deviceScaleFactor };
} else if (command === "reset-emulation") {
  await cdp.send("Emulation.clearDeviceMetricsOverride");
  result = true;
} else if (command === "frame-tree") {
  result = await cdp.send("Page.getFrameTree");
} else if (command === "wheel") {
  const x = Number(args[0]);
  const y = Number(args[1]);
  const deltaY = Number(args[2]);
  const count = Number(args[3] ?? 1);
  await cdp.send("Page.bringToFront");
  for (let index = 0; index < count; index += 1) {
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY });
    await sleep(80);
  }
  result = { x, y, deltaY, count };
} else if (command === "navigate") {
  const url = args.join(" ");
  await cdp.send("Page.bringToFront");
  const navigation = await cdp.send("Page.navigate", { url });
  result = { navigation, ready: await waitReady() };
} else if (command === "click-text") {
  const wanted = args.join(" ");
  result = await evaluate(`(() => {
    const wanted = ${JSON.stringify(wanted)}.replace(/\\s+/g, ' ').trim().toLocaleLowerCase('ru');
    const visible = (node) => { const s = getComputedStyle(node); const r = node.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0; };
    const nodes = [...document.querySelectorAll('button,a,[role="button"],[role="tab"],[role="menuitem"],[role="option"],label')].filter(visible);
    const text = (node) => (node.innerText || node.textContent || node.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().toLocaleLowerCase('ru');
    const node = nodes.find((item) => text(item) === wanted) || nodes.find((item) => text(item).includes(wanted));
    if (!node) return { clicked: false, candidates: nodes.map((item) => text(item)).filter(Boolean).slice(0, 200) };
    node.scrollIntoView({ block: 'center', inline: 'center' }); node.click();
    return { clicked: true, tag: node.tagName.toLowerCase(), text: text(node), href: node.href || null, dataQa: node.getAttribute('data-qa') };
  })()`);
  result = { click: result, ready: await waitReady(8_000) };
} else if (command === "click-selector") {
  const selector = args[0];
  const index = Number(args[1] ?? 0);
  result = await evaluate(`(() => { const nodes = [...document.querySelectorAll(${JSON.stringify(selector)})]; const node = nodes[${index}]; if (!node) return { clicked: false, count: nodes.length }; node.scrollIntoView({ block: 'center', inline: 'center' }); node.click(); return { clicked: true, count: nodes.length, text: (node.innerText || node.textContent || '').trim().slice(0, 500) }; })()`);
  result = { click: result, ready: await waitReady(8_000) };
} else if (command === "eval") {
  result = await evaluate(Buffer.from(args[0] ?? "", "base64").toString("utf8"));
} else if (command === "frame-snapshot") {
  const urlFragment = args[0] ?? "chatik.hh.ru";
  const label = (args.slice(1).join(" ") || "frame").replace(/[^a-z0-9а-я._-]+/gi, "_").slice(0, 80);
  const frameTree = await cdp.send("Page.getFrameTree");
  const matchingFrames = flattenFrames(frameTree.frameTree).filter((item) => item.url.includes(urlFragment));
  const frame = matchingFrames.find((item) => item.parentId) ?? matchingFrames[0];
  if (!frame) throw new Error(`frame_not_found:${urlFragment}`);
  const world = await cdp.send("Page.createIsolatedWorld", { frameId: frame.id, worldName: "nn-hh-crm-diagnostic", grantUniveralAccess: false });
  const data = await evaluate(`(() => {
    const visible = (node) => { const s = getComputedStyle(node); const r = node.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0; };
    const text = (node) => (node.innerText || node.textContent || '').replace(/\\s+/g, ' ').trim();
    return { capturedAt:new Date().toISOString(), url:location.href, title:document.title, readyState:document.readyState,
      bodyText:(document.body?.innerText||'').slice(0,200000),
      interactives:[...document.querySelectorAll('a,button,input,textarea,select,[role="button"],[role="tab"],[role="menuitem"],[role="option"],[contenteditable="true"]')].filter(visible).slice(0,1000).map((node,index)=>({index,tag:node.tagName.toLowerCase(),text:text(node).slice(0,1000),ariaLabel:node.getAttribute('aria-label'),placeholder:node.getAttribute('placeholder'),title:node.getAttribute('title'),href:node.href||null,dataQa:node.getAttribute('data-qa'),testId:node.getAttribute('data-testid'),disabled:Boolean(node.disabled||node.getAttribute('aria-disabled')==='true')})),
      dataQa:[...new Set([...document.querySelectorAll('[data-qa]')].map(node=>node.getAttribute('data-qa')).filter(Boolean))].sort(),
      testIds:[...new Set([...document.querySelectorAll('[data-testid]')].map(node=>node.getAttribute('data-testid')).filter(Boolean))].sort(),
      classes:[...new Set([...document.querySelectorAll('*')].flatMap(node=>[...node.classList]).filter(value=>/chat|message|vacancy|employer|status|date|time|unread|attachment/i.test(value)))].sort().slice(0,1000),
      loaders:[...document.querySelectorAll('[aria-busy="true"],[role="progressbar"],[data-qa*="loading" i],[data-testid*="loading" i]')].filter(visible).map(node=>({text:text(node).slice(0,500),dataQa:node.getAttribute('data-qa'),testId:node.getAttribute('data-testid')})) };
  })()`, world.executionContextId);
  const root = join(diagnosticOutputRoot(), "NN_HH_CRM_manual");
  mkdirSync(root, { recursive: true });
  writeDiagnosticManifest(root, { kind: "hh_manual_frame", sensitive: includePageText });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const path = join(root, `${stamp}_${label}.json`);
  const persisted = includePageText ? data : redactPageSnapshot(data);
  writeFileSync(path, JSON.stringify({ frameId: frame.id, parentId: frame.parentId, ...persisted }, null, 2));
  result = { frameId: frame.id, url: redactUrl(data.url), bodyTextLength: data.bodyText.length, interactiveCount: data.interactives.length, dataQaCount: data.dataQa.length, testIdCount: data.testIds.length, loaderCount: data.loaders.length, jsonPath: path };
} else if (command === "snapshot") {
  const label = (args.join(" ") || "snapshot").replace(/[^a-z0-9а-я._-]+/gi, "_").slice(0, 80);
  const data = await evaluate(`(() => {
    const visible = (node) => { const s = getComputedStyle(node); const r = node.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0; };
    const text = (node) => (node.innerText || node.textContent || '').replace(/\\s+/g, ' ').trim();
    return { capturedAt: new Date().toISOString(), url: location.href, title: document.title, readyState: document.readyState,
      visibilityState: document.visibilityState, bodyText: (document.body?.innerText || '').slice(0, 200000),
      interactives: [...document.querySelectorAll('a,button,input,textarea,select,[role="button"],[role="tab"],[role="menuitem"],[role="option"],[contenteditable="true"]')].filter(visible).slice(0,1000).map((node,index)=>({index,tag:node.tagName.toLowerCase(),text:text(node).slice(0,500),ariaLabel:node.getAttribute('aria-label'),title:node.getAttribute('title'),href:node.href||null,dataQa:node.getAttribute('data-qa'),testId:node.getAttribute('data-testid'),disabled:Boolean(node.disabled||node.getAttribute('aria-disabled')==='true')})),
      dataQa:[...new Set([...document.querySelectorAll('[data-qa]')].map(node=>node.getAttribute('data-qa')).filter(Boolean))].sort(),
      testIds:[...new Set([...document.querySelectorAll('[data-testid]')].map(node=>node.getAttribute('data-testid')).filter(Boolean))].sort(),
      loaders:[...document.querySelectorAll('[aria-busy="true"],[role="progressbar"],[data-qa*="loading" i],[data-testid*="loading" i]')].filter(visible).map(node=>({text:text(node).slice(0,500),dataQa:node.getAttribute('data-qa'),testId:node.getAttribute('data-testid')})),
      navigation: performance.getEntriesByType('navigation')[0]?.toJSON?.() ?? null };
  })()`);
  const root = join(diagnosticOutputRoot(), "NN_HH_CRM_manual");
  mkdirSync(root, { recursive: true });
  writeDiagnosticManifest(root, { kind: "hh_manual_snapshot", sensitive: includePageText });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const base = join(root, `${stamp}_${label}`);
  const persisted = includePageText ? data : redactPageSnapshot(data);
  writeFileSync(`${base}.json`, JSON.stringify(persisted, null, 2));
  let screenshotPath = null;
  try {
    if (!includePageText) throw new Error("screenshot_requires_include_page_text");
    await cdp.send("Page.bringToFront");
    const shot = await Promise.race([
      cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }),
      sleep(4_000).then(() => { throw new Error("screenshot_timeout"); }),
    ]);
    screenshotPath = `${base}.png`;
    writeFileSync(screenshotPath, Buffer.from(shot.data, "base64"));
  } catch {}
  result = { url: redactUrl(data.url), bodyTextLength: data.bodyText.length, interactiveCount: data.interactives.length, dataQaCount: data.dataQa.length, testIdCount: data.testIds.length, loaderCount: data.loaders.length, jsonPath: `${base}.json`, screenshotPath };
} else {
  throw new Error(`unknown_command:${command}`);
}

process.stdout.write(JSON.stringify(result, null, 2));
cdp.close();
setTimeout(() => process.exit(0), 50);
