import { createHash } from "node:crypto";

// Форма поля без его значения: длина и класс символов. Нужна, чтобы понять, что
// именно поменял сайт, не записывая сам идентификатор.
function fieldShape(name: string, value: unknown): string {
  if (typeof value !== "string") return `${name}_${value === undefined ? "missing" : typeof value}`;
  if (!value) return `${name}_empty`;
  const kind = /^[0-9]+$/u.test(value) ? "digits" : /^[a-f0-9]+$/iu.test(value) ? "hex" : /^[a-z0-9_-]+$/iu.test(value) ? "alnum" : "mixed";
  return `${name}_${kind}${value.length}`;
}

export type HhCanonicalIdentityInspection = {
  status: "ready" | "login_required" | "attention_required" | "unavailable";
  reason?: string;
  subjectKey: string | null;
  // Кем сайт считает эту страницу: applicant, employer или anonymous. Не личные
  // данные, но именно этого не хватало, чтобы отличить «сайт сменил разметку» от
  // «страница открылась без входа».
  observedUserType?: string;
  observedIdentityShape?: string;
  accountFingerprint?: string;
};

export const HH_CANONICAL_IDENTITY_PROBE = `(() => {
  /* nn-hh-canonical-identity */
  const visible = (node) => {
    if (!(node instanceof HTMLElement) || !node.isConnected || node.closest('[hidden],[aria-hidden="true"],[inert]')) return false;
    const style = getComputedStyle(node);
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity || 1) !== 0 && node.getClientRects().length > 0;
  };
  const challenge = [...document.querySelectorAll('iframe[src*="captcha" i],[data-qa*="captcha" i],[class*="captcha" i]')].some(visible)
    || /(?:captcha|challenge)/iu.test(location.pathname);
  const loginGate = [...document.querySelectorAll('[data-qa="account-login-form"],input[type="password"],a[href*="login" i],button,[role="button"]')]
    .some((node) => visible(node) && (node.matches('[data-qa="account-login-form"],input[type="password"],a[href*="login" i]') || /^(войти|log in|sign in)$/iu.test((node.textContent || '').trim())))
    || /(?:^|\\/)(?:account\\/)?login(?:\\/|$)/iu.test(location.pathname);
  const vars = globalThis.globalVars;
  return {
    challenge,
    loginGate,
    identity: vars && typeof vars === 'object'
      ? { userType: vars.userType, cryptedUserId: vars.cryptedUserId, hhid: vars.hhid }
      : null,
  };
})()`;

// Отпечаток аккаунта — хэш его номера. Номер сайт отдаёт даже тогда, когда
// перестал отдавать crypted-идентификатор, и по отпечатку видно, тот же это
// аккаунт или уже другой. Самого номера мы нигде не храним.
export function hhAccountFingerprintFromProviderIdentity(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const identity = value as Record<string, unknown>;
  const hhid = typeof identity.hhid === "string" ? identity.hhid.trim() : "";
  if (identity.userType !== "applicant" || !/^\d{1,24}$/u.test(hhid)) return null;
  return createHash("sha256").update(`hh-account-v1\0${hhid}`).digest("hex");
}

export function hhSubjectKeyFromProviderIdentity(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const identity = value as Record<string, unknown>;
  const cryptedUserId = typeof identity.cryptedUserId === "string" ? identity.cryptedUserId.trim() : "";
  const hhid = typeof identity.hhid === "string" ? identity.hhid.trim() : "";
  if (identity.userType !== "applicant" || !/^[a-f0-9]{64}$/iu.test(cryptedUserId) || !/^\d{1,24}$/u.test(hhid)) return null;
  const digest = createHash("sha256").update(`hh-subject-v2\0${cryptedUserId.toUpperCase()}\0${hhid}`).digest("hex");
  return `hh_subject_v2_${digest}`;
}

export function parseHhCanonicalIdentityProbe(value: unknown): HhCanonicalIdentityInspection {
  if (!value || typeof value !== "object") return { status: "unavailable", reason: "probe_failed", subjectKey: null };
  const probe = value as Record<string, unknown>;
  if (probe.challenge === true) return { status: "attention_required", reason: "challenge_present", subjectKey: null };
  if (probe.loginGate === true) return { status: "login_required", reason: "login_required", subjectKey: null };
  const subjectKey = hhSubjectKeyFromProviderIdentity(probe.identity);
  const accountFingerprint = hhAccountFingerprintFromProviderIdentity(probe.identity);
  const identity = probe.identity && typeof probe.identity === "object" ? probe.identity as Record<string, unknown> : null;
  const observedUserType = typeof identity?.userType === "string" ? identity.userType : "unknown";
  return subjectKey
    ? { status: "ready", subjectKey, observedUserType, ...(accountFingerprint ? { accountFingerprint } : {}) }
    : {
      status: "unavailable",
      reason: "identity_unavailable",
      subjectKey: null,
      observedUserType,
      observedIdentityShape: `${fieldShape("crypted", identity?.cryptedUserId)}_${fieldShape("hhid", identity?.hhid)}`,
      ...(accountFingerprint ? { accountFingerprint } : {}),
    };
}
