import { describe, expect, it } from "vitest";
import {
  AD_BLOCK_ENGINE_CACHE_SCHEMA_VERSION,
  AD_BLOCK_FILTER_LISTS,
  adBlockCatalogueRevision,
  evaluateAdBlockRequest,
  isAdBlockEngineCacheFresh,
  isAdBlockEngineCacheUsable,
  isFilterableWebUrl,
  isUnfilteredDocumentHost,
  parseAdBlockEngineCacheMeta,
  type AdBlockEvaluationInput,
} from "./adBlockPolicy";

function request(overrides: Partial<AdBlockEvaluationInput> = {}): AdBlockEvaluationInput {
  return {
    enabled: true,
    engineReady: true,
    requestUrl: "https://ads.example.com/banner.js",
    documentUrl: "https://news.example.org/article",
    authenticationWindow: false,
    ...overrides,
  };
}

describe("ad block filter catalogue", () => {
  it("ships only credential-free HTTPS list sources", () => {
    for (const list of AD_BLOCK_FILTER_LISTS) {
      const url = new URL(list.url);
      expect(url.protocol).toBe("https:");
      expect(url.username).toBe("");
      expect(url.password).toBe("");
      expect(url.search).toBe("");
    }
  });

  it("keeps list ids unique so cache invalidation stays deterministic", () => {
    const ids = AD_BLOCK_FILTER_LISTS.map((list) => list.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("changes the catalogue revision when a source url changes", () => {
    const revision = adBlockCatalogueRevision();
    expect(adBlockCatalogueRevision()).toBe(revision);
    expect(adBlockCatalogueRevision([{ id: "adguard_base", title: "AdGuard Base", url: "https://example.com/2.txt" }])).not.toBe(revision);
  });
});

describe("unfiltered document hosts", () => {
  it("never filters the automation product hosts or their subdomains", () => {
    for (const hostname of ["hh.ru", "spb.hh.ru", "chat.deepseek.com", "deepseek.com", "accounts.google.com"]) {
      expect(isUnfilteredDocumentHost(hostname)).toBe(true);
    }
  });

  it("treats trailing dots and letter case as the same host", () => {
    expect(isUnfilteredDocumentHost("HH.RU.")).toBe(true);
    expect(isUnfilteredDocumentHost("Chat.DeepSeek.com")).toBe(true);
  });

  it("does not extend the exception to lookalike hosts", () => {
    for (const hostname of ["hh.ru.example.com", "nothh.ru", "deepseek.com.evil.net", "fakehh.ru"]) {
      expect(isUnfilteredDocumentHost(hostname)).toBe(false);
    }
  });

  it("filters ordinary browsing hosts", () => {
    expect(isUnfilteredDocumentHost("news.example.org")).toBe(false);
  });
});

describe("filterable web urls", () => {
  it("accepts http and https documents only", () => {
    expect(isFilterableWebUrl("https://example.com/")).toBe(true);
    expect(isFilterableWebUrl("http://example.com/")).toBe(true);
    for (const value of [null, undefined, "", "about:blank", "file:///c:/page.html", "devtools://devtools/", "data:text/html,x", "not a url"]) {
      expect(isFilterableWebUrl(value)).toBe(false);
    }
  });
});

describe("ad block request evaluation", () => {
  it("evaluates ordinary third-party requests on ordinary pages", () => {
    expect(evaluateAdBlockRequest(request())).toEqual({ evaluate: true });
  });

  it("skips everything while the toggle is off", () => {
    expect(evaluateAdBlockRequest(request({ enabled: false }))).toEqual({ evaluate: false, reason: "disabled" });
  });

  it("skips while the engine has not finished loading", () => {
    expect(evaluateAdBlockRequest(request({ engineReady: false }))).toEqual({ evaluate: false, reason: "engine_not_ready" });
  });

  it("never filters inside an authentication window", () => {
    expect(evaluateAdBlockRequest(request({ authenticationWindow: true }))).toEqual({ evaluate: false, reason: "authentication_window" });
  });

  it("never filters a document served by the automation hosts", () => {
    expect(evaluateAdBlockRequest(request({ documentUrl: "https://hh.ru/search/vacancy" })))
      .toEqual({ evaluate: false, reason: "unfiltered_document_host" });
    expect(evaluateAdBlockRequest(request({ documentUrl: "https://chat.deepseek.com/" })))
      .toEqual({ evaluate: false, reason: "unfiltered_document_host" });
  });

  it("keeps third-party requests on an automation page unfiltered", () => {
    expect(evaluateAdBlockRequest(request({
      requestUrl: "https://counter.example.com/hit.gif",
      documentUrl: "https://hh.ru/vacancy/1",
    }))).toEqual({ evaluate: false, reason: "unfiltered_document_host" });
  });

  it("fails open when the owning document cannot be resolved", () => {
    expect(evaluateAdBlockRequest(request({ documentUrl: null })))
      .toEqual({ evaluate: false, reason: "unknown_document" });
    expect(evaluateAdBlockRequest(request({ documentUrl: "about:blank" })))
      .toEqual({ evaluate: false, reason: "unknown_document" });
  });

  it("ignores requests that are not plain web requests", () => {
    expect(evaluateAdBlockRequest(request({ requestUrl: "ws://example.com/socket" })))
      .toEqual({ evaluate: false, reason: "unsupported_request_scheme" });
    expect(evaluateAdBlockRequest(request({ requestUrl: "devtools://devtools/bundled/x.js" })))
      .toEqual({ evaluate: false, reason: "unsupported_request_scheme" });
  });

  it("evaluates the automation hosts when they are only the request target", () => {
    expect(evaluateAdBlockRequest(request({
      requestUrl: "https://hh.ru/widget.js",
      documentUrl: "https://news.example.org/article",
    }))).toEqual({ evaluate: true });
  });
});

describe("engine cache metadata", () => {
  const expected = { engineVersion: 42, catalogueRevision: adBlockCatalogueRevision() };
  const meta = {
    schemaVersion: AD_BLOCK_ENGINE_CACHE_SCHEMA_VERSION,
    engineVersion: 42,
    catalogueRevision: expected.catalogueRevision,
    fetchedAt: 1_700_000_000_000,
  };

  it("parses a well formed record", () => {
    expect(parseAdBlockEngineCacheMeta(meta)).toEqual(meta);
  });

  it("rejects malformed records instead of guessing", () => {
    for (const value of [null, undefined, [], "meta", { ...meta, schemaVersion: "1" }, { ...meta, fetchedAt: -1 }, { ...meta, catalogueRevision: 7 }]) {
      expect(parseAdBlockEngineCacheMeta(value)).toBeNull();
    }
  });

  it("refuses a cache built by another engine version or catalogue", () => {
    expect(isAdBlockEngineCacheUsable(meta, expected)).toBe(true);
    expect(isAdBlockEngineCacheUsable({ ...meta, engineVersion: 41 }, expected)).toBe(false);
    expect(isAdBlockEngineCacheUsable({ ...meta, catalogueRevision: "deadbeef" }, expected)).toBe(false);
    expect(isAdBlockEngineCacheUsable({ ...meta, schemaVersion: 99 }, expected)).toBe(false);
    expect(isAdBlockEngineCacheUsable(null, expected)).toBe(false);
  });

  it("treats a stale or future timestamp as not fresh", () => {
    const day = 24 * 60 * 60 * 1_000;
    expect(isAdBlockEngineCacheFresh(meta, meta.fetchedAt + day - 1)).toBe(true);
    expect(isAdBlockEngineCacheFresh(meta, meta.fetchedAt + day)).toBe(false);
    expect(isAdBlockEngineCacheFresh(meta, meta.fetchedAt - 1)).toBe(false);
  });
});
