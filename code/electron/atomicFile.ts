import { randomUUID } from "node:crypto";
import { mkdir, open, rename, unlink } from "node:fs/promises";
import { dirname } from "node:path";

type ReplaceOperations = {
  rename: typeof rename;
  unlink: typeof unlink;
};

const replaceOperations: ReplaceOperations = { rename, unlink };

export async function writeFileAtomic(path: string, contents: string | Uint8Array): Promise<void> {
  const directory = dirname(path);
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  await mkdir(directory, { recursive: true });
  const handle = await open(temporaryPath, "wx", 0o600);
  try {
    try {
      await handle.writeFile(contents);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await replaceFilePreservingTarget(temporaryPath, path);
    await syncDirectory(directory);
  } finally {
    await unlink(temporaryPath).catch(() => undefined);
  }
}

export async function replaceFilePreservingTarget(
  from: string,
  to: string,
  operations: ReplaceOperations = replaceOperations,
): Promise<void> {
  try {
    await operations.rename(from, to);
    return;
  } catch (error) {
    if (!isReplaceConflict(error)) throw error;
  }

  const backup = `${to}.${randomUUID()}.replace-backup`;
  let targetMoved = false;
  try {
    await operations.rename(to, backup);
    targetMoved = true;
    await operations.rename(from, to);
  } catch (error) {
    if (targetMoved) {
      try {
        await operations.rename(backup, to);
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], "atomic_file_replace_and_rollback_failed");
      }
    }
    throw error;
  }
  await operations.unlink(backup).catch(() => undefined);
}

export async function syncDirectory(path: string): Promise<void> {
  if (process.platform === "win32") return;
  const handle = await open(path, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function isReplaceConflict(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("code" in error)) return false;
  const code = (error as { code?: unknown }).code;
  return code === "EEXIST" || code === "EPERM";
}
