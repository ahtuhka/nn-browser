const MAX_TEXT_LENGTH = 64_000;
const MAX_RESOURCE_VALUES = 500;
const URL_CANDIDATE_PATTERN = /https?:\/\/[^\s<>"'`]+/giu;
const TRAILING_PUNCTUATION_PATTERN = /[),.;!?}\]]+$/u;

export function candidateCrmMessageHasExternalLink(payload: Record<string, unknown>): boolean {
  const candidates: string[] = [];
  if (typeof payload.text === "string") candidates.push(...urlCandidates(payload.text.slice(0, MAX_TEXT_LENGTH)));
  collectResourceStrings(payload.structuredResources, candidates);
  return candidates.some(isExternalCandidate);
}

function collectResourceStrings(value: unknown, output: string[]): void {
  const pending: unknown[] = [value];
  let visited = 0;
  while (pending.length && visited < MAX_RESOURCE_VALUES) {
    const current = pending.pop();
    visited += 1;
    if (typeof current === "string") {
      output.push(...urlCandidates(current.slice(0, MAX_TEXT_LENGTH)));
      continue;
    }
    if (Array.isArray(current)) {
      for (const item of current.slice(0, MAX_RESOURCE_VALUES - visited)) pending.push(item);
      continue;
    }
    if (!current || typeof current !== "object") continue;
    for (const item of Object.values(current as Record<string, unknown>).slice(0, MAX_RESOURCE_VALUES - visited)) pending.push(item);
  }
}

function urlCandidates(value: string): string[] {
  return [...value.matchAll(URL_CANDIDATE_PATTERN)].map((match) => match[0].replace(TRAILING_PUNCTUATION_PATTERN, ""));
}

function isExternalCandidate(raw: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (!isHhHost(parsed.hostname)) return true;
  if (!/^\/away(?:\/|$)/u.test(parsed.pathname)) return false;
  for (const value of parsed.searchParams.values()) {
    const target = parseRedirectTarget(value);
    if (target && !isHhHost(target.hostname)) return true;
  }
  return false;
}

function parseRedirectTarget(value: string): URL | null {
  const candidates = [value];
  try {
    const decoded = decodeURIComponent(value);
    if (decoded !== value) candidates.push(decoded);
  } catch {
    // URLSearchParams already decodes valid values; malformed percent escapes are
    // untrusted provider data and simply cannot prove an external destination.
  }
  for (const candidate of candidates) {
    try {
      return new URL(candidate);
    } catch {
      // Try the next bounded representation.
    }
  }
  return null;
}

function isHhHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.$/u, "");
  return normalized === "hh.ru" || normalized.endsWith(".hh.ru");
}
