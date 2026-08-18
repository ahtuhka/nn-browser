import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const MAX_LOG_CHARACTERS = 64_000;
const MAX_ENTRY_CHARACTERS = 4_000;
let pendingWrite = Promise.resolve();

export function appendBackgroundErrorLog(path: string, error: unknown, timestamp = new Date().toISOString()): Promise<void> {
  const entry = `${timestamp}\n${redactBackgroundError(error)}\n\n`.slice(0, MAX_ENTRY_CHARACTERS);
  const write = pendingWrite.then(async () => {
    await mkdir(dirname(path), { recursive: true });
    const current = await readFile(path, "utf8").catch((readError: unknown) => {
      if ((readError as NodeJS.ErrnoException)?.code === "ENOENT") return "";
      throw readError;
    });
    await writeFile(path, `${current}${entry}`.slice(-MAX_LOG_CHARACTERS), { encoding: "utf8", mode: 0o600 });
  });
  pendingWrite = write.catch(() => undefined);
  return write;
}

export function redactBackgroundError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const code = /^[a-z0-9_.:-]{1,240}$/iu.test(message.trim()) ? message.trim() : "background_error";
  const stack = error instanceof Error ? error.stack ?? "" : "";
  const frames = stack.split(/\r?\n/gu)
    .filter((line) => /^\s*at\s+/u.test(line))
    .slice(0, 12)
    .map(redactStackFrame);
  return [code, ...frames].join("\n").slice(0, MAX_ENTRY_CHARACTERS - 64);
}

function redactStackFrame(value: string): string {
  return value
    .replace(/https?:\/\/\S+/giu, "[url]")
    .replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/giu, "[email]")
    .replace(/\+?\d[\d ()-]{7,}\d/gu, "[phone]")
    .replace(/[a-z]:[\\/][^\s)]+/giu, "[local-path]")
    .replace(/\/(?:Users|home|tmp|var|private|opt)\/[^\s)]+/gu, "[local-path]");
}
