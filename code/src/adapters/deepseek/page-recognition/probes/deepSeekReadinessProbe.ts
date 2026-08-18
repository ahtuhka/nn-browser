import { readDeepSeekAccountSuspension } from "../../dom-signatures/deepseekDomSignatures";

export type DeepSeekReadinessInspection = {
  status: "ready" | "login_required" | "busy" | "cooldown" | "unavailable";
  reason?: "account_suspended" | "login_required" | "generation_in_progress" | "probe_failed" | "composer_missing";
  retryAt?: string;
};

export const DEEPSEEK_READINESS_PROBE = `(() => {
  /* nn-deepseek-readiness */
  const visible = (node) => {
    if (!(node instanceof HTMLElement) || !node.isConnected || node.closest('[hidden],[aria-hidden="true"],[inert]')) return false;
    const style = getComputedStyle(node);
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity || 1) !== 0 && node.getClientRects().length > 0;
  };
  const disabled = (node) => node.matches(':disabled,[aria-disabled="true"],[readonly]') || Boolean(node.closest('fieldset:disabled'));
  const composers = [...document.querySelectorAll('textarea[placeholder="Message DeepSeek"],textarea[name="search"],[contenteditable="true"][role="textbox"]')];
  const visibleComposer = composers.find(visible);
  const composerReady = Boolean(visibleComposer && !disabled(visibleComposer));
  const authNodes = [...document.querySelectorAll('input[type="password"],a[href*="login" i],a[href*="signin" i],button,[role="button"]')];
  const loginGate = !visibleComposer && authNodes.some((node) => visible(node) && (node.matches('input[type="password"],a[href*="login" i],a[href*="signin" i]') || /^(sign in|log in|login|войти)$/iu.test((node.textContent || '').trim())));
  const generationInProgress = [...document.querySelectorAll('button,[role="button"]')].some((node) => visible(node) && /^(stop|остановить)$/iu.test((node.getAttribute('aria-label') || node.textContent || '').trim()));
  const visibleText = (document.body?.innerText || '').replace(/\\s+/g, ' ').trim();
  const accountSuspensionText = visibleText.match(/due\\s+to\\s+violation\\s+of\\s+user\\s+policies,?\\s*your\\s+account\\s+has\\s+been\\s+suspended(?:\\s+until\\s+[a-z]+\\s+\\d{1,2},\\s+\\d{4}(?:\\s+at)?\\s+\\d{1,2}:\\d{2}(?:\\s*[ap]m)?)?/iu)?.[0] || null;
  return { composerReady, loginGate, generationInProgress, composerVisible: Boolean(visibleComposer), accountSuspensionText };
})()`;

export function parseDeepSeekReadinessProbe(value: unknown): DeepSeekReadinessInspection {
  if (!value || typeof value !== "object") return { status: "unavailable", reason: "probe_failed" };
  const probe = value as Record<string, unknown>;
  const suspension = typeof probe.accountSuspensionText === "string" ? readDeepSeekAccountSuspension(probe.accountSuspensionText) : null;
  if (suspension) return { status: "cooldown", reason: "account_suspended", ...(suspension.retryAt ? { retryAt: suspension.retryAt } : {}) };
  if (probe.loginGate === true) return { status: "login_required", reason: "login_required" };
  if (probe.generationInProgress === true || (probe.composerVisible === true && probe.composerReady !== true)) return { status: "busy", reason: "generation_in_progress" };
  if (probe.composerReady === true) return { status: "ready" };
  return { status: "unavailable", reason: "composer_missing" };
}
