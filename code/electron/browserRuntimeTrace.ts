import { appendFile, mkdir, open, rename, stat, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import type { RuntimeTraceRecord, RuntimeTraceSink } from "../src/runtime/workflow/executeEffect";
import type { RuntimeSupportDiagnostics, RuntimeTraceHealth } from "../src/desktop/runtimeSupportDiagnostics";

/*
  Многодневная сессия пишет трассу непрерывно, и при прежнем потолке в 8 МБ и
  одном архиве история жила меньше трёх часов: самое интересное — конец долгого
  прогона — затирало собственное начало. Теперь 64 МБ на файл и четыре архивных
  поколения: суммарно до 320 МБ, порядка двух суток записи при наблюдаемом
  темпе. Диагностика дешевле дискового места, которое она занимает.
*/
const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;
const ARCHIVE_GENERATIONS = 4;
const SUPPORT_TRACE_BYTES = 128 * 1024;
const SUPPORT_ERROR_BYTES = 32 * 1024;
const SUPPORT_TRACE_RECORDS = 200;
const SUPPORT_ERROR_LINES = 200;

export class BrowserRuntimeTrace {
  readonly sink: RuntimeTraceSink;
  readonly #path: string;
  readonly #maxBytes: number;
  #pending = Promise.resolve();
  #health: RuntimeTraceHealth = { status: "healthy" };
  /* Размер файла ведём в памяти: stat на каждую запись — это лишний системный
     вызов до 20 раз в минуту часами подряд. null — «не знаем, спросить диск». */
  #currentBytes: number | null = null;

  constructor(path: string, maxBytes = DEFAULT_MAX_BYTES) {
    this.#path = path;
    this.#maxBytes = Math.max(1_024, maxBytes);
    this.sink = (record) => { this.write(record); };
  }

  write(record: RuntimeTraceRecord): void {
    const line = `${JSON.stringify(sanitizeRuntimeTraceRecord(record))}\n`;
    const write = this.#pending.then(async () => {
      await mkdir(dirname(this.#path), { recursive: true });
      if (this.#currentBytes === null) {
        this.#currentBytes = await stat(this.#path).then((value) => value.size).catch((error: unknown) => {
          if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return 0;
          throw error;
        });
      }
      // A log tailer on Windows may hold the file without delete sharing and make
      // rename fail. Rotation is best-effort; losing the live trace is not.
      if (this.#currentBytes + Buffer.byteLength(line) > this.#maxBytes) {
        await rotate(this.#path).catch(() => undefined);
        // Пересчитываем с диска: при сорванной ротации файл остался прежним.
        this.#currentBytes = null;
        this.#currentBytes = await stat(this.#path).then((value) => value.size).catch(() => 0);
      }
      await appendFile(this.#path, line, { encoding: "utf8", mode: 0o600 });
      this.#currentBytes += Buffer.byteLength(line);
    });
    this.#pending = write.catch((error: unknown) => {
      // После ошибки память может расходиться с диском — перечитаем размер.
      this.#currentBytes = null;
      if (this.#health.status === "healthy") {
        this.#health = {
          status: "degraded",
          reason: writeFailureReason(error),
          since: new Date().toISOString(),
        };
      }
    });
  }

  flush(): Promise<void> {
    return this.#pending;
  }

  health(): RuntimeTraceHealth {
    return { ...this.#health };
  }

  async supportSnapshot(errorLogPaths: readonly string[] = []): Promise<RuntimeSupportDiagnostics> {
    await this.flush();
    const traceText = await Promise.all([
      readUtf8Tail(`${this.#path}.1`, SUPPORT_TRACE_BYTES),
      readUtf8Tail(this.#path, SUPPORT_TRACE_BYTES),
    ]);
    const errorText = await Promise.all(errorLogPaths.map((path) => readUtf8Tail(path, SUPPORT_ERROR_BYTES)));
    return {
      generatedAt: new Date().toISOString(),
      traceHealth: this.health(),
      runtimeTraceTail: traceText.flatMap(parseTraceRecords).slice(-SUPPORT_TRACE_RECORDS),
      errorLogTail: errorText
        .flatMap((text) => text.split(/\r?\n/gu))
        .map(redactSupportLogLine)
        .filter(Boolean)
        .slice(-SUPPORT_ERROR_LINES),
    };
  }
}

function sanitizeRuntimeTraceRecord(record: RuntimeTraceRecord): Record<string, unknown> {
  return {
    schemaVersion: 1,
    event: safeIdentifier(record.event),
    occurredAt: validTimestamp(record.occurredAt),
    sessionId: safeIdentifier(record.sessionId),
    correlationId: safeIdentifier(record.correlationId),
    ...(record.collectionKind ? { collectionKind: record.collectionKind } : {}),
    ...(record.stage ? { stage: record.stage } : {}),
    ...(record.collectionStatus ? { collectionStatus: record.collectionStatus } : {}),
    ...numberField("accountCount", record.accountCount),
    ...numberField("completedUnits", record.completedUnits),
    ...numberField("totalUnits", record.totalUnits),
    ...numberField("observedEntities", record.observedEntities),
    ...numberField("errorCount", record.errorCount),
    ...numberField("visitedChats", record.visitedChats),
    ...numberField("messagesRead", record.messagesRead),
    ...(record.turboLaneId ? { turboLaneId: safeIdentifier(record.turboLaneId) } : {}),
    ...(record.deepSeekSpaceId ? { deepSeekSpaceId: safeIdentifier(record.deepSeekSpaceId) } : {}),
    ...(record.vacancyId ? { vacancyId: safeIdentifier(record.vacancyId) } : {}),
    ...(record.effectType ? { effectType: safeIdentifier(record.effectType) } : {}),
    ...(record.mutationLeaseRequired !== undefined ? { mutationLeaseRequired: record.mutationLeaseRequired } : {}),
    ...(record.outcome ? { outcome: record.outcome } : {}),
    ...numberField("durationMs", record.durationMs),
    ...numberField("completedEffectCount", record.completedEffectCount),
    ...numberField("activeLaneCount", record.activeLaneCount),
    ...numberField("inFlightLaneCount", record.inFlightLaneCount),
    ...numberField("terminalVacancyCount", record.terminalVacancyCount),
    ...numberField("queueVacancyCount", record.queueVacancyCount),
    ...numberField("revision", record.revision),
    ...numberField("changedRowCount", record.changedRowCount),
    ...numberField("payloadBytes", record.payloadBytes),
    ...numberField("decomposeMs", record.decomposeMs),
    ...numberField("encryptMs", record.encryptMs),
    ...numberField("sqliteMs", record.sqliteMs),
    ...(record.sqliteOffMainThread !== undefined ? { sqliteOffMainThread: record.sqliteOffMainThread } : {}),
    ...numberField("totalMs", record.totalMs),
    ...(record.reasonCode ? { reasonCode: safeIdentifier(record.reasonCode) } : {}),
    ...(record.accountKind ? { accountKind: record.accountKind } : {}),
    ...(record.accountStatus ? { accountStatus: safeIdentifier(record.accountStatus) } : {}),
    ...(record.pageKind ? { pageKind: safeIdentifier(record.pageKind) } : {}),
    ...numberField("resumesSeen", record.resumesSeen),
    ...numberField("raisedCount", record.raisedCount),
    ...numberField("cooldownSkippedCount", record.cooldownSkippedCount),
    ...numberField("diagnosticCount", record.diagnosticCount),
    ...(record.diagnostics?.length ? { diagnostics: record.diagnostics.slice(0, 20).map(safeIdentifier) } : {}),
  };
}

function safeIdentifier(value: string): string {
  const identifier = value.trim();
  return /^[a-z0-9_.:-]{1,240}$/iu.test(identifier) ? identifier : "redacted_identifier";
}

function validTimestamp(value: string): string {
  return Number.isFinite(Date.parse(value)) ? value : new Date().toISOString();
}

function numberField(name: string, value: number | undefined): Record<string, number> {
  return value === undefined || !Number.isFinite(value) ? {} : { [name]: Math.max(0, Math.trunc(value)) };
}

/* Сдвиг поколений: .3→.4, .2→.3, .1→.2, текущий→.1. Самое старое удаляется. */
async function rotate(path: string): Promise<void> {
  await unlink(`${path}.${ARCHIVE_GENERATIONS}`).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
  });
  for (let generation = ARCHIVE_GENERATIONS - 1; generation >= 1; generation -= 1) {
    await rename(`${path}.${generation}`, `${path}.${generation + 1}`).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
    });
  }
  await rename(path, `${path}.1`).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
  });
}

async function readUtf8Tail(path: string, maxBytes: number): Promise<string> {
  const handle = await open(path, "r").catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null;
    throw error;
  });
  if (!handle) return "";
  try {
    const file = await handle.stat();
    const length = Math.min(file.size, maxBytes);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, Math.max(0, file.size - length));
    return buffer.toString("utf8").replace(/^[^\r\n]*\r?\n/u, file.size > length ? "" : "$&");
  } finally {
    await handle.close();
  }
}

function parseTraceRecords(text: string): Record<string, unknown>[] {
  return text.split(/\r?\n/gu).flatMap((line) => {
    if (!line.trim()) return [];
    try {
      const value: unknown = JSON.parse(line);
      return value && typeof value === "object" && !Array.isArray(value) ? [value as Record<string, unknown>] : [];
    } catch {
      return [];
    }
  });
}

function writeFailureReason(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return `trace_write_failed:${typeof code === "string" && /^[A-Z0-9_]{1,32}$/u.test(code) ? code : "UNKNOWN"}`;
}

function redactSupportLogLine(value: string): string {
  return value
    .replace(/https?:\/\/\S+/giu, "[url]")
    .replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/giu, "[email]")
    .replace(/\+?\d[\d ()-]{7,}\d/gu, "[phone]")
    .replace(/[a-z]:[\\/][^\s)]+/giu, "[local-path]")
    .replace(/\/(?:Users|home|tmp|var|private|opt)\/[^\s)]+/gu, "[local-path]")
    .slice(0, 1_000);
}
