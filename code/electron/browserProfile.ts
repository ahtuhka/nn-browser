import { randomUUID } from "node:crypto";
import type { BrowserLibraryPage, BrowserLibrarySection } from "../src/desktop/contracts";

import {
  type BrowserBookmark,
  type BrowserDownloadRecord,
  type BrowserProfileDocument,
  type BrowserProfileMutation,
  BrowserProfileStore,
  browserDownloadRecordEquals,
  emptyBrowserProfileDocument,
} from "./browserProfileStore";

type BrowserProfilePersistence = Pick<BrowserProfileStore, "read" | "write"> & Partial<Pick<BrowserProfileStore, "applyMutation" | "queryLibrary" | "writeRedacted" | "close">>;
type BrowserProfileSection = "bookmarks" | "history" | "downloads";

const MAX_BOOKMARKS = 5_000;
const MAX_HISTORY = 5_000;
const MAX_DOWNLOADS = 500;

export class BrowserProfile {
  readonly #persistence: BrowserProfilePersistence;
  readonly #onChange: () => void;
  #document = emptyBrowserProfileDocument();
  #bookmarkPreview: BrowserBookmark[] = [];
  #revision = 0;
  #mutationQueue: Promise<void> = Promise.resolve();

  constructor(persistence: BrowserProfilePersistence, onChange: () => void = () => undefined) {
    this.#persistence = persistence;
    this.#onChange = onChange;
  }

  async initialize(): Promise<void> {
    this.#document = await this.#persistence.read();
    this.#refreshBookmarkPreview();
    if (this.#document.downloads.some((download) => download.state === "progressing")) {
      const finishedAt = new Date().toISOString();
      const nextDocument = {
        ...this.#document,
        downloads: this.#document.downloads.map((download) => download.state === "progressing"
          ? { ...download, state: "interrupted", finishedAt }
          : download),
      } satisfies BrowserProfileDocument;
      if (this.#persistence.applyMutation) {
        await this.#persistence.applyMutation(downloadSyncMutation(this.#document.downloads, nextDocument.downloads));
        this.#document = nextDocument;
      } else {
        this.#document = await this.#persistence.write(nextDocument);
      }
      this.#revision += 1;
    }
  }

  revision(): number {
    return this.#revision;
  }

  snapshot(): BrowserProfileDocument {
    return structuredClone(this.#document);
  }

  bookmarks(): BrowserBookmark[] {
    return structuredClone(this.#document.bookmarks);
  }

  bookmarkPreview(): BrowserBookmark[] {
    return structuredClone(this.#bookmarkPreview);
  }

  bookmarkCount(): number {
    return this.#document.bookmarks.length;
  }

  bookmarkByUrl(url: string): BrowserBookmark | null {
    const href = canonicalHttpUrl(url);
    const bookmark = this.#document.bookmarks.find((candidate) => candidate.url === href);
    return bookmark ? structuredClone(bookmark) : null;
  }

  isBookmarked(url: string): boolean {
    const href = canonicalHttpUrl(url);
    return this.#document.bookmarks.some((bookmark) => bookmark.url === href);
  }

  async queryLibrary(section: BrowserLibrarySection, query: string, offset: number, limit: number): Promise<BrowserLibraryPage> {
    await this.#mutationQueue;
    const result = this.#persistence.queryLibrary
      ? await this.#persistence.queryLibrary(section, query, offset, limit)
      : queryInMemory(this.#document, section, query, offset, limit);
    const page = { ...result, offset, limit, nextOffset: offset + result.items.length < result.total ? offset + result.items.length : null, revision: this.#revision };
    return page as BrowserLibraryPage;
  }

  async recordVisit(input: { spaceId: string; url: string; title: string }): Promise<void> {
    const visit = { id: randomUUID(), spaceId: input.spaceId, url: canonicalHttpUrl(input.url), title: cleanTitle(input.title), visitedAt: new Date().toISOString() };
    await this.#mutate((document) => {
      document.history.push(visit);
      if (document.history.length > MAX_HISTORY) document.history.splice(0, document.history.length - MAX_HISTORY);
    }, { type: "append-history", visit }, false, ["history"]);
  }

  async toggleBookmark(url: string, title: string): Promise<boolean> {
    const href = canonicalHttpUrl(url);
    let bookmarked = false;
    let persistenceOperation: BrowserProfileMutation | null = null;
    await this.#mutate((document) => {
      const existing = document.bookmarks.find((bookmark) => bookmark.url === href);
      if (existing) {
        document.bookmarks = document.bookmarks.filter((bookmark) => bookmark.id !== existing.id);
        persistenceOperation = { type: "remove-bookmark", bookmarkId: existing.id };
        return;
      }
      const timestamp = new Date().toISOString();
      const bookmark: BrowserBookmark = {
        id: randomUUID(),
        url: href,
        title: cleanTitle(title),
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      document.bookmarks.push(bookmark);
      if (document.bookmarks.length > MAX_BOOKMARKS) document.bookmarks.splice(0, document.bookmarks.length - MAX_BOOKMARKS);
      bookmarked = true;
      persistenceOperation = { type: "upsert-bookmark", bookmark };
    }, () => {
      if (!persistenceOperation) throw new Error("browser_profile_mutation_missing");
      return persistenceOperation;
    }, false, ["bookmarks"]);
    return bookmarked;
  }

  async removeBookmark(bookmarkId: string): Promise<void> {
    await this.#mutate((document) => {
      document.bookmarks = document.bookmarks.filter((bookmark) => bookmark.id !== bookmarkId);
    }, { type: "remove-bookmark", bookmarkId }, false, ["bookmarks"]);
  }

  async clearHistory(): Promise<void> {
    await this.#mutate((document) => { document.history = []; }, { type: "clear-history" }, false, ["history"]);
  }

  async removeHistoryVisit(visitId: string): Promise<void> {
    await this.#mutate((document) => {
      document.history = document.history.filter((visit) => visit.id !== visitId);
    }, { type: "remove-history", visitId }, false, ["history"]);
  }

  async replaceDownloads(downloads: BrowserDownloadRecord[]): Promise<void> {
    const bounded = downloads.slice(-MAX_DOWNLOADS);
    await this.#mutate(
      (document) => { document.downloads = bounded; },
      (document) => downloadSyncMutation(this.#document.downloads, document.downloads),
      false,
      ["downloads"],
    );
  }

  async deleteSpace(spaceId: string): Promise<void> {
    await this.#mutate((document) => {
      document.history = document.history.filter((visit) => visit.spaceId !== spaceId);
      document.downloads = document.downloads.filter((download) => download.spaceId !== spaceId);
    }, { type: "delete-space", spaceId }, true, ["history", "downloads"]);
  }

  async flush(): Promise<void> {
    await this.#mutationQueue;
  }

  close(): void {
    this.#persistence.close?.();
  }

  async #mutate(
    mutation: (document: BrowserProfileDocument) => void,
    persistenceMutation?: BrowserProfileMutation | ((document: BrowserProfileDocument) => BrowserProfileMutation),
    redactBackup = false,
    changedSections: readonly BrowserProfileSection[] = ["bookmarks", "history", "downloads"],
  ): Promise<void> {
    const pending = this.#mutationQueue.then(async () => {
      const changed = new Set(changedSections);
      const document: BrowserProfileDocument = {
        ...this.#document,
        bookmarks: changed.has("bookmarks") ? [...this.#document.bookmarks] : this.#document.bookmarks,
        history: changed.has("history") ? [...this.#document.history] : this.#document.history,
        downloads: changed.has("downloads") ? [...this.#document.downloads] : this.#document.downloads,
      };
      mutation(document);
      const operation = typeof persistenceMutation === "function" ? persistenceMutation(document) : persistenceMutation;
      if (operation && this.#persistence.applyMutation && !redactBackup) {
        await this.#persistence.applyMutation(operation);
        this.#document = document;
      } else {
        this.#document = await (redactBackup && this.#persistence.writeRedacted
          ? this.#persistence.writeRedacted(document)
          : this.#persistence.write(document));
      }
      if (changed.has("bookmarks")) this.#refreshBookmarkPreview();
      this.#revision += 1;
      this.#onChange();
    });
    this.#mutationQueue = pending.catch(() => undefined);
    await pending;
  }

  #refreshBookmarkPreview(): void {
    this.#bookmarkPreview = [...this.#document.bookmarks]
      .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
      .slice(0, 6);
  }
}

function downloadSyncMutation(
  previous: readonly BrowserDownloadRecord[],
  next: readonly BrowserDownloadRecord[],
): BrowserProfileMutation {
  const previousById = new Map(previous.map((download) => [download.id, download]));
  const nextIds = new Set(next.map((download) => download.id));
  return {
    type: "sync-downloads",
    upserts: next.filter((download) => !browserDownloadRecordEquals(previousById.get(download.id), download)),
    removeIds: previous.filter((download) => !nextIds.has(download.id)).map((download) => download.id),
  };
}

function canonicalHttpUrl(value: string): string {
  const url = new URL(value);
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) throw new Error("invalid_browser_profile");
  return url.href;
}

function cleanTitle(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/gu, " ").replace(/\s+/gu, " ").trim().slice(0, 512);
}

function queryInMemory(document: BrowserProfileDocument, section: BrowserLibrarySection, query: string, offset: number, limit: number) {
  const needle = query.trim().normalize("NFKC").toLocaleLowerCase("ru");
  if (section === "history") {
    const items = [...document.history]
      .filter((item) => !needle || `${item.title} ${item.url}`.normalize("NFKC").toLocaleLowerCase("ru").includes(needle))
      .sort((left, right) => Date.parse(right.visitedAt) - Date.parse(left.visitedAt));
    return { section, total: items.length, items: items.slice(offset, offset + limit) } as const;
  }
  if (section === "bookmarks") {
    const items = [...document.bookmarks]
      .filter((item) => !needle || `${item.title} ${item.url}`.normalize("NFKC").toLocaleLowerCase("ru").includes(needle))
      .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
    return { section, total: items.length, items: items.slice(offset, offset + limit) } as const;
  }
  const items = [...document.downloads]
    .filter((item) => !needle || `${item.filename} ${item.url}`.normalize("NFKC").toLocaleLowerCase("ru").includes(needle))
    .sort((left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt));
  return { section, total: items.length, items: items.slice(offset, offset + limit) } as const;
}
