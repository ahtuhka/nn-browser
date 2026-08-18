import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  MAX_SITE_PERMISSION_ENTRIES,
  SitePermissionStore,
  emptySitePermissionDocument,
  parseSitePermissionDocument,
  type SitePermissionDocument,
} from "./sitePermissionStore";

const SPACE_A = "8b13d6fe-1f0d-4c17-9ec8-6b37d1a91e71";
const SPACE_B = "bcbe1b87-7d2f-48ee-bf5e-18c52da7f20e";
const NOW = "2026-07-12T00:00:00.000Z";
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("SitePermissionStore", () => {
  it("round-trips allow and deny decisions and creates a private atomic file", async () => {
    const { store, path, root } = await createStore();
    expect(await store.read()).toEqual(emptySitePermissionDocument());

    await Promise.all([
      store.set(SPACE_A, "https://example.com", "geolocation", true),
      store.set(SPACE_A, "https://example.com", "notifications", false),
    ]);

    expect(await store.read()).toEqual({
      schemaVersion: 1,
      entries: [
        expect.objectContaining({ spaceId: SPACE_A, origin: "https://example.com", scope: "geolocation", allowed: true }),
        expect.objectContaining({ spaceId: SPACE_A, origin: "https://example.com", scope: "notifications", allowed: false }),
      ],
    });
    expect((await readdir(root)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    if (process.platform !== "win32") expect((await stat(path)).mode & 0o777).toBe(0o600);
  });

  it.each([
    ["space id", { schemaVersion: 1, entries: [entry({ spaceId: "not-a-uuid" })] }],
    ["non-canonical origin", { schemaVersion: 1, entries: [entry({ origin: "https://example.com/" })] }],
    ["origin credentials", { schemaVersion: 1, entries: [entry({ origin: "https://user:secret@example.com" })] }],
    ["origin scheme", { schemaVersion: 1, entries: [entry({ origin: "file://example.com" })] }],
    ["scope", { schemaVersion: 1, entries: [entry({ scope: "camera" })] }],
    ["allowed value", { schemaVersion: 1, entries: [entry({ allowed: "yes" })] }],
    ["timestamp", { schemaVersion: 1, entries: [entry({ updatedAt: "2026-07-12" })] }],
    ["duplicate key", { schemaVersion: 1, entries: [entry(), entry({ allowed: false })] }],
    ["unknown field", { schemaVersion: 1, entries: [{ ...entry(), extra: true }] }],
  ])("rejects invalid %s", (_label, document) => {
    expect(() => parseSitePermissionDocument(document)).toThrow("invalid_site_permission_store");
  });

  it("fails closed instead of restoring stale grants from a backup", async () => {
    const { store, path } = await createStore();
    await store.set(SPACE_A, "https://first.example", "media:audio", true);
    await store.set(SPACE_A, "https://first.example", "media:audio", false);
    await writeFile(`${path}.bak`, `${JSON.stringify({
      schemaVersion: 1,
      entries: [entry({ origin: "https://first.example", scope: "media:audio", allowed: true })],
    })}\n`, "utf8");
    await writeFile(path, "{broken", "utf8");

    expect(await store.read()).toEqual(emptySitePermissionDocument());
  });

  it("isolates spaces and origins and deletes only the requested origin or space", async () => {
    const { store } = await createStore();
    await Promise.all([
      store.set(SPACE_A, "https://one.example", "clipboard-read", true),
      store.set(SPACE_A, "https://two.example", "pointerLock", false),
      store.set(SPACE_B, "https://one.example", "clipboard-read", false),
    ]);

    await store.deleteOrigin(SPACE_A, "https://one.example");
    expect((await store.read()).entries).toEqual([
      expect.objectContaining({ spaceId: SPACE_A, origin: "https://two.example" }),
      expect.objectContaining({ spaceId: SPACE_B, origin: "https://one.example" }),
    ]);

    await store.deleteSpace(SPACE_B);
    expect((await store.read()).entries).toEqual([
      expect.objectContaining({ spaceId: SPACE_A, origin: "https://two.example" }),
    ]);
  });

  it("commits a multi-scope decision as one document mutation", async () => {
    const { store } = await createStore();
    await store.setMany(SPACE_A, "https://media.example", [
      { scope: "media:audio", allowed: true },
      { scope: "media:video", allowed: false },
    ]);

    expect((await store.read()).entries).toEqual([
      expect.objectContaining({ origin: "https://media.example", scope: "media:audio", allowed: true }),
      expect.objectContaining({ origin: "https://media.example", scope: "media:video", allowed: false }),
    ]);
    await expect(store.setMany(SPACE_A, "https://media.example", [
      { scope: "media:audio", allowed: true },
      { scope: "media:audio", allowed: false },
    ])).rejects.toThrow("invalid_site_permission_store");
  });

  it("keeps only the most recently touched bounded entries", async () => {
    const { store, path } = await createStore();
    const document: SitePermissionDocument = {
      schemaVersion: 1,
      entries: Array.from({ length: MAX_SITE_PERMISSION_ENTRIES }, (_, index) => ({
        spaceId: SPACE_A,
        origin: `https://site-${index}.example`,
        scope: "geolocation" as const,
        allowed: true,
        updatedAt: NOW,
      })),
    };
    await writeFile(path, `${JSON.stringify(document)}\n`, { encoding: "utf8", mode: 0o600 });

    await store.set(SPACE_B, "https://newest.example", "notifications", false);
    const stored = await store.read();

    expect(stored.entries).toHaveLength(MAX_SITE_PERMISSION_ENTRIES);
    expect(stored.entries[0]?.origin).toBe("https://site-1.example");
    expect(stored.entries.at(-1)).toEqual(expect.objectContaining({
      spaceId: SPACE_B,
      origin: "https://newest.example",
      scope: "notifications",
      allowed: false,
    }));
    expect(() => parseSitePermissionDocument({ ...document, entries: [...document.entries, entry()] })).toThrow("invalid_site_permission_store");
  });
});

function entry(overrides: Record<string, unknown> = {}) {
  return {
    spaceId: SPACE_A,
    origin: "https://example.com",
    scope: "media",
    allowed: true,
    updatedAt: NOW,
    ...overrides,
  };
}

async function createStore(): Promise<{ store: SitePermissionStore; path: string; root: string }> {
  const root = await mkdtemp(join(tmpdir(), `nn-site-permissions-${randomUUID()}-`));
  roots.push(root);
  const path = join(root, "site-permissions.v1.json");
  return { store: new SitePermissionStore(path), path, root };
}
