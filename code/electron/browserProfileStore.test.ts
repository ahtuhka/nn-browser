import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  BrowserProfileStore,
  emptyBrowserProfileDocument,
  parseBrowserProfileDocument,
  type BrowserDownloadRecord,
  type BrowserProfileDocument,
} from "./browserProfileStore";

const SPACE_ID = "8b13d6fe-1f0d-4c17-9ec8-6b37d1a91e71";
const BOOKMARK_ID = "bcbe1b87-7d2f-48ee-bf5e-18c52da7f20e";
const HISTORY_ID = "11111111-1111-4111-8111-111111111111";
const DOWNLOAD_ID = "22222222-2222-4222-8222-222222222222";
const NOW = "2026-07-12T00:00:00.000Z";
const roots: string[] = [];
const stores: BrowserProfileStore[] = [];

afterEach(async () => {
  for (const store of stores.splice(0)) store.close();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("BrowserProfileStore", () => {
  it("round-trips a valid profile and treats a missing profile as empty", async () => {
    const { store } = await createStore();
    expect(await store.read()).toEqual(emptyBrowserProfileDocument());
    const document = profile("first");

    await store.write(document);

    expect(await store.read()).toEqual(document);
  });

  it("caps each collection while preserving the newest array entries", async () => {
    const { store } = await createStore();
    const document = emptyBrowserProfileDocument();
    document.bookmarks = Array.from({ length: 5_001 }, (_, index) => ({
      id: randomUUID(), url: `https://example.com/bookmark/${index}`, title: "", createdAt: NOW, updatedAt: NOW,
    }));
    document.history = Array.from({ length: 5_001 }, (_, index) => ({
      id: randomUUID(), spaceId: SPACE_ID, url: `https://example.com/history/${index}`, title: "", visitedAt: NOW,
    }));
    document.downloads = Array.from({ length: 501 }, (_, index) => download(randomUUID(), `file-${index}.txt`));

    await store.write(document);
    const stored = await store.read();

    expect(stored.bookmarks).toHaveLength(5_000);
    expect(stored.bookmarks[0].url).toBe("https://example.com/bookmark/1");
    expect(stored.history).toHaveLength(5_000);
    expect(stored.history[0].url).toBe("https://example.com/history/1");
    expect(stored.downloads).toHaveLength(500);
    expect(stored.downloads[0].filename).toBe("file-1.txt");
  });

  it.each([
    ["URL scheme", () => ({ ...profile("bad"), bookmarks: [{ ...profile("bad").bookmarks[0], url: "file:///secret" }] })],
    ["URL credentials", () => ({ ...profile("bad"), history: [{ ...profile("bad").history[0], url: "https://user:secret@example.com/" }] })],
    ["relative file path", () => ({ ...profile("bad"), downloads: [{ ...download(DOWNLOAD_ID), filePath: "relative/file.txt" }] })],
    ["path-like filename", () => ({ ...profile("bad"), downloads: [{ ...download(DOWNLOAD_ID), filename: "../file.txt" }] })],
    ["control character", () => ({ ...profile("bad"), bookmarks: [{ ...profile("bad").bookmarks[0], title: "bad\ntitle" }] })],
    ["non-canonical timestamp", () => ({ ...profile("bad"), history: [{ ...profile("bad").history[0], visitedAt: "2026-07-12" }] })],
    ["negative byte count", () => ({ ...profile("bad"), downloads: [{ ...download(DOWNLOAD_ID), receivedBytes: -1 }] })],
  ])("rejects invalid %s", (_label, candidate) => {
    expect(() => parseBrowserProfileDocument(candidate())).toThrow("invalid_browser_profile");
  });

  it("migrates a valid legacy backup and then treats SQLite as the source of truth", async () => {
    const { store, path } = await createStore();
    const first = profile("first");
    await writeFile(path, "{broken", "utf8");
    await writeFile(`${path}.bak`, JSON.stringify(first), "utf8");

    expect(await store.read()).toEqual(first);
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual(first);

    await writeFile(path, "{broken", "utf8");
    await writeFile(`${path}.bak`, "{also-broken", "utf8");
    expect(await store.read()).toEqual(first);
  });

  it("applies one visit without rewriting the legacy snapshot", async () => {
    const { store, path } = await createStore();
    const initial = profile("initial");
    await store.write(initial);
    const legacyBefore = await readFile(path, "utf8");
    const visit = { id: randomUUID(), spaceId: SPACE_ID, url: "https://example.com/incremental", title: "Incremental", visitedAt: NOW };

    await store.applyMutation({ type: "append-history", visit });

    expect((await store.read()).history.at(-1)).toEqual(visit);
    expect(await readFile(path, "utf8")).toBe(legacyBefore);
  });

  it("upserts and removes only the changed download rows", async () => {
    const { store } = await createStore();
    const first = download(DOWNLOAD_ID, "first.txt");
    const untouched = download(randomUUID(), "untouched.txt");
    await store.write({ ...emptyBrowserProfileDocument(), downloads: [first, untouched] });

    await store.applyMutation({
      type: "sync-downloads",
      upserts: [{ ...first, receivedBytes: 7 }],
      removeIds: [untouched.id],
    });

    expect((await store.read()).downloads).toEqual([{ ...first, receivedBytes: 7 }]);
  });

  it("queries only one bounded library page with Unicode-normalized search", async () => {
    const { store } = await createStore();
    const document = emptyBrowserProfileDocument();
    document.history = Array.from({ length: 120 }, (_, index) => ({
      id: randomUUID(), spaceId: SPACE_ID, url: `https://example.com/job/${index}`, title: `Работа ${index}`, visitedAt: NOW,
    }));
    await store.write(document);

    const first = await store.queryLibrary("history", "РАБОТА", 0, 50);
    const second = await store.queryLibrary("history", "работа", 50, 50);
    if (first.section !== "history" || second.section !== "history") throw new Error("unexpected_library_section");

    expect(first).toMatchObject({ section: "history", total: 120 });
    expect(first.items).toHaveLength(50);
    expect(first.items[0].title).toBe("Работа 119");
    expect(second.items).toHaveLength(50);
    expect(new Set([...first.items, ...second.items].map((item) => item.id)).size).toBe(100);
  });

  it("serializes concurrent writes without losing the last document", async () => {
    const { store } = await createStore();
    const first = profile("first");
    const second = profile("second");

    await Promise.all([store.write(first), store.write(second)]);

    expect(await store.read()).toEqual(second);
  });

  it("replaces the recovery backup when data is explicitly redacted", async () => {
    const { store, path } = await createStore();
    await store.write(profile("private"));
    const redacted = { ...profile("private"), history: [], downloads: [] };

    await store.writeRedacted(redacted);
    await writeFile(path, "{broken", "utf8");

    expect(await store.read()).toEqual(redacted);
  });
});

function profile(label: string): BrowserProfileDocument {
  return {
    schemaVersion: 1,
    bookmarks: [{ id: BOOKMARK_ID, url: `https://example.com/${label}`, title: label, createdAt: NOW, updatedAt: NOW }],
    history: [{ id: HISTORY_ID, spaceId: SPACE_ID, url: `https://example.com/${label}`, title: label, visitedAt: NOW }],
    downloads: [download(DOWNLOAD_ID, `${label}.txt`)],
  };
}

function download(id: string, filename = "file.txt"): BrowserDownloadRecord {
  return {
    id,
    spaceId: SPACE_ID,
    url: "https://example.com/file.txt",
    filename,
    state: "completed",
    receivedBytes: 10,
    totalBytes: 10,
    startedAt: NOW,
    finishedAt: NOW,
    filePath: resolve(tmpdir(), filename),
  };
}

async function createStore(): Promise<{ store: BrowserProfileStore; path: string }> {
  const root = await mkdtemp(join(tmpdir(), "nn-browser-profile-"));
  roots.push(root);
  const path = join(root, "browser-profile.v1.json");
  const store = new BrowserProfileStore(path);
  stores.push(store);
  return { store, path };
}
