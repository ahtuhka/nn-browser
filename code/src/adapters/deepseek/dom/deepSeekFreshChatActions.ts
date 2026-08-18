import { stableHash } from "../../../prompts/stableHash";
import { countDeepSeekAssistantAnswers } from "../page-recognition/readDeepSeekPage";
import { DEEPSEEK_DOM_SIGNATURES as S, DEEPSEEK_VISIBLE_TEXT_PATTERNS as TEXT_PATTERNS } from "../dom-signatures/deepseekDomSignatures";

export type DeepSeekFreshChatActionResult =
  | { ok: true; diagnostics: string[]; evidenceRefs: string[] }
  | { ok: false; reason: string; diagnostics: string[]; evidenceRefs: string[] };

export async function ensureDeepSeekFreshChat(document: Document, timeoutMs: number, pollIntervalMs: number, throwIfCancelled: () => void = () => undefined): Promise<DeepSeekFreshChatActionResult> {
  const evidenceRefs = [`deepseek_fresh_chat_reset:${pageFingerprint(document)}`];
  if (!needsFreshChatReset(document)) return { ok: true, diagnostics: ["fresh_chat_already_ready"], evidenceRefs };

  const newChat = findNewChatButton(document);
  if (!newChat) return { ok: false, reason: "fresh_chat_unavailable", diagnostics: ["new_chat_control_missing"], evidenceRefs };

  const before = pageFingerprint(document);
  throwIfCancelled();
  dispatchPointerEvents(newChat);
  const ready = await waitFor(() => {
    const composer = composerText(document);
    const answerCount = countDeepSeekAssistantAnswers(document);
    return answerCount === 0 && !composer && pageFingerprint(document) !== before;
  }, timeoutMs, pollIntervalMs, throwIfCancelled);

  return ready
    ? { ok: true, diagnostics: ["new_chat_clicked", "fresh_chat_ready_after_reset"], evidenceRefs }
    : { ok: false, reason: "fresh_chat_not_ready_after_new_chat", diagnostics: ["new_chat_clicked", "fresh_chat_reset_timeout"], evidenceRefs };
}

async function waitFor(read: () => boolean, timeoutMs: number, pollIntervalMs: number, throwIfCancelled: () => void): Promise<boolean> {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  do {
    throwIfCancelled();
    if (read()) return true;
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    throwIfCancelled();
  } while (Date.now() < deadline);
  return read();
}

function needsFreshChatReset(document: Document): boolean {
  return countDeepSeekAssistantAnswers(document) > 0
    || TEXT_PATTERNS.activeConversationPath.test(pageUrl(document))
    || Boolean(composerText(document));
}

function findNewChatButton(document: Document): HTMLElement | null {
  const candidates = Array.from(document.querySelectorAll<HTMLElement>(S.newChatControl))
    .filter((node) => TEXT_PATTERNS.newChatControlText.test(normalize(node.textContent ?? "")));
  return candidates.find((node) => node.tagName.toLowerCase() !== "a") ?? candidates[0] ?? null;
}

function composerText(document: Document): string | null {
  const node = document.querySelector(S.composer);
  if (!node) return null;
  const value = "value" in node ? String((node as HTMLTextAreaElement).value) : node.textContent ?? "";
  return normalize(value) || null;
}

function pageFingerprint(document: Document): string {
  return `${pageUrl(document)}:${countDeepSeekAssistantAnswers(document)}:${stableHash(composerText(document) ?? "")}`;
}

function pageUrl(document: Document): string {
  return document.defaultView?.location?.href ?? document.URL ?? "";
}

function dispatchPointerEvents(target: HTMLElement): void {
  target.dispatchEvent(createEvent(target, "mousedown"));
  target.dispatchEvent(createEvent(target, "mouseup"));
  if (typeof target.click === "function") target.click();
  else target.dispatchEvent(createEvent(target, "click"));
}

function createEvent(target: Element, type: string): Event {
  const view = target.ownerDocument.defaultView;
  const EventCtor = view?.Event ?? Event;
  return new EventCtor(type, { bubbles: true, cancelable: true });
}

function normalize(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}
