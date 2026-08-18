export const HH_HOST = "hh.ru";
export const HH_ROOT_URL = `https://${HH_HOST}/`;

const HH_HOST_PATTERN = new RegExp(`(^|\\.)${escapeRegExp(HH_HOST)}$`, "i");
const HH_EMPLOYER_PATH = /^\/employer\/(\d+)/;

export function parseHhUrl(rawUrl: string): URL | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed);
  } catch {
    try {
      return new URL(trimmed, HH_ROOT_URL);
    } catch {
      return null;
    }
  }
}

export function isHhHost(hostname: string): boolean {
  return HH_HOST_PATTERN.test(hostname);
}

export function hasUrlUserInfo(url: URL): boolean {
  return Boolean(url.username || url.password);
}

export function canonicalHhUrl(pathname: string, search = ""): string {
  return new URL(`${pathname}${search}`, HH_ROOT_URL).toString();
}

export function canonicalHhVacancyUrl(vacancyId: string): string {
  return canonicalHhUrl(`/vacancy/${vacancyId}`);
}

export function isCanonicalHhVacancyUrl(value: string, vacancyId: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && isHhHost(url.hostname)
      && url.toString() === canonicalHhVacancyUrl(vacancyId);
  } catch {
    return false;
  }
}

export function extractHhEmployerId(value: string): string | null {
  const parsed = parseHhUrl(value);
  if (!parsed || !isHhHost(parsed.hostname)) return null;
  return parsed.pathname.match(HH_EMPLOYER_PATH)?.[1] ?? null;
}

export function stripTrailingSlash(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
