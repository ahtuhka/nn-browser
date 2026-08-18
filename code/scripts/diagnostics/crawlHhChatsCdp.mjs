import { createWriteStream, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { diagnosticOutputRoot, redactDiagnosticText, redactUrl, requireSensitiveDiagnosticOptIn, writeDiagnosticManifest } from "./diagnosticPrivacy.mjs";

const port = Number(process.argv[2] ?? 9222);
const requestedTargetId = process.argv[3];
const maxChats = Number(process.argv[4] ?? Number.POSITIVE_INFINITY);
const includeMessageText = requireSensitiveDiagnosticOptIn("--include-message-text");
if (includeMessageText) process.stderr.write("WARNING: --include-message-text stores private HH conversations. Retain and share the output only deliberately.\n");
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outputRoot = join(diagnosticOutputRoot(), `NN_HH_all_chats_${stamp}`);
const chatPath = join(outputRoot, "chats.jsonl");
const discoveryPath = join(outputRoot, "discovery.json");
const statusPath = join(outputRoot, "status.json");
const summaryPath = join(outputRoot, "summary.json");
mkdirSync(outputRoot, { recursive: true });
writeDiagnosticManifest(outputRoot, { kind: "hh_chat_crawl", sensitive: includeMessageText });
const chatOutput = createWriteStream(chatPath, { encoding: "utf8" });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const now = () => new Date().toISOString();

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.nextId = 0;
    this.pending = new Map();
  }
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
  close() { try { this.ws.close(); } catch {} }
}

async function targets() {
  return fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
}

const target = (await targets()).find((item) => item.type === "page"
  && item.url.startsWith("https://hh.ru/")
  && (!requestedTargetId || item.id === requestedTargetId || item.id.startsWith(requestedTargetId)));
if (!target) throw new Error("hh_target_missing");
const cdp = new Cdp(target.webSocketDebuggerUrl);
await cdp.open();
await Promise.all([cdp.send("Runtime.enable"), cdp.send("Page.enable"), cdp.send("Network.enable")]);

async function evaluate(expression) {
  const result = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? "evaluate_failed");
  return result.result?.value;
}

async function waitFor(expression, timeoutMs, intervalMs = 150) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      last = await evaluate(expression);
      if (last) return last;
    } catch {}
    await sleep(intervalMs);
  }
  return last;
}

const startedAt = Date.now();
function status(value) {
  const document = { updatedAt: now(), elapsedMs: Date.now() - startedAt, outputRoot, ...value };
  writeFileSync(statusPath, JSON.stringify(document, null, 2));
  return document;
}

status({ phase: "opening_chat_list", completed: 0, errors: 0 });
await cdp.send("Page.bringToFront");
await cdp.send("Page.navigate", { url: "https://hh.ru/chat" });
const listReady = await waitFor(`(() => {
  const links = [...document.querySelectorAll('[data-qa^="chatik-open-chat-"]')].filter((node) => node.getBoundingClientRect().height > 0);
  const empty = [...document.querySelectorAll('[data-qa="chatik-no-chats"],[data-qa="chatik-zero-state"]')].some((node) => node.getBoundingClientRect().height > 0);
  return links.length || empty ? { links: links.length, empty } : null;
})()`, 20_000);
if (!listReady) throw new Error("chat_list_not_ready");

const discovered = new Map();
async function observeList() {
  return evaluate(`(() => {
    const anchors = [...document.querySelectorAll('[data-qa^="chatik-open-chat-"]')].filter((node) => node.getBoundingClientRect().height > 0);
    const first = anchors[0];
    const scroller = first?.parentElement?.parentElement?.parentElement;
    return {
      scrollTop: scroller?.scrollTop ?? 0, scrollHeight: scroller?.scrollHeight ?? 0, clientHeight: scroller?.clientHeight ?? 0,
      items: anchors.map((node) => {
        const rowStyle = node.parentElement?.getAttribute('style') || '';
        const position = Number(/translateY\\(([-0-9.]+)px\\)/.exec(rowStyle)?.[1] ?? 0);
        const text = (node.innerText || node.textContent || '').replace(/\\s+/g, ' ').trim();
        return { id: (node.getAttribute('data-qa') || '').split('-').at(-1), position, href: node.href, text };
      }),
    };
  })()`);
}

let stableBottomRounds = 0;
let discoverySteps = 0;
while (discoverySteps < 500 && stableBottomRounds < 4) {
  const observation = await observeList();
  for (const item of observation.items ?? []) discovered.set(item.id, item);
  const maxTop = Math.max(0, observation.scrollHeight - observation.clientHeight);
  const atBottom = observation.scrollTop >= maxTop - 5;
  const beforeHeight = observation.scrollHeight;
  const nextTop = atBottom ? observation.scrollHeight : Math.min(maxTop, observation.scrollTop + Math.max(320, observation.clientHeight * 0.72));
  await evaluate(`(() => {
    const first = document.querySelector('[data-qa^="chatik-open-chat-"]');
    const scroller = first?.parentElement?.parentElement?.parentElement;
    if (!scroller) return false;
    scroller.scrollTop = ${nextTop}; scroller.dispatchEvent(new Event('scroll', { bubbles: true })); return true;
  })()`);
  await sleep(atBottom ? 900 : 90);
  const after = await observeList();
  for (const item of after.items ?? []) discovered.set(item.id, item);
  if (atBottom && after.scrollHeight <= beforeHeight) stableBottomRounds += 1;
  else stableBottomRounds = 0;
  discoverySteps += 1;
  if (discoverySteps % 10 === 0) status({ phase: "discovering", discovered: discovered.size, listHeight: after.scrollHeight, discoverySteps, completed: 0, errors: 0 });
}

let finalList = await observeList();
const expected = Math.round(finalList.scrollHeight / 80);
for (let top = 0; top <= Math.max(0, finalList.scrollHeight - finalList.clientHeight); top += Math.max(320, finalList.clientHeight * 0.72)) {
  await evaluate(`(() => { const first=document.querySelector('[data-qa^="chatik-open-chat-"]'); const s=first?.parentElement?.parentElement?.parentElement; if(!s)return false; s.scrollTop=${top}; s.dispatchEvent(new Event('scroll',{bubbles:true})); return true; })()`);
  await sleep(55);
  const observation = await observeList();
  for (const item of observation.items ?? []) discovered.set(item.id, item);
}
const ordered = [...discovered.values()].sort((left, right) => left.position - right.position);
const persistedDiscovery = includeMessageText ? ordered : ordered.map((item) => ({
  id: item.id,
  position: item.position,
  href: redactUrl(item.href),
  text: redactDiagnosticText(item.text),
}));
writeFileSync(discoveryPath, JSON.stringify({ capturedAt: now(), expected, discovered: ordered.length, discoverySteps, items: persistedDiscovery }, null, 2));
status({ phase: "crawling", expected, discovered: ordered.length, completed: 0, errors: 0 });

const errors = [];
let completed = 0;
let totalMessages = 0;
let historiesExpanded = 0;
const chats = ordered.slice(0, maxChats);

for (let index = 0; index < chats.length; index += 1) {
  const chat = chats[index];
  const chatStartedAt = Date.now();
  try {
    let clicked;
    try {
      clicked = await evaluate(`(async () => {
      const wanted = ${JSON.stringify(chat.id)};
      const first = document.querySelector('[data-qa^="chatik-open-chat-"]');
      const scroller = first?.parentElement?.parentElement?.parentElement;
      if (!scroller) return { clicked: false, reason: 'list_scroller_missing' };
      scroller.scrollTop = Math.max(0, ${chat.position} - 160); scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 90));
      const node = document.querySelector('[data-qa="chatik-open-chat-' + wanted + '"]');
      if (!node) return { clicked: false, reason: 'virtual_row_missing', top: scroller.scrollTop };
      node.click(); return { clicked: true, text: (node.innerText || '').replace(/\\s+/g, ' ').trim() };
      })()`);
    } catch (error) {
      if (/Promise was collected/i.test(String(error?.message ?? error))) clicked = { clicked: true, contextReloaded: true };
      else throw error;
    }
    if (!clicked?.clicked) throw new Error(clicked?.reason ?? "chat_click_failed");
    const ready = await waitFor(`(() => {
      if (!location.pathname.endsWith('/${chat.id}')) return null;
      const exactMessages = [...document.querySelectorAll('[data-qa^="chatik-chat-message-"]')].filter((node) => /^chatik-chat-message-\\d+$/.test(node.getAttribute('data-qa') || ''));
      const participant = document.querySelector('[data-qa="participant-info-details"]');
      const explicitState = document.querySelector('[data-qa*="zero" i],[data-qa*="empty" i],[data-qa*="error" i]');
      return exactMessages.length || participant || explicitState ? { messages: exactMessages.length } : null;
    })()`, 12_000);
    if (!ready) throw new Error("chat_content_not_ready");

    let historyRounds = 0;
    let stableHistoryRounds = 0;
    let previousSignature = "";
    while (historyRounds < 60 && stableHistoryRounds < 3) {
      const history = await evaluate(`(() => {
        const messages = [...document.querySelectorAll('[data-qa^="chatik-chat-message-"]')].filter((node) => /^chatik-chat-message-\\d+$/.test(node.getAttribute('data-qa') || ''));
        const scroller = messages[0]?.parentElement?.parentElement;
        if (!scroller) return { count: messages.length, signature: messages.map((node) => node.getAttribute('data-qa')).join('|'), noScroller: true };
        scroller.scrollTop = -scroller.scrollHeight; scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
        return { count: messages.length, height: scroller.scrollHeight, top: scroller.scrollTop, signature: messages.map((node) => node.getAttribute('data-qa')).join('|') };
      })()`);
      await sleep(420);
      if (history.signature === previousSignature) stableHistoryRounds += 1;
      else { previousSignature = history.signature; stableHistoryRounds = 0; }
      historyRounds += 1;
    }
    historiesExpanded += historyRounds > 1 ? 1 : 0;

    const snapshot = await evaluate(`(() => {
      const exactMessages = [...document.querySelectorAll('[data-qa^="chatik-chat-message-"]')].filter((node) => /^chatik-chat-message-\\d+$/.test(node.getAttribute('data-qa') || ''));
      const text = (node) => (node?.innerText || node?.textContent || '').replace(/\\s+/g, ' ').trim();
      const participant = document.querySelector('[data-qa="participant-info-details"]');
      const vacancy = document.querySelector('[data-qa="chatik-header-vacancy-link"]');
      const composer = document.querySelector('[data-qa="chatik-new-message-text"],textarea,[contenteditable="true"]');
      return {
        capturedAt: new Date().toISOString(), url: location.href, title: document.title,
        display: { participant: text(participant), participantHref: participant?.href ?? null, activity: text(document.querySelector('[data-qa="chatik-user-activity-time"]')), vacancy: text(vacancy), vacancyHref: vacancy?.href ?? null },
        permissions: { composerPresent: Boolean(composer), composerDisabled: Boolean(composer?.disabled || composer?.getAttribute('aria-disabled') === 'true'), sendFilePresent: Boolean(document.querySelector('[data-qa="upload-file-button"],[data-qa="upload-file-input"]')), callPresent: Boolean(document.querySelector('[data-qa*="call" i]')) },
        quickReplies: [...document.querySelectorAll('button')].filter((node) => node.getBoundingClientRect().height > 0 && /suggest|quick|reply/i.test(node.className || '')).map(text).filter(Boolean),
        messages: exactMessages.map((node) => {
          const wrapper = node.querySelector('[data-qa="chat-bubble-wrapper"]');
          const links = [...node.querySelectorAll('a')].map((anchor) => ({ text: text(anchor), href: anchor.href }));
          return { id: (node.getAttribute('data-qa') || '').split('-').at(-1), text: text(node), author: text(node.querySelector('[data-qa="chat-bubble-author-name"]')), time: text(node.querySelector('[data-qa="chat-buble-display-time"]')), read: Boolean(node.querySelector('[data-qa="chat-bubble-icon-read"]')), direction: /outgoing|message_my/.test(wrapper?.className || node.innerHTML) ? 'outgoing' : /incoming/.test(wrapper?.className || node.innerHTML) ? 'incoming' : 'unknown', links, dataQa: [...new Set([...node.querySelectorAll('[data-qa]')].map((item) => item.getAttribute('data-qa')).filter(Boolean))] };
        }),
        visibleStateText: [...document.querySelectorAll('[data-qa*="zero" i],[data-qa*="empty" i],[data-qa*="error" i]')].filter((node) => node.getBoundingClientRect().height > 0).map(text).filter(Boolean),
      };
    })()`);
    totalMessages += snapshot.messages.length;
    const persistedSnapshot = includeMessageText ? snapshot : {
      ...snapshot,
      url: redactUrl(snapshot.url),
      title: redactDiagnosticText(snapshot.title),
      display: snapshot.display ? {
        participant: redactDiagnosticText(snapshot.display.participant),
        participantHref: snapshot.display.participantHref ? redactUrl(snapshot.display.participantHref) : null,
        activity: redactDiagnosticText(snapshot.display.activity),
        vacancy: redactDiagnosticText(snapshot.display.vacancy),
        vacancyHref: snapshot.display.vacancyHref ? redactUrl(snapshot.display.vacancyHref) : null,
      } : null,
      quickReplies: snapshot.quickReplies?.map(redactDiagnosticText) ?? [],
      messages: snapshot.messages.map((message) => ({
        ...message,
        text: redactDiagnosticText(message.text),
        author: redactDiagnosticText(message.author),
        links: message.links.map((link) => ({ text: redactDiagnosticText(link.text), href: redactUrl(link.href) })),
      })),
      visibleStateText: snapshot.visibleStateText?.map(redactDiagnosticText) ?? [],
    };
    chatOutput.write(`${JSON.stringify({ index, list: includeMessageText ? chat : { ...chat, text: redactDiagnosticText(chat.text), href: redactUrl(chat.href) }, clicked, ready, historyRounds, durationMs: Date.now() - chatStartedAt, ...persistedSnapshot })}\n`);
    completed += 1;
  } catch (error) {
    const failure = { index, chatId: chat.id, position: chat.position, at: now(), error: String(error?.message ?? error), durationMs: Date.now() - chatStartedAt };
    errors.push(failure);
    chatOutput.write(`${JSON.stringify({ kind: "error", ...failure })}\n`);
  }
  if (completed % 5 === 0 || errors.length || index === chats.length - 1) {
    const state = status({ phase: "crawling", expected, discovered: ordered.length, targetChats: chats.length, currentIndex: index, lastChatId: chat.id, completed, errors: errors.length, totalMessages, historiesExpanded });
    if (completed % 25 === 0 || index === chats.length - 1) process.stdout.write(`${JSON.stringify(state)}\n`);
  }
}

await new Promise((resolve) => chatOutput.end(resolve));
const summary = { status: "complete", startedAt: new Date(startedAt).toISOString(), finishedAt: now(), durationMs: Date.now() - startedAt, outputRoot, chatPath, discoveryPath, statusPath, expected, discovered: ordered.length, targetChats: chats.length, completed, errors, totalMessages, historiesExpanded };
writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
writeFileSync(statusPath, JSON.stringify({ phase: "complete", updatedAt: now(), ...summary }, null, 2));
process.stdout.write(`${JSON.stringify(summary)}\n`);
cdp.close();
setTimeout(() => process.exit(0), 50);
