import { canonicalHhUrl, hasUrlUserInfo, isHhHost, parseHhUrl, stripTrailingSlash } from "../contracts/hhUrl";

const SAFE_TRACKING_PARAM_PREFIXES = ["utm_"];
const SAFE_TRACKING_PARAM_NAMES = new Set(["hhtmfrom", "hhtmfromlabel", "search_session_id"]);

export type HhSearchUrlNormalization = {
  ok: boolean;
  originalUrl: string;
  normalizedUrl: string | null;
  preservedQueryString: string;
  removedQueryParams: string[];
  diagnostics: string[];
};

export function normalizeHhSearchUrl(rawUrl: string): HhSearchUrlNormalization {
  const parsed = parseHhUrl(rawUrl);
  if (!parsed) {
    return failure(rawUrl, "invalid_url");
  }
  if (hasUrlUserInfo(parsed)) {
    return failure(rawUrl, "url_userinfo_not_allowed");
  }
  if (!isHhHost(parsed.hostname)) {
    return failure(rawUrl, "not_hh_host");
  }
  if (stripTrailingSlash(parsed.pathname) !== "/search/vacancy") {
    return failure(rawUrl, "not_hh_search_vacancy_path");
  }

  const normalizedParams = new URLSearchParams();
  const removedQueryParams: string[] = [];
  // Search URL query is user intent. Preserve every key/value by default; strip only this tiny denylist of tracking/session noise.
  parsed.searchParams.forEach((value, name) => {
    if (isSafeTrackingParam(name)) {
      removedQueryParams.push(name);
      return;
    }
    normalizedParams.append(name, value);
  });

  const preservedQueryString = normalizedParams.toString();
  const normalizedUrl = canonicalHhUrl("/search/vacancy", preservedQueryString ? `?${preservedQueryString}` : "");
  return {
    ok: true,
    originalUrl: rawUrl,
    normalizedUrl,
    preservedQueryString,
    removedQueryParams,
    diagnostics: removedQueryParams.length ? ["safe_tracking_params_removed"] : [],
  };
}

function isSafeTrackingParam(name: string): boolean {
  const key = name.toLowerCase();
  return SAFE_TRACKING_PARAM_NAMES.has(key) || SAFE_TRACKING_PARAM_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function failure(rawUrl: string, diagnostic: string): HhSearchUrlNormalization {
  return {
    ok: false,
    originalUrl: rawUrl,
    normalizedUrl: null,
    preservedQueryString: "",
    removedQueryParams: [],
    diagnostics: [diagnostic],
  };
}
