import { mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { writeFileAtomic } from "./atomicFile";

export const SITE_PERMISSION_SCOPES = [
  "clipboard-read",
  "geolocation",
  "media",
  "media:audio",
  "media:video",
  "notifications",
  "pointerLock",
] as const;

export type SitePermissionScope = (typeof SITE_PERMISSION_SCOPES)[number];

export type SitePermissionEntry = {
  spaceId: string;
  origin: string;
  scope: SitePermissionScope;
  allowed: boolean;
  updatedAt: string;
};

export type SitePermissionDocument = {
  schemaVersion: 1;
  entries: SitePermissionEntry[];
};

export const MAX_SITE_PERMISSION_ENTRIES = 5_000;

const MAX_SERIALIZED_LENGTH = 4 * 1024 * 1024;
const MAX_ORIGIN_LENGTH = 2_048;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/u;
const SCOPE_SET: ReadonlySet<string> = new Set(SITE_PERMISSION_SCOPES);

export function emptySitePermissionDocument(): SitePermissionDocument {
  return { schemaVersion: 1, entries: [] };
}

export function parseSitePermissionDocument(value: unknown): SitePermissionDocument {
  const document = exactRecord(value, ["schemaVersion", "entries"]);
  if (document.schemaVersion !== 1 || !Array.isArray(document.entries) || document.entries.length > MAX_SITE_PERMISSION_ENTRIES) {
    throw invalidStore();
  }
  const keys = new Set<string>();
  const entries = document.entries.map((candidate): SitePermissionEntry => {
    const item = exactRecord(candidate, ["allowed", "origin", "scope", "spaceId", "updatedAt"]);
    const entry: SitePermissionEntry = {
      spaceId: canonicalSpaceId(item.spaceId),
      origin: canonicalOrigin(item.origin),
      scope: permissionScope(item.scope),
      allowed: boolean(item.allowed),
      updatedAt: canonicalTimestamp(item.updatedAt),
    };
    const key = entryKey(entry.spaceId, entry.origin, entry.scope);
    if (keys.has(key)) throw invalidStore();
    keys.add(key);
    return entry;
  });
  return { schemaVersion: 1, entries };
}

export class SitePermissionStore {
  readonly #filePath: string;
  #writeQueue: Promise<void> = Promise.resolve();

  constructor(filePath: string) {
    this.#filePath = filePath;
  }

  async read(): Promise<SitePermissionDocument> {
    await this.#writeQueue;
    return structuredClone(await this.#readDocument());
  }

  async set(spaceId: string, origin: string, scope: SitePermissionScope, allowed: boolean): Promise<void> {
    await this.setMany(spaceId, origin, [{ scope, allowed }]);
  }

  async setMany(
    spaceId: string,
    origin: string,
    decisions: readonly { scope: SitePermissionScope; allowed: boolean }[],
  ): Promise<void> {
    const parsedSpaceId = canonicalSpaceId(spaceId);
    const parsedOrigin = canonicalOrigin(origin);
    const scopes = new Set<SitePermissionScope>();
    const parsed = decisions.map((decision) => {
      const scope = permissionScope(decision.scope);
      if (scopes.has(scope)) throw invalidStore();
      scopes.add(scope);
      return { scope, allowed: boolean(decision.allowed) };
    });
    if (parsed.length === 0) return;
    await this.#mutate((document) => {
      const updatedAt = new Date().toISOString();
      return {
        schemaVersion: 1,
        entries: [
          ...document.entries.filter((candidate) => candidate.spaceId !== parsedSpaceId || candidate.origin !== parsedOrigin || !scopes.has(candidate.scope)),
          ...parsed.map((decision): SitePermissionEntry => ({
            spaceId: parsedSpaceId,
            origin: parsedOrigin,
            ...decision,
            updatedAt,
          })),
        ].slice(-MAX_SITE_PERMISSION_ENTRIES),
      };
    });
  }

  async deleteOrigin(spaceId: string, origin: string): Promise<void> {
    const parsedSpaceId = canonicalSpaceId(spaceId);
    const parsedOrigin = canonicalOrigin(origin);
    await this.#mutate((document) => {
      const entries = document.entries.filter((entry) => entry.spaceId !== parsedSpaceId || entry.origin !== parsedOrigin);
      return entries.length === document.entries.length ? null : { schemaVersion: 1, entries };
    });
  }

  async deleteSpace(spaceId: string): Promise<void> {
    const parsedSpaceId = canonicalSpaceId(spaceId);
    await this.#mutate((document) => {
      const entries = document.entries.filter((entry) => entry.spaceId !== parsedSpaceId);
      return entries.length === document.entries.length ? null : { schemaVersion: 1, entries };
    });
  }

  async #mutate(update: (document: SitePermissionDocument) => SitePermissionDocument | null): Promise<void> {
    const pending = this.#writeQueue.then(async () => {
      const document = await this.#readDocument();
      const next = update(document);
      if (next) await this.#writeAtomic(parseSitePermissionDocument(next));
    });
    this.#writeQueue = pending.catch(() => undefined);
    await pending;
  }

  async #readDocument(): Promise<SitePermissionDocument> {
    const primary = await this.#readCandidate(this.#filePath);
    if (primary.kind === "valid") return primary.document;
    // Permission corruption must fail closed. Restoring an older backup could
    // silently resurrect a grant that the user has since revoked.
    return emptySitePermissionDocument();
  }

  async #readCandidate(path: string): Promise<
    | { kind: "valid"; document: SitePermissionDocument }
    | { kind: "missing" | "invalid" }
  > {
    try {
      const serialized = await readFile(path, "utf8");
      if (serialized.length > MAX_SERIALIZED_LENGTH) return { kind: "invalid" };
      return { kind: "valid", document: parseSitePermissionDocument(JSON.parse(serialized) as unknown) };
    } catch (error) {
      return isMissingFile(error) ? { kind: "missing" } : { kind: "invalid" };
    }
  }

  async #writeAtomic(document: SitePermissionDocument): Promise<void> {
    await mkdir(dirname(this.#filePath), { recursive: true });
    await writeDocumentAtomic(this.#filePath, document);
  }
}

async function writeDocumentAtomic(path: string, document: SitePermissionDocument): Promise<void> {
  await writeFileAtomic(path, `${JSON.stringify(document, null, 2)}\n`);
}

function exactRecord(value: unknown, expectedKeys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalidStore();
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const expected = [...expectedKeys].sort();
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) throw invalidStore();
  return record;
}

function canonicalSpaceId(value: unknown): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) throw invalidStore();
  return value;
}

function canonicalOrigin(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > MAX_ORIGIN_LENGTH || CONTROL_CHARACTER_PATTERN.test(value)) throw invalidStore();
  try {
    const url = new URL(value);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password || url.origin !== value) throw invalidStore();
    return url.origin;
  } catch {
    throw invalidStore();
  }
}

function permissionScope(value: unknown): SitePermissionScope {
  if (typeof value !== "string" || !SCOPE_SET.has(value)) throw invalidStore();
  return value as SitePermissionScope;
}

function boolean(value: unknown): boolean {
  if (typeof value !== "boolean") throw invalidStore();
  return value;
}

function canonicalTimestamp(value: unknown): string {
  if (typeof value !== "string") throw invalidStore();
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString() !== value) throw invalidStore();
  return value;
}

function entryKey(spaceId: string, origin: string, scope: SitePermissionScope): string {
  return `${spaceId}\u0000${origin}\u0000${scope}`;
}

function invalidStore(): Error {
  return new Error("invalid_site_permission_store");
}

function isMissingFile(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "ENOENT");
}
