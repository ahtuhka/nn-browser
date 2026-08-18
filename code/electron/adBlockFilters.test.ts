import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdBlockFilters, type AdBlockDiagnostic } from "./adBlockFilters";
import type { AdBlockFilterList } from "../src/desktop/adBlockPolicy";

const temporaryDirectories: string[] = [];
const activeFilters: AdBlockFilters[] = [];

afterEach(async () => {
  for (const filters of activeFilters.splice(0)) filters.dispose();
  await Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

const LISTS: readonly AdBlockFilterList[] = [
  { id: "test_list", title: "Test list", url: "https://filters.example.com/test.txt" },
];

const FILTERS = [
  "||ads.example.com^",
  "||tracker.example.net/pixel.gif",
  "@@||ads.example.com/allowed.js",
].join("\n");

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "nn-ad-block-"));
  temporaryDirectories.push(directory);
  return directory;
}

function createFilters(options: {
  cacheDirectory: string;
  fetchList?: () => Promise<string>;
  now?: () => number;
  onDiagnostic?: (diagnostic: AdBlockDiagnostic) => void;
}): AdBlockFilters {
  const filters = new AdBlockFilters({
    cacheDirectory: options.cacheDirectory,
    fetchList: options.fetchList ?? (() => Promise.resolve(FILTERS)),
    lists: LISTS,
    now: options.now,
    onDiagnostic: options.onDiagnostic,
  });
  activeFilters.push(filters);
  return filters;
}

function adRequest(overrides: Partial<Parameters<AdBlockFilters["blocksRequest"]>[0]> = {}) {
  return {
    requestUrl: "https://ads.example.com/banner.js",
    documentUrl: "https://news.example.org/article",
    resourceType: "script" as const,
    authenticationWindow: false,
    ...overrides,
  };
}

describe("network ad block filters", () => {
  it("blocks a matching request once the engine is loaded", async () => {
    const filters = createFilters({ cacheDirectory: await temporaryDirectory() });
    filters.setEnabled(true);
    await filters.whenReady();

    expect(filters.isReady()).toBe(true);
    expect(filters.blocksRequest(adRequest())).toBe(true);
  });

  it("honours exception rules from the lists", async () => {
    const filters = createFilters({ cacheDirectory: await temporaryDirectory() });
    filters.setEnabled(true);
    await filters.whenReady();

    expect(filters.blocksRequest(adRequest({ requestUrl: "https://ads.example.com/allowed.js" }))).toBe(false);
  });

  it("leaves unrelated requests alone", async () => {
    const filters = createFilters({ cacheDirectory: await temporaryDirectory() });
    filters.setEnabled(true);
    await filters.whenReady();

    expect(filters.blocksRequest(adRequest({ requestUrl: "https://news.example.org/app.js" }))).toBe(false);
  });

  it("never blocks anything while the toggle is off", async () => {
    const fetchList = vi.fn(() => Promise.resolve(FILTERS));
    const filters = createFilters({ cacheDirectory: await temporaryDirectory(), fetchList });

    expect(filters.isEnabled()).toBe(false);
    expect(filters.blocksRequest(adRequest())).toBe(false);
    expect(fetchList).not.toHaveBeenCalled();
  });

  it("never blocks on an automation document even when the rule matches", async () => {
    const filters = createFilters({ cacheDirectory: await temporaryDirectory() });
    filters.setEnabled(true);
    await filters.whenReady();

    expect(filters.blocksRequest(adRequest({ documentUrl: "https://hh.ru/search/vacancy" }))).toBe(false);
    expect(filters.blocksRequest(adRequest({ documentUrl: "https://chat.deepseek.com/" }))).toBe(false);
    expect(filters.blocksRequest(adRequest({ documentUrl: "https://spb.hh.ru/vacancy/1" }))).toBe(false);
  });

  it("never blocks inside an authentication window", async () => {
    const filters = createFilters({ cacheDirectory: await temporaryDirectory() });
    filters.setEnabled(true);
    await filters.whenReady();

    expect(filters.blocksRequest(adRequest({ authenticationWindow: true }))).toBe(false);
  });

  it("reuses the serialized cache instead of fetching again", async () => {
    const directory = await temporaryDirectory();
    const first = createFilters({ cacheDirectory: directory });
    first.setEnabled(true);
    await first.whenReady();
    expect(await readdir(directory)).toEqual(expect.arrayContaining(["network-filters.bin", "network-filters.json"]));

    const secondFetch = vi.fn(() => Promise.resolve(FILTERS));
    const second = createFilters({ cacheDirectory: directory, fetchList: secondFetch });
    second.setEnabled(true);
    await second.whenReady();

    expect(secondFetch).not.toHaveBeenCalled();
    expect(second.blocksRequest(adRequest())).toBe(true);
  });

  it("refetches when the cached engine is older than the refresh interval", async () => {
    const directory = await temporaryDirectory();
    const day = 24 * 60 * 60 * 1_000;
    const first = createFilters({ cacheDirectory: directory, now: () => 1_000 });
    first.setEnabled(true);
    await first.whenReady();

    const secondFetch = vi.fn(() => Promise.resolve(FILTERS));
    const second = createFilters({ cacheDirectory: directory, fetchList: secondFetch, now: () => 1_000 + day + 1 });
    second.setEnabled(true);
    await second.whenReady();

    expect(secondFetch).toHaveBeenCalledTimes(1);
  });

  it("stays silent and blocks nothing when the lists cannot be downloaded", async () => {
    const diagnostics: AdBlockDiagnostic[] = [];
    const filters = createFilters({
      cacheDirectory: await temporaryDirectory(),
      fetchList: () => Promise.reject(new Error("offline")),
      onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
    });
    filters.setEnabled(true);
    await filters.whenReady();

    expect(filters.isReady()).toBe(false);
    expect(filters.blocksRequest(adRequest())).toBe(false);
    expect(diagnostics).toEqual([{ kind: "refresh_failed", listId: "test_list" }]);
  });

  it("falls back to the network when the cached engine is corrupt", async () => {
    const directory = await temporaryDirectory();
    const first = createFilters({ cacheDirectory: directory });
    first.setEnabled(true);
    await first.whenReady();

    await writeFile(join(directory, "network-filters.bin"), "not an engine", "utf8");
    const secondFetch = vi.fn(() => Promise.resolve(FILTERS));
    const second = createFilters({ cacheDirectory: directory, fetchList: secondFetch });
    second.setEnabled(true);
    await second.whenReady();

    expect(secondFetch).toHaveBeenCalledTimes(1);
    expect(second.blocksRequest(adRequest())).toBe(true);
  });

  it("keeps serving a stale cache when a refresh fails", async () => {
    const directory = await temporaryDirectory();
    const day = 24 * 60 * 60 * 1_000;
    const first = createFilters({ cacheDirectory: directory, now: () => 1_000 });
    first.setEnabled(true);
    await first.whenReady();

    const second = createFilters({
      cacheDirectory: directory,
      fetchList: () => Promise.reject(new Error("offline")),
      now: () => 1_000 + day + 1,
    });
    second.setEnabled(true);
    await second.whenReady();

    expect(second.isReady()).toBe(true);
    expect(second.blocksRequest(adRequest())).toBe(true);
  });

  it("drops the engine when the toggle is switched back off", async () => {
    const filters = createFilters({ cacheDirectory: await temporaryDirectory() });
    filters.setEnabled(true);
    await filters.whenReady();
    expect(filters.isReady()).toBe(true);

    filters.setEnabled(false);

    expect(filters.isReady()).toBe(false);
    expect(filters.blocksRequest(adRequest())).toBe(false);
  });

  it("reports where the engine came from", async () => {
    const directory = await temporaryDirectory();
    const networkDiagnostics: AdBlockDiagnostic[] = [];
    const first = createFilters({ cacheDirectory: directory, onDiagnostic: (diagnostic) => networkDiagnostics.push(diagnostic) });
    first.setEnabled(true);
    await first.whenReady();
    expect(networkDiagnostics).toEqual([{ kind: "ready", source: "network", listCount: 1 }]);

    const cacheDiagnostics: AdBlockDiagnostic[] = [];
    const second = createFilters({ cacheDirectory: directory, onDiagnostic: (diagnostic) => cacheDiagnostics.push(diagnostic) });
    second.setEnabled(true);
    await second.whenReady();
    expect(cacheDiagnostics).toEqual([{ kind: "ready", source: "cache", listCount: 1 }]);
  });
});
