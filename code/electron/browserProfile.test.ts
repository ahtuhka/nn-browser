import { describe, expect, it, vi } from "vitest";

import { BrowserProfile } from "./browserProfile";
import { emptyBrowserProfileDocument, type BrowserProfileDocument } from "./browserProfileStore";

const SPACE_A = "8b13d6fe-1f0d-4c17-9ec8-6b37d1a91e71";
const SPACE_B = "bcbe1b87-7d2f-48ee-bf5e-18c52da7f20e";
const DOWNLOAD_ID = "11111111-1111-4111-8111-111111111111";

describe("BrowserProfile", () => {
  it("records visits, toggles bookmarks, and serializes concurrent mutations", async () => {
    const persistence = memoryPersistence();
    const onChange = vi.fn();
    const profile = new BrowserProfile(persistence, onChange);
    await profile.initialize();

    await Promise.all([
      profile.recordVisit({ spaceId: SPACE_A, url: "https://example.com/one", title: "One" }),
      profile.recordVisit({ spaceId: SPACE_A, url: "https://example.com/two", title: "Two" }),
    ]);
    await expect(profile.toggleBookmark("https://example.com/one", "One")).resolves.toBe(true);

    const bookmarks = profile.bookmarks();
    bookmarks.splice(0);

    expect(profile.snapshot().history.map((visit) => visit.url)).toEqual([
      "https://example.com/one",
      "https://example.com/two",
    ]);
    expect(profile.bookmarks()).toHaveLength(1);
    expect(profile.isBookmarked("https://example.com/one")).toBe(true);
    await expect(profile.toggleBookmark("https://example.com/one", "One")).resolves.toBe(false);
    expect(profile.snapshot().bookmarks).toEqual([]);
    expect(onChange).toHaveBeenCalledTimes(4);
  });

  it("keeps a six-item bookmark preview and a separate exact count", async () => {
    const initial = emptyBrowserProfileDocument();
    initial.bookmarks = Array.from({ length: 10 }, (_, index) => ({
      id: crypto.randomUUID(),
      url: `https://example.com/${index}`,
      title: String(index),
      createdAt: new Date(Date.parse("2026-07-01T00:00:00.000Z") + index * 1_000).toISOString(),
      updatedAt: new Date(Date.parse("2026-07-01T00:00:00.000Z") + index * 1_000).toISOString(),
    }));
    const profile = new BrowserProfile(memoryPersistence(initial));
    await profile.initialize();

    expect(profile.bookmarkCount()).toBe(10);
    expect(profile.bookmarkPreview().map((bookmark) => bookmark.title)).toEqual(["9", "8", "7", "6", "5", "4"]);
    expect(profile.bookmarkByUrl("https://example.com/9")).toMatchObject({ title: "9" });

    const preview = profile.bookmarkPreview();
    preview.splice(0);
    expect(profile.bookmarkPreview()).toHaveLength(6);
  });

  it("removes Space-scoped history and downloads without removing global bookmarks", async () => {
    const initial: BrowserProfileDocument = {
      schemaVersion: 1,
      bookmarks: [{ id: crypto.randomUUID(), url: "https://example.com/", title: "Example", createdAt: now(), updatedAt: now() }],
      history: [
        { id: crypto.randomUUID(), spaceId: SPACE_A, url: "https://example.com/a", title: "A", visitedAt: now() },
        { id: crypto.randomUUID(), spaceId: SPACE_B, url: "https://example.com/b", title: "B", visitedAt: now() },
      ],
      downloads: [
        { id: DOWNLOAD_ID, spaceId: SPACE_A, url: "https://example.com/a.zip", filename: "a.zip", state: "completed", receivedBytes: 10, totalBytes: 10, startedAt: now(), finishedAt: now(), filePath: "C:\\Downloads\\a.zip" },
      ],
    };
    const profile = new BrowserProfile(memoryPersistence(initial));
    await profile.initialize();

    await profile.deleteSpace(SPACE_A);

    expect(profile.snapshot()).toMatchObject({
      bookmarks: initial.bookmarks,
      history: [initial.history[1]],
      downloads: [],
    });
  });

  it("removes one history visit without clearing neighboring visits", async () => {
    const profile = new BrowserProfile(memoryPersistence());
    await profile.initialize();
    await profile.recordVisit({ spaceId: SPACE_A, url: "https://example.com/one", title: "One" });
    await profile.recordVisit({ spaceId: SPACE_A, url: "https://example.com/two", title: "Two" });
    const [first] = profile.snapshot().history;

    await profile.removeHistoryVisit(first.id);

    expect(profile.snapshot().history.map((visit) => visit.url)).toEqual(["https://example.com/two"]);
  });

  it("marks unfinished downloads interrupted after an unclean shutdown", async () => {
    const initial: BrowserProfileDocument = {
      ...emptyBrowserProfileDocument(),
      downloads: [{
        id: DOWNLOAD_ID,
        spaceId: SPACE_A,
        url: "https://example.com/file.zip",
        filename: "file.zip",
        state: "progressing",
        receivedBytes: 4,
        totalBytes: 10,
        startedAt: now(),
        filePath: "C:\\Downloads\\file.zip",
      }],
    };
    const persistence = memoryPersistence(initial);
    const profile = new BrowserProfile(persistence);

    await profile.initialize();

    expect(profile.snapshot().downloads[0]).toMatchObject({ state: "interrupted", receivedBytes: 4 });
    expect(profile.snapshot().downloads[0].finishedAt).toBeDefined();
    expect(persistence.write).toHaveBeenCalledOnce();
  });

  it("persists only changed downloads and leaves other profile arrays untouched", async () => {
    const initial: BrowserProfileDocument = {
      schemaVersion: 1,
      bookmarks: [{ id: crypto.randomUUID(), url: "https://example.com/", title: "Example", createdAt: now(), updatedAt: now() }],
      history: [{ id: crypto.randomUUID(), spaceId: SPACE_A, url: "https://example.com/", title: "Example", visitedAt: now() }],
      downloads: [
        { id: DOWNLOAD_ID, spaceId: SPACE_A, url: "https://example.com/a.zip", filename: "a.zip", state: "completed", receivedBytes: 4, totalBytes: 10, startedAt: now(), finishedAt: now() },
        { id: crypto.randomUUID(), spaceId: SPACE_A, url: "https://example.com/b.zip", filename: "b.zip", state: "completed", receivedBytes: 10, totalBytes: 10, startedAt: now(), finishedAt: now() },
      ],
    };
    const applyMutation = vi.fn(async () => undefined);
    const persistence = { ...memoryPersistence(initial), applyMutation };
    const profile = new BrowserProfile(persistence);
    await profile.initialize();
    applyMutation.mockClear();

    await profile.replaceDownloads([
      { ...initial.downloads[0], receivedBytes: 7 },
      initial.downloads[1],
    ]);

    expect(applyMutation).toHaveBeenCalledWith({
      type: "sync-downloads",
      upserts: [{ ...initial.downloads[0], receivedBytes: 7 }],
      removeIds: [],
    });
    expect(profile.snapshot()).toMatchObject({
      bookmarks: initial.bookmarks,
      history: initial.history,
      downloads: [{ receivedBytes: 7 }, initial.downloads[1]],
    });
  });

  it("does not publish an in-memory mutation when incremental persistence fails", async () => {
    const persistence = {
      ...memoryPersistence(),
      applyMutation: vi.fn(async () => { throw new Error("disk_failed"); }),
    };
    const profile = new BrowserProfile(persistence);
    await profile.initialize();

    await expect(profile.recordVisit({ spaceId: SPACE_A, url: "https://example.com/failure", title: "Failure" }))
      .rejects.toThrow("disk_failed");

    expect(profile.snapshot().history).toEqual([]);
    expect(profile.revision()).toBe(0);
  });

  it("flush waits for an in-flight profile mutation", async () => {
    let releaseWrite!: () => void;
    const writeGate = new Promise<void>((resolveWrite) => { releaseWrite = resolveWrite; });
    const persistence = memoryPersistence();
    persistence.write.mockImplementationOnce(async (next) => {
      await writeGate;
      return structuredClone(next);
    });
    const profile = new BrowserProfile(persistence);
    await profile.initialize();

    const mutation = profile.recordVisit({ spaceId: SPACE_A, url: "https://example.com/pending", title: "Pending" });
    let flushed = false;
    const flush = profile.flush().then(() => { flushed = true; });
    await Promise.resolve();

    expect(flushed).toBe(false);
    releaseWrite();
    await Promise.all([mutation, flush]);
    expect(flushed).toBe(true);
  });
});

function memoryPersistence(initial = emptyBrowserProfileDocument()) {
  let document = structuredClone(initial);
  return {
    read: vi.fn(async () => structuredClone(document)),
    write: vi.fn(async (next: BrowserProfileDocument) => {
      document = structuredClone(next);
      return structuredClone(document);
    }),
  };
}

function now(): string {
  return new Date().toISOString();
}
