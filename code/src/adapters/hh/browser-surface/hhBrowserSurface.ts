import { canonicalHhUrl, HH_HOST, HH_ROOT_URL, isHhHost } from "../contracts/hhUrl";

export const HH_BROWSER_SURFACE = {
  rootUrl: HH_ROOT_URL,
  resumeInventoryUrl: canonicalHhUrl("/applicant/resumes"),
  hostPermissionPatterns: [`https://${HH_HOST}/*`, `https://*.${HH_HOST}/*`],
  contentScriptMatches: [`https://${HH_HOST}/*`, `https://*.${HH_HOST}/*`],
} as const;

export function isHhBrowserUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    return isHhHost(new URL(value).hostname);
  } catch {
    return false;
  }
}

export function normalizeHhRuntimeTargetUrl(value: string | undefined, baseUrl: string = HH_BROWSER_SURFACE.rootUrl): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw, normalizeHhBaseUrl(baseUrl));
    return isHhBrowserUrl(url.toString()) ? url.toString() : null;
  } catch {
    return null;
  }
}

export function normalizeHhBaseUrl(value: string | undefined): string {
  if (!value) return HH_BROWSER_SURFACE.rootUrl;
  try {
    const url = new URL(value);
    return isHhBrowserUrl(url.toString()) ? url.toString() : HH_BROWSER_SURFACE.rootUrl;
  } catch {
    return HH_BROWSER_SURFACE.rootUrl;
  }
}

export function isHhResumeInventoryUrl(value: string | undefined): boolean {
  if (!isHhBrowserUrl(value)) return false;
  try {
    const path = new URL(value ?? "").pathname.replace(/\/+$/, "");
    return path === "/applicant/resumes" || path === "/applicant/my_resumes";
  } catch {
    return false;
  }
}
