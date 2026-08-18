import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Event, Session, WebContents } from "electron";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BrowserDownloadsController, BrowserDownloadStoreAdapter } from "./browserDownloads";
import { BrowserProfileStore, emptyBrowserProfileDocument, type BrowserDownloadRecord } from "./browserProfileStore";

const SPACE_ID = "8b13d6fe-1f0d-4c17-9ec8-6b37d1a91e71";
const NOW = "2026-07-12T01:00:00.000Z";
const roots: string[] = [];
const profileStores: BrowserProfileStore[] = [];

afterEach(async () => {
  for (const store of profileStores.splice(0)) store.close();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("BrowserDownloadsController", () => {
  it("persists the Electron will-download, updated, and done lifecycle", async () => {
    const fixture = await createFixture();
    const item = new FakeDownloadItem();
    const event = { preventDefault: vi.fn() } as unknown as Event;
    fixture.session.emit("will-download", event, item, {} as WebContents);
    await fixture.controller.flush();

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(fixture.controller.snapshot()[0]).toMatchObject({ state: "progressing", receivedBytes: 0, totalBytes: 100 });

    item.receivedBytes = 40;
    item.emit("updated", {} as Event, "progressing");
    await fixture.controller.flush();
    expect(fixture.controller.snapshot()[0]).toMatchObject({ state: "progressing", receivedBytes: 40 });

    item.receivedBytes = 100;
    item.savePath = resolve(fixture.root, "download.txt");
    item.emit("done", {} as Event, "completed");
    await fixture.controller.flush();

    expect((await fixture.profileStore.read()).downloads[0]).toMatchObject({
      state: "completed",
      receivedBytes: 100,
      totalBytes: 100,
      finishedAt: NOW,
      filePath: item.savePath,
    });
  });

  it("cancels downloads that have no Account Space or a non-HTTP(S) URL", async () => {
    const fixture = await createFixture(() => null);
    const unownedEvent = { preventDefault: vi.fn() } as unknown as Event;
    fixture.session.emit("will-download", unownedEvent, new FakeDownloadItem(), {} as WebContents);
    expect(unownedEvent.preventDefault).toHaveBeenCalledOnce();

    const owned = await createFixture();
    const unsafe = new FakeDownloadItem();
    unsafe.url = "file:///secret.txt";
    const unsafeEvent = { preventDefault: vi.fn() } as unknown as Event;
    owned.session.emit("will-download", unsafeEvent, unsafe, {} as WebContents);
    expect(unsafeEvent.preventDefault).toHaveBeenCalledOnce();
    expect(owned.controller.snapshot()).toEqual([]);
  });

  it("delegates pause, resumable resume, and cancel to the live DownloadItem", async () => {
    const fixture = await createFixture();
    const item = new FakeDownloadItem();
    fixture.session.emit("will-download", { preventDefault: vi.fn() } as unknown as Event, item, {} as WebContents);
    const id = fixture.controller.snapshot()[0].id;

    expect(fixture.controller.perform(id, "pause")).toBe(true);
    expect(item.pause).toHaveBeenCalledOnce();
    item.resumable = false;
    expect(fixture.controller.perform(id, "resume")).toBe(false);
    item.resumable = true;
    expect(fixture.controller.perform(id, "resume")).toBe(true);
    expect(item.resume).toHaveBeenCalledOnce();
    expect(fixture.controller.perform(id, "cancel")).toBe(true);
    expect(item.cancel).toHaveBeenCalledOnce();
    expect(fixture.controller.perform("11111111-1111-4111-8111-111111111111", "cancel")).toBe(false);
    expect(fixture.controller.remove(id)).toBe(false);

    item.emit("done", {} as Event, "cancelled");
    expect(fixture.controller.remove(id)).toBe(true);
    await fixture.controller.flush();
    expect(fixture.controller.snapshot()).toEqual([]);
  });

  it("marks a persisted in-progress download interrupted after restart without losing other profile data", async () => {
    const root = await mkdtemp(join(tmpdir(), "nn-downloads-"));
    roots.push(root);
    const profileStore = new BrowserProfileStore(join(root, "profile.json"));
    profileStores.push(profileStore);
    const document = emptyBrowserProfileDocument();
    document.bookmarks.push({ id: "11111111-1111-4111-8111-111111111111", url: "https://example.com/", title: "Example", createdAt: NOW, updatedAt: NOW });
    document.downloads.push(persistedDownload());
    await profileStore.write(document);
    const controller = new BrowserDownloadsController(
      new BrowserDownloadStoreAdapter(profileStore),
      () => SPACE_ID,
      { now: () => new Date(NOW) },
    );

    await controller.initialize();

    const restored = await profileStore.read();
    expect(restored.bookmarks).toEqual(document.bookmarks);
    expect(restored.downloads[0]).toMatchObject({ state: "interrupted", finishedAt: NOW });
  });

  it("removes listeners and lets shutdown flush the last snapshot after disposal", async () => {
    const fixture = await createFixture();
    const item = new FakeDownloadItem();
    fixture.session.emit("will-download", { preventDefault: vi.fn() } as unknown as Event, item, {} as WebContents);

    fixture.controller.dispose();
    await fixture.controller.flush();

    expect(fixture.session.listenerCount("will-download")).toBe(0);
    expect(item.listenerCount("updated")).toBe(0);
    expect(item.listenerCount("done")).toBe(0);
    expect((await fixture.profileStore.read()).downloads).toHaveLength(1);
  });

  it("cancels and forgets downloads owned by a deleted Account Space", async () => {
    const fixture = await createFixture();
    const item = new FakeDownloadItem();
    fixture.session.emit("will-download", { preventDefault: vi.fn() } as unknown as Event, item, {} as WebContents);

    fixture.controller.removeSpace(SPACE_ID);
    await fixture.controller.flush();

    expect(item.cancel).toHaveBeenCalledOnce();
    expect(fixture.controller.snapshot()).toEqual([]);
    expect((await fixture.profileStore.read()).downloads).toEqual([]);
  });
});

class FakeDownloadItem extends EventEmitter {
  url = "https://example.com/download.txt";
  filename = "download.txt";
  savePath = "";
  receivedBytes = 0;
  totalBytes = 100;
  resumable = true;
  paused = false;
  pause = vi.fn();
  resume = vi.fn();
  cancel = vi.fn();
  canResume = () => this.resumable;
  isPaused = () => this.paused;
  getURL = () => this.url;
  getFilename = () => this.filename;
  getSavePath = () => this.savePath;
  getReceivedBytes = () => this.receivedBytes;
  getTotalBytes = () => this.totalBytes;
  getStartTime = () => Date.parse(NOW) / 1_000;
  getEndTime = () => Date.parse(NOW) / 1_000;
}

async function createFixture(resolveSpaceId: () => string | null = () => SPACE_ID) {
  const root = await mkdtemp(join(tmpdir(), "nn-downloads-"));
  roots.push(root);
  const profileStore = new BrowserProfileStore(join(root, "profile.json"));
  profileStores.push(profileStore);
  const controller = new BrowserDownloadsController(
    new BrowserDownloadStoreAdapter(profileStore),
    resolveSpaceId,
    { now: () => new Date(NOW) },
  );
  await controller.initialize();
  const session = new EventEmitter();
  controller.attach(session as unknown as Session);
  return { controller, profileStore, root, session };
}

function persistedDownload(): BrowserDownloadRecord {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    spaceId: SPACE_ID,
    url: "https://example.com/download.txt",
    filename: "download.txt",
    state: "progressing",
    receivedBytes: 10,
    totalBytes: 100,
    startedAt: NOW,
  };
}
