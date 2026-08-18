import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import type { DownloadItem, Event, Session, WebContents } from "electron";

import {
  BrowserProfileStore,
  browserDownloadRecordEquals,
  parseBrowserProfileDocument,
  type BrowserDownloadRecord,
} from "./browserProfileStore";

export type BrowserDownloadAction = "pause" | "resume" | "cancel";

export type BrowserDownloadPersistence = {
  read(): Promise<BrowserDownloadRecord[]>;
  replace(downloads: BrowserDownloadRecord[]): Promise<void>;
};

export class BrowserDownloadStoreAdapter {
  readonly #profileStore: BrowserProfileStore;
  #queue: Promise<void> = Promise.resolve();
  #downloads: BrowserDownloadRecord[] = [];

  constructor(profileStore: BrowserProfileStore) {
    this.#profileStore = profileStore;
  }

  async read(): Promise<BrowserDownloadRecord[]> {
    this.#downloads = (await this.#profileStore.read()).downloads;
    return structuredClone(this.#downloads);
  }

  async replace(downloads: BrowserDownloadRecord[]): Promise<void> {
    const snapshot = structuredClone(downloads);
    const pending = this.#queue.then(async () => {
      const previousById = new Map(this.#downloads.map((download) => [download.id, download]));
      const nextIds = new Set(snapshot.map((download) => download.id));
      await this.#profileStore.applyMutation({
        type: "sync-downloads",
        upserts: snapshot.filter((download) => !browserDownloadRecordEquals(previousById.get(download.id), download)),
        removeIds: this.#downloads.filter((download) => !nextIds.has(download.id)).map((download) => download.id),
      });
      this.#downloads = snapshot;
    });
    this.#queue = pending.catch(() => undefined);
    await pending;
  }
}

export class BrowserDownloadsController {
  readonly #store: BrowserDownloadPersistence;
  readonly #resolveSpaceId: (webContents: WebContents) => string | null;
  readonly #onChange: (downloads: readonly BrowserDownloadRecord[]) => void;
  readonly #onError: (error: unknown) => void;
  readonly #now: () => Date;
  readonly #liveItems = new Map<string, DownloadItem>();
  readonly #removeItemListeners = new Map<string, () => void>();
  readonly #removeSessionListeners = new Set<() => void>();
  #downloads: BrowserDownloadRecord[] = [];
  #persistenceQueue: Promise<void> = Promise.resolve();
  #lastPersistence: Promise<void> = Promise.resolve();
  #persistenceTimer: ReturnType<typeof setTimeout> | null = null;
  #initialized = false;
  #disposed = false;

  constructor(
    store: BrowserDownloadPersistence,
    resolveSpaceId: (webContents: WebContents) => string | null,
    options: {
      onChange?: (downloads: readonly BrowserDownloadRecord[]) => void;
      onError?: (error: unknown) => void;
      now?: () => Date;
    } = {},
  ) {
    this.#store = store;
    this.#resolveSpaceId = resolveSpaceId;
    this.#onChange = options.onChange ?? (() => undefined);
    this.#onError = options.onError ?? (() => undefined);
    this.#now = options.now ?? (() => new Date());
  }

  async initialize(): Promise<void> {
    if (this.#disposed) throw new Error("browser_downloads_disposed");
    if (this.#initialized) return;
    this.#downloads = await this.#store.read();
    const interruptedAt = this.#now().toISOString();
    const hadStaleDownload = this.#downloads.some((download) => download.state === "progressing");
    if (hadStaleDownload) {
      this.#downloads = this.#downloads.map((download) => download.state === "progressing"
        ? { ...download, state: "interrupted", finishedAt: interruptedAt }
        : download);
      await this.#store.replace(this.#downloads);
    }
    this.#initialized = true;
    this.#emitChange();
  }

  attach(session: Session): () => void {
    if (!this.#initialized) throw new Error("browser_downloads_not_initialized");
    if (this.#disposed) throw new Error("browser_downloads_disposed");
    const listener = (event: Event, item: DownloadItem, webContents: WebContents) => this.#willDownload(event, item, webContents);
    session.on("will-download", listener);
    const remove = () => {
      session.removeListener("will-download", listener);
      this.#removeSessionListeners.delete(remove);
    };
    this.#removeSessionListeners.add(remove);
    return remove;
  }

  snapshot(): BrowserDownloadRecord[] {
    return this.#downloads.map((download) => ({ ...download }));
  }

  perform(downloadId: string, action: BrowserDownloadAction): boolean {
    const item = this.#liveItems.get(downloadId);
    if (!item) return false;
    if (action === "pause") {
      item.pause();
      this.#setPaused(downloadId, true);
    }
    else if (action === "resume") {
      if (!item.canResume()) return false;
      item.resume();
      this.#setPaused(downloadId, false);
    } else item.cancel();
    return true;
  }

  remove(downloadId: string): boolean {
    if (this.#liveItems.has(downloadId)) return false;
    const downloads = this.#downloads.filter((download) => download.id !== downloadId);
    if (downloads.length === this.#downloads.length) return false;
    this.#downloads = downloads;
    this.#changed();
    return true;
  }

  removeSpace(spaceId: string): void {
    const ids = new Set(this.#downloads.filter((download) => download.spaceId === spaceId).map((download) => download.id));
    if (!ids.size) return;
    for (const id of ids) this.#liveItems.get(id)?.cancel();
    this.#downloads = this.#downloads.filter((download) => !ids.has(download.id));
    this.#changed();
  }

  async flush(): Promise<void> {
    if (this.#persistenceTimer) {
      clearTimeout(this.#persistenceTimer);
      this.#persistenceTimer = null;
      this.#queuePersistence();
    }
    await this.#lastPersistence;
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    if (this.#persistenceTimer) {
      clearTimeout(this.#persistenceTimer);
      this.#persistenceTimer = null;
      this.#queuePersistence();
    }
    for (const remove of [...this.#removeSessionListeners]) remove();
    for (const remove of this.#removeItemListeners.values()) remove();
    this.#removeItemListeners.clear();
    this.#liveItems.clear();
  }

  #willDownload(event: Event, item: DownloadItem, webContents: WebContents): void {
    let record: BrowserDownloadRecord;
    try {
      const spaceId = this.#resolveSpaceId(webContents);
      if (!spaceId) throw new Error("download_space_unavailable");
      record = validateDownloadRecord({
        id: randomUUID(),
        spaceId,
        url: item.getURL(),
        filename: item.getFilename(),
        state: "progressing",
        receivedBytes: item.getReceivedBytes(),
        totalBytes: item.getTotalBytes(),
        isPaused: item.isPaused(),
        startedAt: itemTime(item.getStartTime(), this.#now),
        ...optionalFilePath(item),
      });
    } catch (error) {
      event.preventDefault();
      this.#onError(error);
      return;
    }

    const updated = (_event: Event, state: "progressing" | "interrupted") => this.#updateFromItem(record.id, item, state);
    const done = (_event: Event, state: "completed" | "cancelled" | "interrupted") => {
      this.#removeItemListeners.get(record.id)?.();
      this.#removeItemListeners.delete(record.id);
      this.#liveItems.delete(record.id);
      this.#updateFromItem(record.id, item, state, itemTime(item.getEndTime(), this.#now));
    };
    item.on("updated", updated);
    item.on("done", done);
    this.#removeItemListeners.set(record.id, () => {
      item.removeListener("updated", updated);
      item.removeListener("done", done);
    });
    this.#liveItems.set(record.id, item);
    this.#downloads = [...this.#downloads, record];
    this.#changed();
  }

  #updateFromItem(
    downloadId: string,
    item: DownloadItem,
    state: BrowserDownloadRecord["state"],
    finishedAt?: string,
  ): void {
    const current = this.#downloads.find((download) => download.id === downloadId);
    if (!current) return;
    try {
      const next = validateDownloadRecord({
        ...current,
        state,
        receivedBytes: item.getReceivedBytes(),
        totalBytes: item.getTotalBytes(),
        isPaused: item.isPaused(),
        ...(finishedAt ? { finishedAt } : {}),
        ...optionalFilePath(item, current.filePath),
      });
      this.#downloads = this.#downloads.map((download) => download.id === downloadId ? next : download);
      this.#changed();
    } catch (error) {
      item.cancel();
      this.#onError(error);
    }
  }

  #setPaused(downloadId: string, isPaused: boolean): void {
    this.#downloads = this.#downloads.map((download) => download.id === downloadId ? { ...download, isPaused } : download);
    this.#changed();
  }

  #changed(): void {
    this.#emitChange();
    if (this.#persistenceTimer) return;
    this.#persistenceTimer = setTimeout(() => {
      this.#persistenceTimer = null;
      this.#queuePersistence();
    }, 250);
  }

  #queuePersistence(): void {
    const snapshot = this.#downloads.map((download) => ({ ...download }));
    const pending = this.#persistenceQueue.then(() => this.#store.replace(snapshot));
    this.#persistenceQueue = pending.catch(() => undefined);
    this.#lastPersistence = pending;
    void pending.catch(this.#onError);
  }

  #emitChange(): void {
    this.#onChange(this.snapshot());
  }
}

function validateDownloadRecord(record: BrowserDownloadRecord): BrowserDownloadRecord {
  return parseBrowserProfileDocument({ schemaVersion: 1, bookmarks: [], history: [], downloads: [record] }).downloads[0];
}

function optionalFilePath(item: DownloadItem, fallback?: string): { filePath?: string } {
  const path = item.getSavePath();
  if (path && isAbsolute(path)) return { filePath: path };
  return fallback ? { filePath: fallback } : {};
}

function itemTime(secondsSinceEpoch: number, now: () => Date): string {
  const milliseconds = secondsSinceEpoch * 1_000;
  return Number.isFinite(milliseconds) && milliseconds > 0 ? new Date(milliseconds).toISOString() : now().toISOString();
}
