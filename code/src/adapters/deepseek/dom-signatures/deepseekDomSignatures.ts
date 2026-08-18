export const DEEPSEEK_DOM_ATTRIBUTES = {
  ariaChecked: "aria-checked",
  ariaPressed: "aria-pressed",
  assistantAuthorRole: "data-message-author-role",
  responseMode: "data-model-type",
} as const;

export const DEEPSEEK_DOM_TEXT_SIGNATURES = {
  composerPlaceholder: "Message DeepSeek",
} as const;

export const DEEPSEEK_ROLE_VALUES = {
  assistant: "assistant",
} as const;

export const DEEPSEEK_RESPONSE_MODE_VALUES = {
  instant: "default",
  expert: "expert",
} as const;

export const DEEPSEEK_TOGGLE_LABELS = {
  deepThink: "DeepThink",
  search: "Search",
} as const;

export type DeepSeekToggleLabel = (typeof DEEPSEEK_TOGGLE_LABELS)[keyof typeof DEEPSEEK_TOGGLE_LABELS];

export const DEEPSEEK_DOM_SIGNATURES = {
  composer: `textarea[placeholder="${DEEPSEEK_DOM_TEXT_SIGNATURES.composerPlaceholder}"], textarea[name="search"], textarea, [contenteditable="true"]`,
  submit: 'button[type="submit"], button[aria-label*="Send" i], button[aria-label*="submit" i]',
  sendCandidateControls: '[role="button"], button',
  assistantMain: `.ds-assistant-message-main-content, [${DEEPSEEK_DOM_ATTRIBUTES.assistantAuthorRole}="${DEEPSEEK_ROLE_VALUES.assistant}"]`,
  assistant: `.ds-markdown, [${DEEPSEEK_DOM_ATTRIBUTES.assistantAuthorRole}="${DEEPSEEK_ROLE_VALUES.assistant}"]`,
  stop: 'button[aria-label*="Stop" i], button[aria-label*="停止" i], [role="button"][aria-label*="Stop" i], [role="button"][aria-label*="停止" i]',
  login: 'input[type="password"], a[href*="login"], button',
  technicalError: '._sri-ck, [class*="error"]',
  newChatControl: 'button,[role="button"],a',
  responseModeRadio: `[${DEEPSEEK_DOM_ATTRIBUTES.responseMode}][role="radio"]`,
  settingsToggle: `[${DEEPSEEK_DOM_ATTRIBUTES.ariaPressed}]`,
} as const;

export function deepSeekResponseModeSelector(mode: keyof typeof DEEPSEEK_RESPONSE_MODE_VALUES): string {
  return `[${DEEPSEEK_DOM_ATTRIBUTES.responseMode}="${DEEPSEEK_RESPONSE_MODE_VALUES[mode]}"][role="radio"]`;
}

export const DEEPSEEK_VISIBLE_TEXT_SIGNATURES = {
  completionFooter: "AI-generated, for reference only",
  localRefusal: "Sorry, that's beyond my current scope. Let’s talk about something else.",
  providerRateLimitTooFrequent: "Messages too frequent. Try again later.",
  providerBusyInstantMode: "Server is busy. Try again later, or use Instant Mode.",
  providerVerificationGate: "One more step before you proceed...",
  accountSuspended: "Due to violation of user policies, your account has been suspended",
} as const;

export const DEEPSEEK_VISIBLE_TEXT_PATTERNS = {
  completionFooter: /AI-generated, for reference only/i,
  loginGate: /sign in|log in|login|password|войти|авториза/i,
  technicalError: /unable to load page resources|refresh and try again|页面资源加载异常|technical error/i,
  genericErrorText: /error|ошиб|异常|unable/i,
  providerRateLimitTooFrequent: /messages too frequent\.?\s*try again later\.?/i,
  providerBusyInstantMode: /server is busy\.?\s*try again later,?\s*or use instant mode\.?/i,
  providerVerificationGate: /one more step before you proceed|verify you are human/i,
  accountSuspended: /due\s+to\s+violation\s+of\s+user\s+policies,?\s*your\s+account\s+has\s+been\s+suspended(?:\s+until\s+([a-z]+\s+\d{1,2},\s+\d{4}(?:\s+at)?\s+\d{1,2}:\d{2}(?:\s*[ap]m)?))?/i,
  activeConversationPath: /\/a\/chat\/s\//,
  newChatControlText: /^new chat$/i,
} as const;

export function hasVisibleDeepSeekStop(document: Document): boolean {
  return Array.from(document.querySelectorAll(DEEPSEEK_DOM_SIGNATURES.stop)).some((node) => {
    for (let current: Element | null = node; current; current = current.parentElement) {
      if (current.hasAttribute("hidden") || current.getAttribute("aria-hidden") === "true") return false;
      const inline = (current as HTMLElement).style;
      if (inline?.display === "none" || inline?.visibility === "hidden" || inline?.visibility === "collapse") return false;
      const view = current.ownerDocument.defaultView;
      const computed = typeof view?.getComputedStyle === "function" ? view.getComputedStyle(current) : null;
      if (computed?.display === "none" || computed?.visibility === "hidden" || computed?.visibility === "collapse") return false;
    }
    return true;
  });
}

export function readDeepSeekAccountSuspension(text: string): { retryAt?: string } | null {
  const match = DEEPSEEK_VISIBLE_TEXT_PATTERNS.accountSuspended.exec(text.replace(/\s+/g, " ").trim());
  if (!match) return null;
  const dateText = match[1]?.replace(/\s+at\s+/i, " ");
  const timestamp = dateText ? Date.parse(dateText) : Number.NaN;
  return Number.isFinite(timestamp) ? { retryAt: new Date(timestamp).toISOString() } : {};
}

export function deepSeekVisibleTextEvidenceRef(kind: keyof Pick<typeof DEEPSEEK_VISIBLE_TEXT_SIGNATURES, "providerRateLimitTooFrequent" | "providerBusyInstantMode" | "providerVerificationGate" | "accountSuspended">): string {
  return `deepseek_text:${DEEPSEEK_VISIBLE_TEXT_SIGNATURES[kind]}`;
}
