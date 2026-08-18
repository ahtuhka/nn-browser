import { createWriteStream } from "node:fs";
import { open, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { finished } from "node:stream/promises";
import { dirname } from "node:path";
import type { CandidateCrmBackendSnapshot } from "../src/domain/candidate-crm/CandidateCrmSnapshot";
import type { CandidateCrmEntityInput } from "./candidateCrmStore";
import { replaceFilePreservingTarget, syncDirectory } from "./atomicFile";
import type { DesktopCandidateProfileSettings } from "../src/desktop/userSettings";

export type CandidateCrmExportEnvironment = {
  appVersion: string;
  electronVersion: string;
  chromiumVersion: string;
  platform: NodeJS.Platform;
  arch: string;
};

export async function writeCandidateCrmPersonalArchive(
  destination: string,
  snapshot: CandidateCrmBackendSnapshot,
  entityPages: AsyncIterable<readonly CandidateCrmEntityInput[]>,
  exportedAt = new Date().toISOString(),
  candidateSearchProfile: DesktopCandidateProfileSettings | null = null,
): Promise<void> {
  const header = JSON.stringify({
    schemaVersion: 1,
    exportKind: "personal_archive",
    exportedAt,
    privacy: "This user-requested archive contains the current authoritative CRM state, including personal profile, vacancy, company, conversation, questionnaire and automation data. It is not a raw historical diagnostics dump. Store it securely.",
    candidateSearchProfile: structuredClone(candidateSearchProfile),
    currentProjection: structuredClone(snapshot),
  }, null, 2);
  await writeCandidateCrmFile(destination, async (stream) => {
    await writeChunk(stream, `${header.slice(0, -2)},\n  "currentEntities": [`);
    let first = true;
    for await (const page of entityPages) {
      let chunk = "";
      for (const entity of page) {
        const serialized = `${first ? "\n    " : ",\n    "}${JSON.stringify(entity)}`;
        if (chunk && chunk.length + serialized.length > 1_048_576) {
          await writeChunk(stream, chunk);
          chunk = "";
        }
        chunk += serialized;
        first = false;
      }
      if (chunk) await writeChunk(stream, chunk);
    }
    await writeChunk(stream, `${first ? "" : "\n  "}]\n}\n`);
  });
}

export async function writeCandidateCrmJsonFile(destination: string, value: unknown): Promise<void> {
  await writeCandidateCrmFile(destination, (stream) => writeChunk(stream, `${JSON.stringify(value, null, 2)}\n`));
}

export function buildCandidateCrmSupportBundle(snapshot: CandidateCrmBackendSnapshot, environment: CandidateCrmExportEnvironment, exportedAt = new Date().toISOString()) {
  const stageCounts = countBy(snapshot.crm.opportunities, (item) => item.hiringStage);
  const actionCounts = countBy(snapshot.crm.actions, (item) => item.kind);
  const taskStatusCounts = countBy([...snapshot.autopilot.tasks, ...snapshot.autopilot.replyTasks], (item) => item.status);
  return {
    schemaVersion: 1 as const,
    exportKind: "redacted_support_bundle" as const,
    exportedAt,
    privacy: "No profile, company, vacancy, conversation, form-answer, URL, account label, email, phone, stable entity ID or AI text is included.",
    environment,
    collection: {
      status: snapshot.collection.status,
      currentRunKind: snapshot.collection.currentRunKind,
      lastStartedAt: snapshot.collection.lastStartedAt,
      lastFinishedAt: snapshot.collection.lastFinishedAt,
      nextScheduledAt: snapshot.collection.nextScheduledAt,
      blockedReason: snapshot.collection.blockedReason,
      progress: snapshot.collection.progress ? {
        collectionKind: snapshot.collection.progress.collectionKind,
        stage: snapshot.collection.progress.stage,
        accountIndex: snapshot.collection.progress.accountIndex,
        accountCount: snapshot.collection.progress.accountCount,
        completedUnits: snapshot.collection.progress.completedUnits,
        totalUnits: snapshot.collection.progress.totalUnits,
        observedEntities: snapshot.collection.progress.observedEntities,
        errorCount: snapshot.collection.progress.errorCount,
      } : null,
    },
    crm: {
      generatedAt: snapshot.crm.generatedAt,
      sourceUpdatedAt: snapshot.crm.sourceUpdatedAt,
      lastCollectionAt: snapshot.crm.lastCollectionAt,
      sourceCompleteness: snapshot.crm.sourceCompleteness,
      freshness: snapshot.crm.freshness,
      sourceErrorCodes: redactedSourceErrorCodes(snapshot.crm.sourceErrors),
      totals: snapshot.crm.totals,
      stageCounts,
      actionCounts,
    },
    autopilot: {
      enabled: snapshot.autopilot.enabled,
      armed: snapshot.autopilot.armed,
      running: snapshot.autopilot.running,
      pausedReason: snapshot.autopilot.pausedReason,
      nextWakeAt: snapshot.autopilot.nextWakeAt,
      taskStatusCounts,
      agenda: {
        current: snapshot.autopilot.agenda.current?.kind ?? null,
        next: snapshot.autopilot.agenda.next.length,
        needsHelp: snapshot.autopilot.agenda.needsHelp.length,
        completedToday: snapshot.autopilot.agenda.completedTodayTotal,
        dismissedToday: snapshot.autopilot.agenda.dismissedTodayTotal,
        nextWakeAt: snapshot.autopilot.agenda.nextWakeAt,
      },
      runEvents: snapshot.autopilot.runEvents.map((event) => ({
        occurredAt: event.occurredAt,
        event: event.event,
        attempt: event.attempt,
        errorCode: redactedErrorCode(event.errorCode),
        nextAttemptAt: event.nextAttemptAt,
        provider: event.provider,
        commandId: safeCommandId(event.commandId),
        durationMs: duration(event.operationStartedAt, event.operationFinishedAt),
      })),
      receipts: (snapshot.autopilot.actionReceipts ?? []).map((receipt) => ({
        workKind: receipt.workKind,
        provider: receipt.provider,
        commandId: safeCommandId(receipt.commandId),
        status: receipt.status,
        scheduledAt: receipt.scheduledAt,
        settledAt: receipt.settledAt,
        confirmationKind: receipt.confirmationKind,
        identityDisclosure: receipt.executionIdentity?.disclosure ?? null,
      })),
    },
    summaryGeneration: {
      state: snapshot.summaryGeneration.state,
      generatedAt: snapshot.summaryGeneration.generatedAt,
      lastAttemptAt: snapshot.summaryGeneration.lastAttemptAt,
      reason: snapshot.summaryGeneration.reason,
    },
  };
}

function countBy<T>(items: readonly T[], key: (item: T) => string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) {
    const value = key(item);
    counts[value] = (counts[value] ?? 0) + 1;
  }
  return counts;
}

async function writeChunk(stream: ReturnType<typeof createWriteStream>, chunk: string): Promise<void> {
  if (!stream.write(chunk)) await once(stream, "drain");
}

async function writeCandidateCrmFile(destination: string, write: (stream: ReturnType<typeof createWriteStream>) => Promise<void>): Promise<void> {
  const temporaryPath = `${destination}.${randomUUID()}.tmp`;
  const handle = await open(temporaryPath, "wx", 0o600);
  const stream = createWriteStream(temporaryPath, { fd: handle.fd, autoClose: false, encoding: "utf8" });
  try {
    try {
      await write(stream);
      stream.end();
      await finished(stream);
      await handle.sync();
    } catch (error) {
      stream.destroy();
      await finished(stream).catch(() => undefined);
      throw error;
    } finally {
      await handle.close().catch((error: unknown) => { if (!isBadFileDescriptor(error)) throw error; });
    }
    await replaceFilePreservingTarget(temporaryPath, destination);
    await syncDirectory(dirname(destination));
  } finally {
    await unlink(temporaryPath).catch(() => undefined);
  }
}

function isBadFileDescriptor(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "EBADF");
}

function redactedErrorCode(value: string | null): string | null {
  if (!value) return null;
  const code = value.split(":", 1)[0] ?? "";
  return /^(?:candidate_crm_|page_agent_|runtime_|browser_|deepseek_|google_form_|hh_|ERR_|invalid_|storage_|source_|prompt_|login_)[a-z0-9_.-]{0,140}$/iu.test(code) ? code : "redacted_error";
}

function redactedSourceErrorCodes(values: readonly string[]): Array<string | null> {
  const accountAliases = new Map<string, string>();
  return values.map((value) => {
    const [spaceId, stage, rawCode, ...rest] = value.split("|");
    if (!spaceId || !stage || !rawCode || rest.length) return redactedErrorCode(value);
    const safeStage = /^(?:profile|resume_history|negotiations|chat_index|chat|employer)$/u.test(stage) ? stage : "unknown_stage";
    const alias = accountAliases.get(spaceId) ?? `hh-account-${accountAliases.size + 1}`;
    accountAliases.set(spaceId, alias);
    return `${alias}|${safeStage}|${redactedErrorCode(rawCode) ?? "redacted_error"}`;
  });
}

function safeCommandId(value: string | null): string | null {
  return value && /^(?:hh|deepseek|google_forms)\.[a-z0-9_.-]{1,120}$/u.test(value) ? value : null;
}

function duration(startedAt: string | null, finishedAt: string | null): number | null {
  if (!startedAt || !finishedAt) return null;
  const value = Date.parse(finishedAt) - Date.parse(startedAt);
  return Number.isFinite(value) && value >= 0 ? value : null;
}
