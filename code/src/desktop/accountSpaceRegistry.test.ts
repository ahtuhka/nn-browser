import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AccountSpaceRegistry } from "../../electron/accountSpaceRegistry";
import { parseRegistryDocument, type AccountSpace, type AccountSpaceRegistryDocument } from "./contracts";

const HH_ID = "8b13d6fe-1f0d-4c17-9ec8-6b37d1a91e71";
const DEEPSEEK_ID = "bcbe1b87-7d2f-48ee-bf5e-18c52da7f20e";
const NOW = "2026-07-11T08:00:00.000Z";
const roots: string[] = [];

const hh: AccountSpace = { id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW };
const deepseek: AccountSpace = { id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW };

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("account-space registry", () => {
  it("commits concurrent writes in call order without losing the latest document", async () => {
    const root = await mkdtemp(join(tmpdir(), "nn-account-spaces-"));
    roots.push(root);
    const path = join(root, "account-spaces.v1.json");
    const registry = new AccountSpaceRegistry(path);
    const first: AccountSpaceRegistryDocument = {
      schemaVersion: 1,
      spaces: [hh],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    };
    const second: AccountSpaceRegistryDocument = {
      schemaVersion: 1,
      spaces: [hh, deepseek],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: DEEPSEEK_ID },
    };

    await Promise.all([registry.write(first), registry.write(second)]);

    expect(await registry.read()).toEqual(parseRegistryDocument(second));
    expect(JSON.parse(await readFile(`${path}.bak`, "utf8"))).toEqual(parseRegistryDocument(first));
  });
});
