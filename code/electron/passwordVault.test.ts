import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  available: true,
  shouldReEncrypt: false,
  generation: 1,
  encryptStringAsync: vi.fn(async (plainText: string) => Buffer.from(`cipher-${storage.generation}:${plainText}`, "utf8")),
  decryptStringAsync: vi.fn(async (encrypted: Buffer) => ({
    shouldReEncrypt: storage.shouldReEncrypt,
    result: encrypted.toString("utf8").replace(/^cipher-\d+:/u, ""),
  })),
}));

vi.mock("electron", () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: vi.fn(async () => storage.available),
    encryptStringAsync: storage.encryptStringAsync,
    decryptStringAsync: storage.decryptStringAsync,
  },
}));

import { PasswordVault } from "./passwordVault";

const SPACE_A = "8b13d6fe-1f0d-4c17-9ec8-6b37d1a91e71";
const SPACE_B = "bcbe1b87-7d2f-48ee-bf5e-18c52da7f20e";
const ORIGIN_A = "https://hh.ru";
const ORIGIN_B = "https://chat.deepseek.com";
const roots: string[] = [];

afterEach(async () => {
  storage.available = true;
  storage.shouldReEncrypt = false;
  storage.generation = 1;
  storage.encryptStringAsync.mockClear();
  storage.decryptStringAsync.mockClear();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("PasswordVault", () => {
  it("persists only encrypted password material and exposes metadata separately", async () => {
    const { vault, path } = await createVault();

    await vault.save(SPACE_A, ORIGIN_A, "candidate@example.com", "correct horse battery staple");

    const raw = await readFile(path, "utf8");
    expect(raw).not.toContain("correct horse battery staple");
    expect(raw).toContain("Y2lwaGVyLTE6Y29ycmVjdCBob3JzZSBiYXR0ZXJ5IHN0YXBsZQ==");
    const listed = await vault.list(SPACE_A, ORIGIN_A);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ origin: ORIGIN_A, username: "candidate@example.com" });
    expect(listed[0]).not.toHaveProperty("encryptedPassword");
    await expect(vault.readPassword(SPACE_A, ORIGIN_A, listed[0].id)).resolves.toEqual({
      username: "candidate@example.com",
      password: "correct horse battery staple",
    });
  });

  it("isolates credentials by both Account Space and exact origin", async () => {
    const { vault } = await createVault();
    await vault.save(SPACE_A, ORIGIN_A, "candidate@example.com", "secret");
    const [credential] = await vault.list(SPACE_A, ORIGIN_A);

    await expect(vault.list(SPACE_B, ORIGIN_A)).resolves.toEqual([]);
    await expect(vault.list(SPACE_A, ORIGIN_B)).resolves.toEqual([]);
    await expect(vault.readPassword(SPACE_B, ORIGIN_A, credential.id)).rejects.toThrow("credential_not_found");
    await expect(vault.readPassword(SPACE_A, ORIGIN_B, credential.id)).rejects.toThrow("credential_not_found");
  });

  it("removes every saved credential when its Account Space is deleted", async () => {
    const { vault } = await createVault();
    await vault.save(SPACE_A, ORIGIN_A, "first@example.com", "secret-a");
    await vault.save(SPACE_B, ORIGIN_A, "second@example.com", "secret-b");

    await vault.deleteSpace(SPACE_A);

    await expect(vault.list(SPACE_A, ORIGIN_A)).resolves.toEqual([]);
    await expect(vault.list(SPACE_B, ORIGIN_A)).resolves.toHaveLength(1);
  });

  it("re-encrypts a credential when the operating-system key provider requests rotation", async () => {
    const { vault, path } = await createVault();
    await vault.save(SPACE_A, ORIGIN_A, "candidate@example.com", "secret");
    const [credential] = await vault.list(SPACE_A, ORIGIN_A);
    const before = await readFile(path, "utf8");
    storage.shouldReEncrypt = true;
    storage.generation = 2;

    await expect(vault.readPassword(SPACE_A, ORIGIN_A, credential.id)).resolves.toMatchObject({ password: "secret" });

    const after = await readFile(path, "utf8");
    expect(after).not.toBe(before);
    expect(after).toContain(Buffer.from("cipher-2:secret").toString("base64"));
  });

  it("refuses save and fill when system encryption is unavailable", async () => {
    const { vault } = await createVault();
    storage.available = false;

    await expect(vault.save(SPACE_A, ORIGIN_A, "candidate@example.com", "secret")).rejects.toThrow("credential_storage_unavailable");
    await expect(vault.readPassword(SPACE_A, ORIGIN_A, "11111111-1111-4111-8111-111111111111")).rejects.toThrow("credential_storage_unavailable");
    expect(storage.encryptStringAsync).not.toHaveBeenCalled();
    expect(storage.decryptStringAsync).not.toHaveBeenCalled();
  });

  it("does not overwrite a corrupt vault while attempting to save", async () => {
    const { vault, path } = await createVault();
    const corrupt = "{ definitely-not-valid-json";
    await writeFile(path, corrupt, "utf8");

    await expect(vault.save(SPACE_A, ORIGIN_A, "candidate@example.com", "secret")).rejects.toThrow("credential_store_unreadable");

    await expect(readFile(path, "utf8")).resolves.toBe(corrupt);
  });
});

async function createVault(): Promise<{ vault: PasswordVault; path: string }> {
  const root = await mkdtemp(join(tmpdir(), "nn-password-vault-"));
  roots.push(root);
  const path = join(root, "password-vault.v1.json");
  return { vault: new PasswordVault(path), path };
}
