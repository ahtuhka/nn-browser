import { describe, expect, it } from "vitest";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CandidateCrmBackendSnapshot } from "../src/domain/candidate-crm/CandidateCrmSnapshot";
import { buildCandidateCrmSupportBundle, writeCandidateCrmPersonalArchive } from "./candidateCrmExport";

describe("Candidate CRM support export", () => {
  it("keeps operational evidence while excluding personal text, URLs, identities and stable IDs", () => {
    const bundle = buildCandidateCrmSupportBundle(snapshotWithSecrets(), {
      appVersion: "0.0.0-test",
      electronVersion: "99.0.0",
      chromiumVersion: "199.0.0",
      platform: "win32",
      arch: "x64",
    }, "2026-07-14T12:00:00.000Z");
    const serialized = JSON.stringify(bundle);

    expect(bundle).toMatchObject({ schemaVersion: 1, exportKind: "redacted_support_bundle" });
    expect(bundle.crm.totals).toMatchObject({ opportunities: 1, openActions: 1 });
    expect(bundle.crm.sourceErrorCodes).toEqual(["hh-account-1|chat|candidate_crm_source_failed", "redacted_error"]);
    expect(bundle.autopilot.receipts[0]).toMatchObject({ provider: "hh", status: "confirmed", confirmationKind: "provider_message_id" });
    expect(serialized).not.toContain("candidate@example.com");
    expect(serialized).not.toContain("Секретный текст переписки");
    expect(serialized).not.toContain("https://hh.ru/chat/secret");
    expect(serialized).not.toContain("space-secret");
    expect(serialized).not.toContain("receipt-secret");
  });

  it("writes a personal archive incrementally from bounded entity pages", async () => {
    const directory = await mkdtemp(join(tmpdir(), "nn-crm-export-"));
    const destination = join(directory, "archive.json");
    const visited: number[] = [];
    async function* pages() {
      for (let page = 0; page < 3; page += 1) {
        visited.push(page);
        yield Array.from({ length: 2 }, (_, row) => ({
          entityKey: `message-${page}-${row}`,
          entityType: "message" as const,
          accountSpaceId: "space-secret",
          observedAt: "2026-07-14T11:00:00.000Z",
          payload: { text: `Секрет ${page}-${row}` },
        }));
      }
    }

    try {
      await writeFile(destination, "old-archive\n", "utf8");
      await writeCandidateCrmPersonalArchive(destination, snapshotWithSecrets(), pages(), "2026-07-14T12:00:00.000Z", {
        searchStrategy: "Ищу продуктовую роль",
        marketOffer: "Сильный продуктовый опыт",
        desiredPrice: "300 000 ₽",
        stopFactors: "Серые схемы",
        contacts: "candidate@example.com",
        coverLetterStylePreferences: null,
      });
      const archive = JSON.parse(await readFile(destination, "utf8"));
      expect(visited).toEqual([0, 1, 2]);
      expect(archive).toMatchObject({ schemaVersion: 1, exportKind: "personal_archive", exportedAt: "2026-07-14T12:00:00.000Z" });
      expect(archive.currentEntities).toHaveLength(6);
      expect(archive.currentEntities[5]).toMatchObject({ entityKey: "message-2-1", payload: { text: "Секрет 2-1" } });
      expect(archive.currentProjection.crm.opportunities[0]?.employerName).toBe("Секретная компания");
      expect(archive.candidateSearchProfile).toMatchObject({
        searchStrategy: "Ищу продуктовую роль",
        marketOffer: "Сильный продуктовый опыт",
        desiredPrice: "300 000 ₽",
        stopFactors: "Серые схемы",
      });
      expect((await readdir(directory)).filter((name) => name.endsWith(".tmp") || name.endsWith(".bak"))).toEqual([]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("preserves the previous archive when a later database page fails", async () => {
    const directory = await mkdtemp(join(tmpdir(), "nn-crm-export-failure-"));
    const destination = join(directory, "archive.json");
    async function* pages() {
      yield [{ entityKey: "message-1", entityType: "message" as const, accountSpaceId: "space-secret", observedAt: "2026-07-14T11:00:00.000Z", payload: { text: "partial" } }];
      throw new Error("database-read-failed");
    }

    try {
      await writeFile(destination, "known-good-archive\n", "utf8");
      await expect(writeCandidateCrmPersonalArchive(destination, snapshotWithSecrets(), pages())).rejects.toThrow("database-read-failed");
      expect(await readFile(destination, "utf8")).toBe("known-good-archive\n");
      expect((await readdir(directory)).filter((name) => name.endsWith(".tmp") || name.endsWith(".bak"))).toEqual([]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

function snapshotWithSecrets(): CandidateCrmBackendSnapshot {
  return {
    collection: {
      status: "idle", currentRunKind: null, lastStartedAt: "2026-07-14T11:00:00.000Z", lastFinishedAt: "2026-07-14T11:01:00.000Z",
      nextScheduledAt: "2026-07-14T11:15:00.000Z", activityIntervalMinutes: 15, fullIntervalMinutes: 60, progress: null, blockedReason: null,
    },
    crm: {
      schemaVersion: 1, generatedAt: "2026-07-14T11:01:00.000Z", sourceUpdatedAt: "2026-07-14T11:01:00.000Z", lastCollectionAt: "2026-07-14T11:01:00.000Z",
      sourceCompleteness: "complete", sourceErrors: ["space-secret|chat|candidate_crm_source_failed", "https://hh.ru/chat/secret"], lookbackDays: 14, freshness: "fresh",
      totals: { opportunities: 1, activeOpportunities: 1, companies: 1, conversations: 1, openActions: 1, unreadMessages: 1, evaluatedVacancies: 0 },
      opportunities: [{ opportunityId: "space-secret:opportunity:1", accountSpaceId: "space-secret", vacancyId: "1", vacancyTitle: "Секретная вакансия", employerId: "2", employerName: "Секретная компания", employerUrl: "https://hh.ru/employer/2", vacancyUrl: "https://hh.ru/vacancy/1", stage: "screening", stageConfidence: "explicit", isTerminal: false, lastActivityAt: "2026-07-14T11:00:00.000Z", waitingParty: "candidate", conversationMode: "human_one_way", unreadCount: 1, latestMessageAt: "2026-07-14T11:00:00.000Z", latestMessageActor: "recruiter", latestMessagePreview: "Секретный текст переписки", openActionCount: 1, nextAction: "reply_to_human", nextActionReason: "Секретный текст переписки", resumeViews14d: 0, lastResumeViewAt: null, employerContacts: [{ name: "Рекрутер", email: "candidate@example.com", phones: ["+79990000000"] }], evidenceRefs: ["secret"] }],
      companies: [], conversations: [], actions: [], vacancyEvaluations: [],
    } as unknown as CandidateCrmBackendSnapshot["crm"],
    autopilot: {
      enabled: true, armed: true, running: false, pausedReason: null, controlEpoch: 3, nextWakeAt: null, currentTaskId: null, tasks: [], replyTasks: [],
      agenda: { current: null, next: [], needsHelp: [], completedToday: [], completedTodayTotal: 0, dismissedToday: [], dismissedTodayTotal: 0, paused: false, pausedReason: null, nextWakeAt: null },
      runEvents: [{ eventId: "event-secret", runId: "run-secret", workItemId: "task-secret", occurredAt: "2026-07-14T11:00:00.000Z", event: "operation_finished", phase: "sending", attempt: 0, errorCode: null, nextAttemptAt: null, accountSpaceId: "space-secret", provider: "hh", providerSpaceId: "space-secret", webContentsId: 42, operationId: "operation-secret", commandId: "hh.send_candidate_crm_reply", operationStartedAt: "2026-07-14T11:00:00.000Z", operationFinishedAt: "2026-07-14T11:00:01.000Z", controlEpoch: 3, conversationRevision: 1, opportunityRevision: 1, evidenceRefs: ["https://hh.ru/chat/secret"] }],
      actionReceipts: [{ receiptId: "receipt-secret", workItemId: "task-secret", workKind: "reply", accountSpaceId: "space-secret", provider: "hh", providerSpaceId: "space-secret", targetId: "chat-secret", sourceMessageId: "message-secret", sourceContentHash: "hash-secret", sourceText: "Секретный текст переписки", sourceObservedAt: "2026-07-14T10:59:00.000Z", operationId: "operation-secret", commandId: "hh.send_candidate_crm_reply", aiProvenance: { aiInputHash: "input-secret", promptHash: "prompt-secret", answerHash: "answer-secret", deepSeekSpaceId: "deepseek-secret", candidateContextRevision: "candidate-secret" }, action: { kind: "reply", text: "Секретный текст переписки" }, executionIdentity: { kind: "google_account", signedInEmail: "candidate@example.com", disclosure: "shared" }, controlEpoch: 3, conversationRevision: 1, opportunityRevision: 1, status: "confirmed", scheduledAt: "2026-07-14T11:00:00.000Z", settledAt: "2026-07-14T11:00:01.000Z", confirmationKind: "provider_message_id", providerResultId: "message-secret", evidenceRefs: ["https://hh.ru/chat/secret"] }],
    },
    summary: { schemaVersion: 1, generatedAt: "2026-07-14T11:01:00.000Z", source: "deterministic", headline: "Секретный текст переписки", situation: "Секретный текст переписки", priorities: [], risks: [], wins: [], evidenceRefs: ["secret"] },
    summaryGeneration: { state: "ready", inputHash: "input-secret", generatedAt: "2026-07-14T11:01:00.000Z", lastAttemptAt: "2026-07-14T11:01:00.000Z", reason: null },
  } as unknown as CandidateCrmBackendSnapshot;
}
