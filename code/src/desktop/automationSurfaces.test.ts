import { describe, expect, it } from "vitest";
import { ACCOUNT_SPACE_KINDS } from "./contracts";
import { PAGE_AGENT_TARGETS } from "./pageAgentProtocol";
import {
  AUTHENTICATION_HOST_SUFFIXES,
  AUTOMATION_SURFACE_HOSTS,
  AUTOMATION_SURFACE_IDS,
  UNFILTERED_DOCUMENT_HOST_SUFFIXES,
  isUnfilteredDocumentHost,
  matchesHostSuffix,
} from "./automationSurfaces";

/*
  Реестр площадок — единственное, что выводит автоматизацию из-под блокировщика
  рекламы, поэтому тут проверяется не поведение, а невозможность его обойти.
  Отсутствие ключа и пустой список ловятся компилятором; здесь ловится всё
  остальное, что компилятор пропустит.
*/

describe("automation surface registry", () => {
  it("covers every page-agent target and every Account Space kind", () => {
    const registered = Object.keys(AUTOMATION_SURFACE_HOSTS);
    for (const target of PAGE_AGENT_TARGETS) expect(registered).toContain(target);
    for (const kind of ACCOUNT_SPACE_KINDS) expect(registered).toContain(kind);
    expect([...registered].sort()).toEqual([...AUTOMATION_SURFACE_IDS].sort());
  });

  it("declares at least one host for every surface", () => {
    for (const [id, hosts] of Object.entries(AUTOMATION_SURFACE_HOSTS)) {
      expect(hosts.length, `${id} must declare a host`).toBeGreaterThan(0);
    }
    expect(AUTHENTICATION_HOST_SUFFIXES.length).toBeGreaterThan(0);
  });

  it("declares bare lowercase host suffixes, not urls or patterns", () => {
    for (const host of UNFILTERED_DOCUMENT_HOST_SUFFIXES) {
      expect(host, `${host} must be lowercase`).toBe(host.toLowerCase());
      expect(host, `${host} must contain a dot`).toContain(".");
      expect(host, `${host} must not carry a scheme, path, port or wildcard`).toMatch(/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u);
    }
  });

  it("does not register the same host under two surfaces", () => {
    expect(new Set(UNFILTERED_DOCUMENT_HOST_SUFFIXES).size).toBe(UNFILTERED_DOCUMENT_HOST_SUFFIXES.length);
  });

  it("keeps every host the product actually automates outside the filter", () => {
    for (const url of [
      "https://hh.ru/search/vacancy",
      "https://spb.hh.ru/vacancy/1",
      "https://chatik.hh.ru/chat/1",
      "https://resume-profile-front.hh.ru/",
      "https://chat.deepseek.com/",
      "https://docs.google.com/forms/d/e/abc/viewform",
      "https://forms.gle/abcd",
      "https://accounts.google.com/o/oauth2/v2/auth",
    ]) {
      expect(isUnfilteredDocumentHost(new URL(url).hostname), url).toBe(true);
    }
  });

  it("does not quietly exempt ordinary browsing or lookalike hosts", () => {
    for (const hostname of ["news.example.org", "hh.ru.example.com", "nothh.ru", "deepseek.com.evil.net", "notdocs.google.com.evil.net"]) {
      expect(isUnfilteredDocumentHost(hostname), hostname).toBe(false);
    }
  });

  it("matches suffixes on label boundaries only", () => {
    expect(matchesHostSuffix("a.b.example.com", ["example.com"])).toBe(true);
    expect(matchesHostSuffix("EXAMPLE.COM.", ["example.com"])).toBe(true);
    expect(matchesHostSuffix("notexample.com", ["example.com"])).toBe(false);
    expect(matchesHostSuffix("example.com.evil.net", ["example.com"])).toBe(false);
  });
});
