import { copyFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  emptyRegistryDocument,
  parseRegistryDocument,
  type AccountSpaceRegistryDocument,
  type CurrentAccountSpaceRegistryDocument,
} from "../src/desktop/contracts";
import { writeFileAtomic } from "./atomicFile";

export class AccountSpaceRegistry {
  readonly #filePath: string;
  readonly #backupPath: string;
  #writeQueue: Promise<void> = Promise.resolve();

  constructor(filePath: string) {
    this.#filePath = filePath;
    this.#backupPath = `${filePath}.bak`;
  }

  async read(): Promise<CurrentAccountSpaceRegistryDocument> {
    const primary = await this.#readCandidate(this.#filePath);
    if (primary.kind === "valid") return primary.document;
    if (primary.kind === "missing") {
      const backup = await this.#readCandidate(this.#backupPath);
      return backup.kind === "valid" ? backup.document : emptyRegistryDocument();
    }

    const backup = await this.#readCandidate(this.#backupPath);
    if (backup.kind !== "valid") throw new Error("account_space_registry_unreadable");
    await this.#writeAtomic(backup.document, false);
    return backup.document;
  }

  async write(document: AccountSpaceRegistryDocument, options: { mirrorBackup?: boolean } = {}): Promise<void> {
    const snapshot = parseRegistryDocument(document);
    const pending = this.#writeQueue.then(async () => {
      await this.#writeAtomic(snapshot, true);
      if (options.mirrorBackup) await this.#writeDocumentAtomic(this.#backupPath, snapshot);
    });
    this.#writeQueue = pending.catch(() => undefined);
    await pending;
  }

  async #readCandidate(path: string): Promise<
    | { kind: "valid"; document: CurrentAccountSpaceRegistryDocument }
    | { kind: "missing" | "invalid" }
  > {
    try {
      return { kind: "valid", document: parseRegistryDocument(JSON.parse(await readFile(path, "utf8")) as unknown) };
    } catch (error) {
      return isMissingFile(error) ? { kind: "missing" } : { kind: "invalid" };
    }
  }

  async #writeAtomic(document: CurrentAccountSpaceRegistryDocument, preserveCurrent: boolean): Promise<void> {
    await mkdir(dirname(this.#filePath), { recursive: true });
    if (preserveCurrent) await copyFile(this.#filePath, this.#backupPath).catch((error: unknown) => {
      if (!isMissingFile(error)) throw error;
    });
    await this.#writeDocumentAtomic(this.#filePath, document);
  }

  async #writeDocumentAtomic(path: string, document: CurrentAccountSpaceRegistryDocument): Promise<void> {
    await writeFileAtomic(path, `${JSON.stringify(document, null, 2)}\n`);
  }
}

function isMissingFile(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "ENOENT");
}
