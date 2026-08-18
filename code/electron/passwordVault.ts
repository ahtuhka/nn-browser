import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { safeStorage } from "electron";

import { parseSpaceId, type SavedCredential } from "../src/desktop/contracts";
import { writeFileAtomic } from "./atomicFile";

type StoredCredential = SavedCredential & {
  spaceId: string;
  encryptedPassword: string;
};

type PasswordVaultDocument = {
  schemaVersion: 1;
  credentials: StoredCredential[];
};

const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/u;

export class PasswordVault {
  readonly #filePath: string;
  #writeQueue: Promise<void> = Promise.resolve();

  constructor(filePath: string) {
    this.#filePath = filePath;
  }

  async available(): Promise<boolean> {
    return safeStorage.isAsyncEncryptionAvailable();
  }

  async list(spaceId: string, origin: string): Promise<SavedCredential[]> {
    const document = await this.#read();
    return document.credentials
      .filter((credential) => credential.spaceId === parseSpaceId(spaceId) && credential.origin === canonicalOrigin(origin))
      .map(publicCredential)
      .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
  }

  async save(spaceId: string, origin: string, username: string, password: string): Promise<void> {
    if (!await this.available()) throw new Error("credential_storage_unavailable");
    const parsedSpaceId = parseSpaceId(spaceId);
    const parsedOrigin = canonicalOrigin(origin);
    const encryptedPassword = (await safeStorage.encryptStringAsync(password)).toString("base64");
    const document = await this.#read();
    const existing = document.credentials.find((credential) => credential.spaceId === parsedSpaceId && credential.origin === parsedOrigin && credential.username === username);
    const now = new Date().toISOString();
    const next: StoredCredential = existing
      ? { ...existing, encryptedPassword, updatedAt: now }
      : { id: randomUUID(), spaceId: parsedSpaceId, origin: parsedOrigin, username, encryptedPassword, createdAt: now, updatedAt: now };
    await this.#write({
      schemaVersion: 1,
      credentials: existing
        ? document.credentials.map((credential) => credential.id === existing.id ? next : credential)
        : [...document.credentials, next],
    });
  }

  async delete(spaceId: string, credentialId: string): Promise<void> {
    const parsedSpaceId = parseSpaceId(spaceId);
    const parsedCredentialId = parseSpaceId(credentialId);
    const document = await this.#read();
    if (!document.credentials.some((credential) => credential.id === parsedCredentialId && credential.spaceId === parsedSpaceId)) throw new Error("credential_not_found");
    await this.#write({
      schemaVersion: 1,
      credentials: document.credentials.filter((credential) => credential.id !== parsedCredentialId || credential.spaceId !== parsedSpaceId),
    });
  }

  async deleteSpace(spaceId: string): Promise<void> {
    const parsedSpaceId = parseSpaceId(spaceId);
    const document = await this.#read();
    const credentials = document.credentials.filter((credential) => credential.spaceId !== parsedSpaceId);
    if (credentials.length === document.credentials.length) return;
    await this.#write({ schemaVersion: 1, credentials });
  }

  async readPassword(spaceId: string, origin: string, credentialId: string): Promise<{ username: string; password: string }> {
    if (!await this.available()) throw new Error("credential_storage_unavailable");
    const parsedSpaceId = parseSpaceId(spaceId);
    const parsedOrigin = canonicalOrigin(origin);
    const parsedCredentialId = parseSpaceId(credentialId);
    const document = await this.#read();
    const credential = document.credentials.find((candidate) => candidate.id === parsedCredentialId && candidate.spaceId === parsedSpaceId && candidate.origin === parsedOrigin);
    if (!credential) throw new Error("credential_not_found");
    const decrypted = await safeStorage.decryptStringAsync(Buffer.from(credential.encryptedPassword, "base64"));
    if (decrypted.shouldReEncrypt) {
      const encryptedPassword = (await safeStorage.encryptStringAsync(decrypted.result)).toString("base64");
      await this.#write({
        schemaVersion: 1,
        credentials: document.credentials.map((candidate) => candidate.id === credential.id ? { ...candidate, encryptedPassword } : candidate),
      });
    }
    return { username: credential.username, password: decrypted.result };
  }

  async #read(): Promise<PasswordVaultDocument> {
    try {
      return parseDocument(JSON.parse(await readFile(this.#filePath, "utf8")) as unknown);
    } catch (error) {
      if (isMissingFile(error)) return { schemaVersion: 1, credentials: [] };
      throw new Error("credential_store_unreadable");
    }
  }

  async #write(document: PasswordVaultDocument): Promise<void> {
    const snapshot = parseDocument(document);
    const pending = this.#writeQueue.then(async () => {
      await writeFileAtomic(this.#filePath, `${JSON.stringify(snapshot, null, 2)}\n`);
    });
    this.#writeQueue = pending.catch(() => undefined);
    await pending;
  }
}

function publicCredential(credential: StoredCredential): SavedCredential {
  return {
    id: credential.id,
    origin: credential.origin,
    username: credential.username,
    createdAt: credential.createdAt,
    updatedAt: credential.updatedAt,
  };
}

function parseDocument(value: unknown): PasswordVaultDocument {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_password_vault");
  const record = value as Record<string, unknown>;
  if (record.schemaVersion !== 1 || !Array.isArray(record.credentials)) throw new Error("invalid_password_vault");
  const ids = new Set<string>();
  const credentials = record.credentials.map((candidate): StoredCredential => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) throw new Error("invalid_password_vault");
    const item = candidate as Record<string, unknown>;
    const id = parseSpaceId(item.id);
    if (ids.has(id)) throw new Error("invalid_password_vault");
    ids.add(id);
    if (typeof item.username !== "string" || !item.username || item.username.length > 512 || CONTROL_CHARACTER_PATTERN.test(item.username)) throw new Error("invalid_password_vault");
    if (typeof item.encryptedPassword !== "string" || item.encryptedPassword.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(item.encryptedPassword) || item.encryptedPassword.length > 32_768) throw new Error("invalid_password_vault");
    return {
      id,
      spaceId: parseSpaceId(item.spaceId),
      origin: canonicalOrigin(item.origin),
      username: item.username,
      encryptedPassword: item.encryptedPassword,
      createdAt: timestamp(item.createdAt),
      updatedAt: timestamp(item.updatedAt),
    };
  });
  return { schemaVersion: 1, credentials };
}

function canonicalOrigin(value: unknown): string {
  if (typeof value !== "string") throw new Error("invalid_password_vault");
  const url = new URL(value);
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || url.origin !== value) throw new Error("invalid_password_vault");
  return url.origin;
}

function timestamp(value: unknown): string {
  if (typeof value !== "string") throw new Error("invalid_password_vault");
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString() !== value) throw new Error("invalid_password_vault");
  return value;
}

function isMissingFile(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "ENOENT");
}
