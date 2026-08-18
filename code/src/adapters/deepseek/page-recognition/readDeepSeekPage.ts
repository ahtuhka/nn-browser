import { stableHash } from "../../../prompts/stableHash";
import type { DeepSeekRunStageCommand } from "../contracts/deepseekCommands";
import type { BoundStableAnswer, DeepSeekPageObservation } from "../contracts/deepseekObservations";
import {
  DEEPSEEK_DOM_SIGNATURES as S,
  DEEPSEEK_VISIBLE_TEXT_PATTERNS as TEXT_PATTERNS,
  DEEPSEEK_VISIBLE_TEXT_SIGNATURES as TEXT_SIGNATURES,
  deepSeekVisibleTextEvidenceRef,
  hasVisibleDeepSeekStop,
  readDeepSeekAccountSuspension,
} from "../dom-signatures/deepseekDomSignatures";

export function readDeepSeekPageObservation(document: Document, command?: DeepSeekRunStageCommand): { observation: DeepSeekPageObservation; boundAnswer?: BoundStableAnswer } {
  const text = normalize(document.body?.textContent ?? "");
  const visibleText = readVisiblePageText(document);
  const composerNode = document.querySelector(S.composer);
  const composer = composerNode ? elementText(composerNode) : null;
  const answerRecords = readAssistantAnswers(document);
  const answers = answerRecords.map((record) => record.text);
  const latestRecord = answerRecords.at(-1) ?? null;
  const latest = latestRecord?.text ?? null;
  const latestHash = latest ? stableHash(latest) : undefined;
  const providerInterruptionSnapshot = readDeepSeekProviderInterruptionSnapshot(document);
  const assistantCountIncreased = Boolean(command && typeof command.preSubmitAssistantCount === "number" && answers.length > command.preSubmitAssistantCount);
  const staleForCommand = Boolean(command && latest && !assistantCountIncreased && (
    command.preSubmitLatestAssistantHash
      ? latestHash === command.preSubmitLatestAssistantHash
      : typeof command.preSubmitAssistantCount === "number" && answers.length <= command.preSubmitAssistantCount
  ));
  const providerInterruptionWasSubmittedBeforeCommand = Boolean(command && providerInterruptionSnapshot.latestText && (
    command.preSubmitLatestProviderInterruptionHash
      ? providerInterruptionSnapshot.latestHash === command.preSubmitLatestProviderInterruptionHash
      : typeof command.preSubmitProviderInterruptionCount === "number" && providerInterruptionSnapshot.count <= command.preSubmitProviderInterruptionCount
  ));
  const providerInterruptionIsStaleAssistantAnswer = Boolean(command && staleForCommand && providerInterruptionSnapshot.latestHash && latestHash && providerInterruptionSnapshot.latestHash === latestHash);
  const staleProviderInterruptionForCommand = providerInterruptionWasSubmittedBeforeCommand || providerInterruptionIsStaleAssistantAnswer;
  const waitingForStageClosure = Boolean(command && latest && !latestRecord?.hasCompletionFooter && !hasExpectedStageClosure(command.stage, latest));
  const assistantCountDidNotIncrease = Boolean(command && latest && typeof command.preSubmitAssistantCount === "number" && answers.length <= command.preSubmitAssistantCount);
  const latestReasoningInProgress = latestMarkdownIsReasoning(document, command);
  const generationInProgressObserved = Boolean(hasVisibleDeepSeekStop(document) || waitingForStageClosure || latestReasoningInProgress);
  const hasCurrentAnswerCandidate = Boolean(command && latest && !staleForCommand && !waitingForStageClosure && !latestReasoningInProgress);
  const providerInterruptionText = currentProviderInterruptionText({ pageText: text, latestProviderText: providerInterruptionSnapshot.latestText, staleProviderInterruptionForCommand, commandPresent: Boolean(command), composerPresent: composer !== null });
  const providerBusyInstantObserved = hasProviderBusyInstantOffer(providerInterruptionText) && !hasCurrentAnswerCandidate;
  const providerRateLimitObserved = hasProviderRateLimit(providerInterruptionText) && !hasCurrentAnswerCandidate;
  const providerVerificationGateObserved = hasProviderVerificationGate(visibleText);
  const providerVerificationGateBlocks = providerVerificationGateObserved && !hasCurrentAnswerCandidate;
  const accountSuspension = readDeepSeekAccountSuspension(visibleText);
  const activeConversation = TEXT_PATTERNS.activeConversationPath.test(document.defaultView?.location?.href ?? document.URL ?? "");
  const diagnostics = [!document.body && "document_body_missing", accountSuspension && "provider_account_suspended", providerBusyInstantObserved && "provider_busy_instant_available", providerBusyInstantObserved && "instant_mode_offered", providerRateLimitObserved && "provider_rate_limited_too_frequent", providerVerificationGateObserved && "provider_verification_gate", hasLogin(text, document) && "login_gate", hasTechnicalError(document) && "technical_error", generationInProgressObserved && "generation_in_progress", waitingForStageClosure && "stage_output_incomplete", latest && !command && "answer_unbound", staleForCommand && "answer_not_after_prompt", !staleForCommand && assistantCountDidNotIncrease && "assistant_count_not_increased_latest_hash_changed", command?.resumeWaitingOnly && !activeConversation && !latest && composer !== null && composer.length === 0 && !generationInProgressObserved && "chat_lost_or_unusable"].filter(Boolean) as string[];
  const observationName: DeepSeekPageObservation["observationName"] = accountSuspension ? "provider_blocker" : diagnostics.includes("provider_rate_limited_too_frequent") ? "provider_rate_limited_too_frequent" : diagnostics.includes("provider_busy_instant_available") ? "provider_busy_instant_available" : diagnostics.includes("login_gate") ? "login_gate" : diagnostics.includes("technical_error") ? "technical_error" : diagnostics.includes("generation_in_progress") ? "generation_in_progress" : providerVerificationGateBlocks ? "provider_blocker" : diagnostics.includes("chat_lost_or_unusable") ? "unusable_page" : diagnostics.includes("answer_not_after_prompt") ? "answer_unbound" : latest ? command ? "bound_stable_answer" : "answer_unbound" : composer !== null ? composer.length > 0 ? "prompt_inserted" : "fresh_chat_ready" : "unusable_page";
  const observation = {
    observationName,
    latestAssistantText: latest,
    composerText: composer,
    submitReady: Boolean(document.querySelector(S.submit)) && !diagnostics.includes("generation_in_progress"),
    generationInProgress: diagnostics.includes("generation_in_progress"),
    ...(accountSuspension?.retryAt ? { accountSuspendedUntil: accountSuspension.retryAt } : {}),
    diagnostics,
    evidenceRefs: [`deepseek_page:${stableHash(text.slice(0, 2000))}`, diagnostics.includes("chat_lost_or_unusable") ? "deepseek_state:chat_lost_or_unusable" : "", ...providerVisibleTextEvidenceRefs(`${providerInterruptionText} ${providerVerificationGateObserved || accountSuspension ? visibleText : ""}`)].filter(Boolean),
  };
  return { observation, boundAnswer: command && latest && observationName === "bound_stable_answer" ? bind(command, latest, answers.length) : undefined };
}

export function countDeepSeekAssistantAnswers(document: Document): number {
  return readAssistantAnswers(document).length;
}

export function readDeepSeekProviderInterruptionSnapshot(document: Document): { count: number; latestText?: string; latestHash?: string } {
  const texts = readProviderInterruptionTexts(document);
  const latestText = texts.at(-1);
  return { count: texts.length, latestText, latestHash: latestText ? stableHash(latestText) : undefined };
}

function bind(command: DeepSeekRunStageCommand, text: string, assistantAnswerIndex: number): BoundStableAnswer {
  return { aiTaskId: command.aiTaskId, operationId: command.operationId, stage: command.stage, attemptNumber: command.attemptNumber, text, answerHash: stableHash(text), bindingEvidence: { promptHash: command.promptHash, submittedPromptHash: command.promptHash, assistantAnswerIndex, preSubmitAssistantCount: command.preSubmitAssistantCount ?? Math.max(0, assistantAnswerIndex - 1), preSubmitLatestAssistantHash: command.preSubmitLatestAssistantHash, answerSourceMode: "assistant_main_final", stable: true } };
}

function firstText(node: Element | null): string | null {
  if (!node) return null;
  return assistantAnswerText(node) || null;
}

function elementText(node: Element): string {
  const value = "value" in node ? String((node as HTMLTextAreaElement).value) : node.textContent ?? "";
  return normalize(value);
}

function assistantAnswerText(node: Element): string {
  if ("value" in node) return normalizePreservingLines(String((node as HTMLTextAreaElement).value));
  const raw = node.textContent ?? "";
  if (/^[\[{]/u.test(raw.trim())) {
    const clone = node.cloneNode(true) as Element;
    for (const element of Array.from(clone.querySelectorAll("*"))) if ((element.textContent ?? "").trim() === "-") element.remove();
    return normalizePreservingLines(clone.textContent ?? "");
  }
  const chunks: string[] = [];
  appendVisibleText(node, chunks);
  return normalizePreservingLines(chunks.join(""));
}

const BLOCK_TEXT_TAGS = new Set(["ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "DD", "DIV", "DL", "DT", "FIELDSET", "FIGCAPTION", "FIGURE", "FOOTER", "FORM", "H1", "H2", "H3", "H4", "H5", "H6", "HEADER", "HR", "LI", "MAIN", "NAV", "OL", "P", "PRE", "SECTION", "TABLE", "TBODY", "TD", "TFOOT", "TH", "THEAD", "TR", "UL"]);

function appendVisibleText(node: Node, chunks: string[]): void {
  if (node.nodeType === 3) {
    chunks.push(node.textContent ?? "");
    return;
  }
  if (node.nodeType !== 1) return;
  const element = node as Element;
  const tag = element.tagName.toUpperCase();
  if (tag === "BR") {
    chunks.push("\n");
    return;
  }
  const isBlock = BLOCK_TEXT_TAGS.has(tag);
  if (tag === "LI") chunks.push("\n- ");
  else if (isBlock) chunks.push("\n");
  for (const child of Array.from(element.childNodes)) appendVisibleText(child, chunks);
  if (isBlock) chunks.push("\n");
}

function readAssistantAnswers(document: Document): Array<{ text: string; hasCompletionFooter: boolean }> {
  const primary = dedupeContainedNodes(Array.from(document.querySelectorAll(S.assistantMain)));
  const fallback = primary.length > 0 ? primary : dedupeContainedNodes(Array.from(document.querySelectorAll(S.assistant)));
  return fallback
    .filter((node, index, nodes) => !nodes.some((other, otherIndex) => otherIndex !== index && other.contains(node)))
    .map((node) => {
      const text = firstText(node);
      const messageText = normalize((node.closest(".ds-message") ?? node).textContent ?? "");
      return text ? { text, hasCompletionFooter: TEXT_PATTERNS.completionFooter.test(messageText) } : null;
    })
    .filter((record): record is { text: string; hasCompletionFooter: boolean } => Boolean(record));
}

function latestMarkdownIsReasoning(document: Document, command: DeepSeekRunStageCommand | undefined): boolean {
  const markdown = Array.from(document.querySelectorAll(S.assistant));
  const latest = markdown.at(-1);
  if (!latest || latest.matches(S.assistantMain)) return false;
  const text = firstText(latest);
  if (!text) return false;
  return command ? !hasExpectedStageClosure(command.stage, text) : true;
}

function dedupeContainedNodes(nodes: Element[]): Element[] {
  return nodes.filter((node, index) => !nodes.some((other, otherIndex) => otherIndex !== index && other.contains(node)));
}

function hasExpectedStageClosure(stage: DeepSeekRunStageCommand["stage"], text: string): boolean {
  if (isExactDeepSeekLocalRefusal(text)) return true;
  if (stage === "stage0_prompt_injection_sanitize") return /PROMPT_INJECTION_SANITIZE_END/.test(text);
  if (stage === "stage1_route_fit_capsule") return /FIT_CAPSULE_END/.test(text) && hasStage1RouteMarker(text);
  if (stage === "stage3_cover_letter") return /COVER_LETTER_FINISH/.test(text);
  if (stage === "contract_compile_from_profile") return /FIT_CONTRACT_END/.test(text);
  return true;
}

function hasStage1RouteMarker(text: string): boolean {
  return /(^|[^A-Z0-9_])ROUTE_(GOOD|MEH|BAD)(?=$|[^A-Z0-9_]|FIT_CAPSULE_START)/.test(text);
}

function isExactDeepSeekLocalRefusal(text: string): boolean {
  return normalize(text) === TEXT_SIGNATURES.localRefusal;
}

function hasLogin(text: string, document: Document): boolean {
  return TEXT_PATTERNS.loginGate.test(text) && Boolean(document.querySelector(S.login));
}

function hasTechnicalError(document: Document): boolean {
  const errorNodes = Array.from(document.querySelectorAll(S.technicalError));
  if (errorNodes.some((node) => !isIgnoredProviderInterruptionNode(node) && TEXT_PATTERNS.technicalError.test(elementText(node)))) return true;
  const root = documentTextRoot(document);
  if (!root) return false;
  const walker = document.createTreeWalker(root, 4);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (isIgnoredProviderInterruptionNode(node)) continue;
    const value = normalize(node.textContent ?? "");
    if (/^(?:technical error|unable to load page resources(?:\.?\s*refresh and try again\.?)?|页面资源加载异常)$/i.test(value)) return true;
  }
  return false;
}

function hasProviderBusyInstantOffer(text: string): boolean {
  return TEXT_PATTERNS.providerBusyInstantMode.test(text);
}

function hasProviderRateLimit(text: string): boolean {
  return TEXT_PATTERNS.providerRateLimitTooFrequent.test(text);
}

function hasProviderVerificationGate(text: string): boolean {
  return TEXT_PATTERNS.providerVerificationGate.test(text);
}

function currentProviderInterruptionText(input: { pageText: string; latestProviderText?: string; staleProviderInterruptionForCommand: boolean; commandPresent: boolean; composerPresent: boolean }): string {
  if (input.commandPresent) return input.latestProviderText && !input.staleProviderInterruptionForCommand ? input.latestProviderText : "";
  if (input.latestProviderText && hasProviderRateLimit(input.latestProviderText)) return input.latestProviderText;
  if (input.latestProviderText && input.composerPresent) return "";
  return input.latestProviderText ?? input.pageText;
}

function readProviderInterruptionTexts(document: Document): string[] {
  const root = documentTextRoot(document);
  if (!root) return [];
  const walker = document.createTreeWalker(root, 4);
  const texts: string[] = [];
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (isIgnoredProviderInterruptionNode(node)) continue;
    const value = normalize(node.textContent ?? "");
    if (hasProviderBusyInstantOffer(value) || hasProviderRateLimit(value)) texts.push(value);
  }
  return texts;
}

function readVisiblePageText(document: Document): string {
  const root = documentTextRoot(document);
  if (!root) return "";
  const walker = document.createTreeWalker(root, 4);
  const texts: string[] = [];
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (isIgnoredProviderInterruptionNode(node)) continue;
    texts.push(node.textContent ?? "");
  }
  return normalize(texts.join(" "));
}

function documentTextRoot(document: Document): Element | null {
  const bodyText = normalize(document.body?.textContent ?? "");
  return bodyText ? document.body : document.documentElement;
}

function isIgnoredProviderInterruptionNode(node: Node): boolean {
  let element = node.parentElement;
  while (element) {
    const tag = element.tagName.toUpperCase();
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "TEMPLATE" || tag === "TEXTAREA") return true;
    if (element.hasAttribute("hidden") || element.getAttribute("aria-hidden") === "true") return true;
    const style = (element.getAttribute("style") ?? "").replace(/\s+/g, "").toLowerCase();
    if (style.includes("display:none") || style.includes("visibility:hidden")) return true;
    element = element.parentElement;
  }
  return false;
}

function providerVisibleTextEvidenceRefs(text: string): string[] {
  return [
    hasProviderRateLimit(text) && deepSeekVisibleTextEvidenceRef("providerRateLimitTooFrequent"),
    hasProviderBusyInstantOffer(text) && deepSeekVisibleTextEvidenceRef("providerBusyInstantMode"),
    hasProviderVerificationGate(text) && deepSeekVisibleTextEvidenceRef("providerVerificationGate"),
    readDeepSeekAccountSuspension(text) && deepSeekVisibleTextEvidenceRef("accountSuspended"),
  ].filter(Boolean) as string[];
}

function normalize(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function normalizePreservingLines(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
