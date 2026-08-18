import { copyFile, readFile } from "node:fs/promises";
import {
  emptyDesktopUserSettingsDocument,
  parseDesktopUserSettingsDocument,
  settingsSpaceId,
  isResumeUpkeepDue,
  type DesktopCandidateProfileSettings,
  type DesktopUserSettingsDocument,
  type DesktopUserSettingsUpdate,
} from "../src/desktop/userSettings";
import { writeFileAtomic } from "./atomicFile";

type ReadCandidate =
  | { kind: "valid"; document: DesktopUserSettingsDocument }
  | { kind: "missing" | "invalid" };

export type ResumeUpkeepClaim =
  | { allowed: true }
  | { allowed: false; reason: "disabled" | "not_due" | "settings_unreadable" };

export class UserSettingsStore {
  readonly #filePath: string;
  readonly #backupPath: string;
  #document = emptyDesktopUserSettingsDocument();
  #automationTrusted = true;
  #initialized = false;
  #writeQueue: Promise<void> = Promise.resolve();

  constructor(filePath: string) {
    this.#filePath = filePath;
    this.#backupPath = `${filePath}.bak`;
  }

  async initialize(): Promise<void> {
    const primary = await this.#readCandidate(this.#filePath);
    if (primary.kind === "valid") {
      this.#document = primary.document;
      this.#initialized = true;
      return;
    }
    const backup = await this.#readCandidate(this.#backupPath);
    if (backup.kind === "valid") {
      this.#document = backup.document;
      this.#initialized = true;
      await writeFileAtomic(this.#filePath, serialize(backup.document));
      return;
    }
    this.#document = emptyDesktopUserSettingsDocument();
    this.#automationTrusted = primary.kind === "missing" && backup.kind === "missing";
    this.#initialized = true;
  }

  read(): DesktopUserSettingsDocument {
    this.#assertInitialized();
    return structuredClone(this.#document);
  }

  readCandidateProfileSnapshot(): DesktopCandidateProfileSettings | null {
    this.#assertInitialized();
    return structuredClone(this.#document.cockpitSettings?.candidateProfile ?? null);
  }

  async update(update: DesktopUserSettingsUpdate): Promise<DesktopUserSettingsDocument> {
    return this.#enqueue(async () => {
      const next: DesktopUserSettingsDocument = {
        ...this.#document,
        revision: this.#document.revision + 1,
        ...(update.section === "cockpit" ? { cockpitSettings: update.value } : {}),
        ...(update.section === "workspace" ? { workspaceFolder: update.value } : {}),
        ...(update.section === "account_automation" ? { accountAutomation: update.value } : {}),
      };
      await this.#persist(next);
      this.#document = next;
      this.#automationTrusted = true;
      return structuredClone(next);
    });
  }

  async claimResumeUpkeepAttempt(spaceId: string, now = Date.now()): Promise<ResumeUpkeepClaim> {
    const parsedSpaceId = settingsSpaceId(spaceId);
    return this.#enqueue(async () => {
      if (!this.#automationTrusted) return { allowed: false, reason: "settings_unreadable" };
      if (this.#document.accountAutomation.hh[parsedSpaceId]?.resumeAutoRaiseEnabled === false) {
        return { allowed: false, reason: "disabled" };
      }
      const lastAttemptAt = this.#document.resumeUpkeepLastAttemptAt[parsedSpaceId];
      if (!isResumeUpkeepDue(lastAttemptAt, now)) {
        return { allowed: false, reason: "not_due" };
      }
      const next: DesktopUserSettingsDocument = {
        ...this.#document,
        revision: this.#document.revision + 1,
        resumeUpkeepLastAttemptAt: {
          ...this.#document.resumeUpkeepLastAttemptAt,
          [parsedSpaceId]: Math.max(1, Math.trunc(now)),
        },
      };
      await this.#persist(next);
      this.#document = next;
      return { allowed: true };
    });
  }

  async deleteSpace(spaceId: string): Promise<void> {
    const parsedSpaceId = settingsSpaceId(spaceId);
    await this.#enqueue(async () => {
      const hh = { ...this.#document.accountAutomation.hh };
      const deepseek = { ...this.#document.accountAutomation.deepseek };
      const attempts = { ...this.#document.resumeUpkeepLastAttemptAt };
      delete hh[parsedSpaceId];
      delete deepseek[parsedSpaceId];
      delete attempts[parsedSpaceId];
      const next: DesktopUserSettingsDocument = {
        ...this.#document,
        revision: this.#document.revision + 1,
        accountAutomation: { schemaVersion: 1, hh, deepseek },
        resumeUpkeepLastAttemptAt: attempts,
      };
      await this.#persist(next);
      this.#document = next;
    });
  }

  async flush(): Promise<void> {
    await this.#writeQueue;
  }

  async #persist(document: DesktopUserSettingsDocument): Promise<void> {
    await copyFile(this.#filePath, this.#backupPath).catch((error: unknown) => {
      if (!isMissingFile(error)) throw error;
    });
    await writeFileAtomic(this.#filePath, serialize(document));
  }

  async #readCandidate(path: string): Promise<ReadCandidate> {
    try {
      return { kind: "valid", document: parseDesktopUserSettingsDocument(JSON.parse(await readFile(path, "utf8")) as unknown) };
    } catch (error) {
      return isMissingFile(error) ? { kind: "missing" } : { kind: "invalid" };
    }
  }

  async #enqueue<T>(operation: () => Promise<T>): Promise<T> {
    this.#assertInitialized();
    const pending = this.#writeQueue.then(operation);
    this.#writeQueue = pending.then(() => undefined, () => undefined);
    return pending;
  }

  #assertInitialized(): void {
    if (!this.#initialized) throw new Error("user_settings_not_initialized");
  }
}

function serialize(document: DesktopUserSettingsDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

function isMissingFile(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "ENOENT");
}
