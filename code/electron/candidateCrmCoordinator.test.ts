import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import type { HhCandidateCrmObservation, HhResumeSummary } from "../src/adapters/hh/candidate-crm/HhCandidateCrmObservation";
import type { BridgeJobEnvelope } from "../src/runtime/contracts/BridgeJobEnvelope";
import { stableHash } from "../src/prompts/stableHash";
import type { BrowserHost } from "./browserHost";
import { candidateCrmNetworkRetryDelayMs, candidateCrmPartialFullRetryDelayMs, createCandidateCrmCoordinator, scheduleNextAutopilotWake, selectCompanyIntelligenceEnrichmentBatch, selectEmployerEnrichmentBatch, type CandidateCrmRunReason } from "./candidateCrmCoordinator";
import { buildCandidateCrmSituationPacket, candidateCrmDailySummaryCacheEntity, candidateCrmDailySummaryFailureEntity } from "./candidateCrmDailySummary";
import type { CandidateCrmEntityInput, CandidateCrmRunSummary, CandidateCrmStore } from "./candidateCrmStore";
import type { CandidateCrmAutopilotAgenda, CandidateCrmSnapshot } from "../src/domain/candidate-crm/CandidateCrmSnapshot";

const OBSERVED_AT = "2026-07-13T12:00:00.000Z";
const HH_SUBJECT = `hh_subject_v2_${"a".repeat(64)}`;
const ENABLE_AUTOPILOT = {
  action: "set_mode",
  mode: "automatic",
  consent: {
    schemaVersion: 1,
    confirmed: true,
    dataCategories: ["candidate_profile", "vacancy_and_company", "conversation_and_questionnaire"],
  },
} as const;

describe("Candidate CRM coordinator", () => {
  it("skips the full analytics backfill when source revision and HH scope are already projected", async () => {
    const scopeHash = createHash("sha256")
      .update(JSON.stringify([["hh-1", HH_SUBJECT]]))
      .digest("hex");
    const readEntities = vi.fn(async (_entityType?: CandidateCrmEntityInput["entityType"]) => []);
    const store = {
      readEntities,
      readAnalyticsRevision: vi.fn(async () => 12),
      bindHhSubject: vi.fn(async () => "unchanged"),
      readBoundHhSubject: vi.fn(async () => HH_SUBJECT),
      upsertEntities: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const situationStore = {
      readCrmBackfillCheckpoint: vi.fn(() => ({
        sourceRevision: 12,
        scopeHash,
        updatedAt: OBSERVED_AT,
      })),
      writeCrmBackfillCheckpoint: vi.fn(),
      backfillCrmEntities: vi.fn(),
    };
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
      cancelPageAgentJobs: vi.fn(async () => undefined),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store, undefined, undefined, situationStore as never);

    await coordinator.start();

    expect(situationStore.backfillCrmEntities).not.toHaveBeenCalled();
    expect(readEntities.mock.calls.map(([entityType]) => entityType)).not.toEqual(expect.arrayContaining([
      "negotiation",
      "conversation",
      "message",
      "resume_view",
      "opportunity_stage_evidence",
    ]));
    coordinator.dispose();
  });

  it("builds repeated UI snapshots from the stored HH binding without a live HH identity probe", async () => {
    const crm = dailySummarySnapshot();
    const store = {
      readSnapshot: vi.fn(async () => crm),
      readEntities: vi.fn(async () => []),
      readBoundHhSubject: vi.fn(async () => HH_SUBJECT),
      readProgress: vi.fn(async () => null),
      readAutopilotEvents: vi.fn(async () => []),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const hhSubjectKey = vi.fn(async () => HH_SUBJECT);
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      hhSubjectKey,
      cancelPageAgentJobs: vi.fn(async () => undefined),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    const first = await coordinator.snapshot();
    const second = await coordinator.snapshot();

    expect(first.crm.totals).toEqual(second.crm.totals);
    expect(store.readBoundHhSubject).toHaveBeenCalled();
    expect(hhSubjectKey).not.toHaveBeenCalled();
    coordinator.dispose();
  });

  it("resolves company activity from the main-owned snapshot instead of renderer-supplied entity scope", async () => {
    const company = {
      companyId: "hh-1:company:employer-1",
      accountSpaceId: "hh-1",
      employerId: "employer-1",
      employerName: "ACME",
    };
    const opportunity = {
      opportunityId: "hh-1:opportunity:vacancy-1",
      accountSpaceId: "hh-1",
      employerId: "employer-1",
      employerName: "ACME",
    };
    const readCompanyActivityPage = vi.fn(async () => ({ events: [], total: 0, nextCursor: null }));
    const store = {
      readSnapshot: vi.fn(async () => ({
        ...dailySummarySnapshot(),
        companies: [company],
        opportunities: [opportunity],
      })),
      readCompanyActivityPage,
      readBoundHhSubject: vi.fn(async () => HH_SUBJECT),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      cancelPageAgentJobs: vi.fn(async () => undefined),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await expect(coordinator.companyActivity({ companyId: company.companyId, limit: 200 })).resolves.toEqual({
      events: [],
      total: 0,
      nextCursor: null,
    });
    expect(readCompanyActivityPage).toHaveBeenCalledWith(company, [opportunity], undefined, 200);
    await expect(coordinator.companyActivity({ companyId: "hh-1:company:renderer-injected", limit: 200 }))
      .rejects.toThrow("candidate_crm_company_not_found");
    coordinator.dispose();
  });

  it("uses the stored HH binding for company research when the live identity probe is temporarily unavailable", async () => {
    const store = {
      readSnapshot: vi.fn(async () => dailySummarySnapshot()),
      readEntities: vi.fn(async () => []),
      readBoundHhSubject: vi.fn(async () => HH_SUBJECT),
      upsertEntities: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const hhSubjectKey = vi.fn(async () => null);
    const runtimeTrace = vi.fn();
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      hhSubjectKey,
      cancelPageAgentJobs: vi.fn(async () => undefined),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store, undefined, undefined, undefined, runtimeTrace);

    await expect(coordinator.researchCompany("hh-1", "missing-company", {
      schemaVersion: 1,
      dataCategories: ["candidate_profile", "vacancy_and_company", "conversation_and_questionnaire"],
      confirmed: true,
    })).rejects.toThrow("candidate_crm_company_not_found");

    expect(hhSubjectKey).toHaveBeenCalledOnce();
    expect(runtimeTrace.mock.calls.map(([record]) => record.event)).toEqual([
      "candidate_crm_company_research_started",
      "candidate_crm_company_research_failed",
    ]);
    expect(runtimeTrace.mock.calls.at(-1)?.[0]).toMatchObject({ reasonCode: "candidate_crm_company_not_found", outcome: "rejected" });
    coordinator.dispose();
  });

  it("cancels company snapshot refresh on suspend without a late company write", async () => {
    let releaseEmployer!: () => void;
    let markEmployerStarted!: () => void;
    let employerActive = false;
    const employerGate = new Promise<void>((resolve) => { releaseEmployer = resolve; });
    const employerStarted = new Promise<void>((resolve) => { markEmployerStarted = resolve; });
    const upsertEntities = vi.fn(async (_items: CandidateCrmEntityInput[]) => undefined);
    const store = {
      readSnapshot: vi.fn(async () => dailySummarySnapshot()),
      readEntities: vi.fn(async () => []),
      readEntity: vi.fn(async () => undefined),
      readBoundHhSubject: vi.fn(async () => HH_SUBJECT),
      bindHhSubject: vi.fn(async () => "unchanged"),
      upsertEntities,
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const runBridge = vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => {
      const surface = (envelope.payload as { surface: string }).surface;
      if (surface === "employer") {
        employerActive = true;
        markEmployerStarted();
        await employerGate;
        return bridgeResult(observationForEmployer());
      }
      if (surface === "employer_vacancies") return bridgeResult(observationForEmployerVacancies("employer-1"));
      throw new Error(`unexpected surface ${surface}`);
    });
    const cancelPageAgentJobs = vi.fn(async () => { if (employerActive) releaseEmployer(); });
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
      runBridge,
      cancelPageAgentJobs,
      releaseBridgeOwner: vi.fn(),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    const refresh = coordinator.refreshCompany("hh-1", "employer-1").catch((error) => error);
    await employerStarted;
    await coordinator.suspend();
    await refresh;

    const companyWrites = upsertEntities.mock.calls.flatMap(([items]) => items as CandidateCrmEntityInput[])
      .filter((item) => item.entityType === "company_intelligence" || item.entityType === "employer_detail");
    expect(companyWrites).toEqual([]);
    expect(cancelPageAgentJobs).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: "candidate_crm_background",
      reason: "pause_session",
    }));
    coordinator.dispose();
  });

  it("persists the restart fence before the first UI snapshot can expose an armed Autopilot", async () => {
    const entities = new Map<string, CandidateCrmEntityInput>([["global:autopilot_settings:current", entity("global", "autopilot_settings", "global:autopilot_settings:current", {
      mode: "automatic",
      enabled: true,
      armed: true,
      controlEpoch: 7,
      deepSeekConsent: { schemaVersion: 1, dataCategories: ["candidate_profile", "vacancy_and_company", "conversation_and_questionnaire"], confirmedAt: OBSERVED_AT },
    })]]);
    const store = {
      readSnapshot: vi.fn(async () => dailySummarySnapshot()),
      readEntities: vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"]) => [...entities.values()].filter((item) => !entityType || item.entityType === entityType)),
      upsertEntities: vi.fn(async (items: CandidateCrmEntityInput[]) => { for (const item of items) entities.set(item.entityKey, item); }),
      readBoundHhSubject: vi.fn(async () => HH_SUBJECT),
      readProgress: vi.fn(async () => null),
      readAutopilotEvents: vi.fn(async () => []),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const cancelPageAgentJobs = vi.fn(async () => undefined);
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      cancelPageAgentJobs,
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    const snapshot = await coordinator.snapshot();

    expect(snapshot.autopilot).toMatchObject({ mode: "automatic", enabled: true, armed: false, pausedReason: "restart_requires_resume", controlEpoch: 8 });
    expect(entities.get("global:autopilot_settings:current")?.payload).toMatchObject({ armed: false, pauseReason: "restart_requires_resume", controlEpoch: 8 });
    expect(cancelPageAgentJobs).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "candidate_crm_autopilot", controlEpoch: 8, reason: "pause_session" }));
    coordinator.dispose();
  });

  it("finishes the startup fence before an early manual refresh can read HH", async () => {
    let releaseCancellation!: () => void;
    let markCancellationStarted!: () => void;
    const cancellationGate = new Promise<void>((resolve) => { releaseCancellation = resolve; });
    const cancellationStarted = new Promise<void>((resolve) => { markCancellationStarted = resolve; });
    const records: CandidateCrmEntityInput[] = [];
    const progressRecords: Parameters<CandidateCrmStore["writeProgress"]>[0][] = [];
    const runtimeTrace = vi.fn();
    const store = {
      readEntities: vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"]) => records.filter((record) => !entityType || record.entityType === entityType)),
      bindHhSubject: vi.fn(async () => "unchanged"),
      upsertEntities: vi.fn(async (items: CandidateCrmEntityInput[]) => { records.push(...items); }),
      commitRun: vi.fn(async (items: CandidateCrmEntityInput[], summary: CandidateCrmRunSummary) => ({ ...summary, changedEntities: items.length })),
      writeProgress: vi.fn(async (progress) => { progressRecords.push(progress); }),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const hhSubjectKey = vi.fn(async () => HH_SUBJECT);
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      hhSubjectKey,
      runBridge: vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => bridgeResult(observationFor((envelope.payload as { surface: string }).surface))),
      releaseBridgeOwner: vi.fn(),
      cancelPageAgentJobs: vi.fn(async () => {
        markCancellationStarted();
        await cancellationGate;
      }),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store, undefined, undefined, undefined, runtimeTrace);

    const refresh = coordinator.runNow("manual", true);
    await cancellationStarted;
    expect(hhSubjectKey).not.toHaveBeenCalled();
    releaseCancellation();
    await refresh;

    expect(hhSubjectKey).toHaveBeenCalled();
    expect([...progressRecords].reverse().find((progress) => progress.stage === "committing")).toMatchObject({
      detail: "committing",
      currentItem: null,
    });
    expect(runtimeTrace.mock.calls.map(([record]) => record.event)).toEqual(expect.arrayContaining([
      "candidate_crm_collection_started",
      "candidate_crm_collection_progress",
      "candidate_crm_collection_completed",
    ]));
    coordinator.dispose();
  });

  it("does not probe HH when disposed while the startup fence is pending", async () => {
    let releaseCancellation!: () => void;
    let markCancellationStarted!: () => void;
    const cancellationGate = new Promise<void>((resolve) => { releaseCancellation = resolve; });
    const cancellationStarted = new Promise<void>((resolve) => { markCancellationStarted = resolve; });
    const store = {
      readEntities: vi.fn(async () => []),
      upsertEntities: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const hhSubjectKey = vi.fn(async () => HH_SUBJECT);
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      hhSubjectKey,
      cancelPageAgentJobs: vi.fn(async () => {
        markCancellationStarted();
        await cancellationGate;
      }),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    const starting = coordinator.start();
    await cancellationStarted;
    coordinator.dispose();
    releaseCancellation();
    await starting;

    expect(hhSubjectKey).not.toHaveBeenCalled();
  });

  it("projects newly collected reply work before Autopilot is enabled", async () => {
    const records: CandidateCrmEntityInput[] = [];
    const merge = (items: CandidateCrmEntityInput[]) => {
      for (const item of items) {
        const index = records.findIndex((candidate) => candidate.entityKey === item.entityKey);
        if (index >= 0) records[index] = item;
        else records.push(item);
      }
    };
    const store = {
      readSnapshot: vi.fn(async () => dailySummarySnapshot()),
      readEntities: vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"], accountSpaceIds?: ReadonlySet<string>) => records.filter((record) => (!entityType || record.entityType === entityType) && (!accountSpaceIds || accountSpaceIds.has(record.accountSpaceId)))),
      readBoundHhSubject: vi.fn(async () => HH_SUBJECT),
      readProgress: vi.fn(async () => null),
      readAutopilotEvents: vi.fn(async () => []),
      bindHhSubject: vi.fn(async () => "unchanged"),
      upsertEntities: vi.fn(async (items: CandidateCrmEntityInput[]) => merge(items)),
      commitRun: vi.fn(async (items: CandidateCrmEntityInput[], summary: CandidateCrmRunSummary) => {
        merge(items);
        return { ...summary, changedEntities: items.length };
      }),
      writeProgress: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
      runBridge: vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => bridgeResult(observationFor((envelope.payload as { surface: string }).surface))),
      releaseBridgeOwner: vi.fn(),
      cancelPageAgentJobs: vi.fn(async () => undefined),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await coordinator.start();
    expect((await coordinator.snapshot()).autopilot.replyTasks).toHaveLength(0);

    await coordinator.runNow("manual", true);
    const snapshot = await coordinator.snapshot();
    coordinator.dispose();

    expect(snapshot.autopilot.enabled).toBe(false);
    expect(snapshot.autopilot.armed).toBe(false);
    expect(snapshot.autopilot.replyTasks).toEqual(expect.arrayContaining([
      expect.objectContaining({ chatId: "42", sourceMessageId: "3", status: "detected" }),
    ]));
    expect(snapshot.autopilot.agenda.next).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "reply", state: "queued" }),
    ]));
  });

  it("keeps the daily digest deterministic until a DeepSeek consent receipt exists", async () => {
    const crm = dailySummarySnapshot();
    const inspectDeepSeekSpaces = vi.fn(async () => [{ spaceId: "deepseek-1", status: "ready" }]);
    const store = {
      readSnapshot: vi.fn(async () => crm),
      readEntities: vi.fn(async () => []),
      readBoundHhSubject: vi.fn(async () => HH_SUBJECT),
      readProgress: vi.fn(async () => null),
      readAutopilotEvents: vi.fn(async () => []),
      bindHhSubject: vi.fn(async () => "unchanged"),
      upsertEntities: vi.fn(async () => undefined),
      commitRun: vi.fn(async (entities: CandidateCrmEntityInput[], summary: CandidateCrmRunSummary) => ({ ...summary, changedEntities: entities.length })),
      writeProgress: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: ["deepseek-1"] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
      runBridge: vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => bridgeResult(observationFor((envelope.payload as { surface: string }).surface))),
      releaseBridgeOwner: vi.fn(),
      inspectDeepSeekSpaces,
      runVisibleBridge: vi.fn(),
      cancelPageAgentJobs: vi.fn(async () => undefined),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await coordinator.start();
    await expect(coordinator.refreshSummary()).rejects.toThrow("candidate_crm_summary_consent_required");
    await coordinator.runNow("manual", true);
    const snapshot = await coordinator.snapshot();
    await new Promise<void>((resolve) => setImmediate(resolve));
    coordinator.dispose();

    expect(snapshot.summary.source).toBe("deterministic");
    expect(snapshot.summaryGeneration).toMatchObject({ state: "waiting", reason: "consent_required" });
    expect(inspectDeepSeekSpaces).not.toHaveBeenCalled();
    expect(browser.runVisibleBridge).not.toHaveBeenCalled();
  });

  it("runs an explicit paused summary in a passive DeepSeek renderer without arming mutations", async () => {
    const crm = dailySummarySnapshot();
    const pausedAgenda: CandidateCrmAutopilotAgenda = { current: null, next: [], needsHelp: [], completedToday: [], completedTodayTotal: 0, dismissedToday: [], dismissedTodayTotal: 0, paused: true, pausedReason: "user_paused", nextWakeAt: null };
    const packet = buildCandidateCrmSituationPacket(crm, pausedAgenda, [HH_SUBJECT], false);
    const records = [entity("global", "autopilot_settings", "global:autopilot_settings:current", {
      enabled: true,
      armed: false,
      pauseReason: "user_paused",
      controlEpoch: 7,
      deepSeekConsent: {
        schemaVersion: 1,
        dataCategories: ["candidate_profile", "vacancy_and_company", "conversation_and_questionnaire"],
        confirmedAt: OBSERVED_AT,
      },
      updatedAt: OBSERVED_AT,
    }), candidateCrmDailySummaryFailureEntity(packet.inputHash, "invalid_response", OBSERVED_AT), candidateCrmDailySummaryCacheEntity({
      source: "ai",
      inputHash: packet.inputHash,
      generatedAt: OBSERVED_AT,
      headline: "Старая сводка",
      brief: [],
      priorityActionIds: [],
      risks: [],
      evidenceRefs: [],
    }, stableHash("old-prompt"))];
    const store = {
      readSnapshot: vi.fn(async () => crm),
      readEntities: vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"]) => records.filter((record) => !entityType || record.entityType === entityType)),
      upsertEntities: vi.fn(async (items: CandidateCrmEntityInput[]) => {
        for (const item of items) {
          const index = records.findIndex((record) => record.entityKey === item.entityKey);
          if (index >= 0) records[index] = item;
          else records.push(item);
        }
      }),
      readBoundHhSubject: vi.fn(async () => HH_SUBJECT),
      readProgress: vi.fn(async () => null),
      readAutopilotEvents: vi.fn(async () => []),
      bindHhSubject: vi.fn(async () => "unchanged"),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    let releaseSubmit!: () => void;
    let markSubmitStarted!: () => void;
    const submitGate = new Promise<void>((resolve) => { releaseSubmit = resolve; });
    const submitStarted = new Promise<void>((resolve) => { markSubmitStarted = resolve; });
    const runBridge = vi.fn(async (kind: string, _url: string | null, envelope: BridgeJobEnvelope, _owner?: string, _spaceId?: string, _service?: string, _passive?: boolean) => {
      expect(kind).toBe("deepseek");
      expect(envelope.controlEpoch).toBe(7);
      const command = envelope.payload as Record<string, unknown>;
      if (command.commandId === "deepseek.create_fresh_chat") return deepSeekBridgeSuccess({ observationName: "fresh_chat_settings_verified" });
      markSubmitStarted();
      await submitGate;
      const inputHash = String(command.promptText).match(/"inputHash"\s*:\s*"(sha256:[a-f0-9]{64})"/u)?.[1];
      if (!inputHash) throw new Error("missing_input_hash");
      return deepSeekBridgeSuccess(boundAiAnswer(command, JSON.stringify({ schemaVersion: 1, analysisKind: "crm_daily_digest", inputHash, headline: "Сводка готова", brief: [], priorityActionIds: [], risks: [], evidenceRefs: [] })));
    });
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: ["deepseek-1"] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
      inspectDeepSeekSpaces: vi.fn(async () => [{ spaceId: "deepseek-1", label: "DeepSeek", status: "ready" }]),
      runBridge,
      runVisibleBridge: vi.fn(),
      releaseBridgeOwner: vi.fn(),
      cancelPageAgentJobs: vi.fn(async () => undefined),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await coordinator.start();
    await coordinator.refreshSummary();
    await submitStarted;
    expect((await coordinator.snapshot()).summaryGeneration.state).toBe("generating");
    releaseSubmit();
    let snapshot = await coordinator.snapshot();
    for (let attempt = 0; attempt < 10 && snapshot.summary.source !== "ai"; attempt += 1) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      snapshot = await coordinator.snapshot();
    }
    coordinator.dispose();

    expect(snapshot.summary.source).toBe("ai");
    expect(snapshot.autopilot).toMatchObject({ enabled: true, armed: false, running: false, controlEpoch: 7 });
    expect(browser.runVisibleBridge).not.toHaveBeenCalled();
    expect(runBridge).toHaveBeenCalledTimes(2);
    expect(runBridge.mock.calls.every((call) => call[6] === true)).toBe(true);
    expect(records.find((record) => record.entityType === "autopilot_settings")?.payload).toMatchObject({ enabled: true, armed: false, controlEpoch: 7, pauseReason: "user_paused" });
  });

  it("keeps a failed refresh visible instead of relabeling an older cached digest as ready", async () => {
    const crm = dailySummarySnapshot();
    const pausedAgenda: CandidateCrmAutopilotAgenda = { current: null, next: [], needsHelp: [], completedToday: [], completedTodayTotal: 0, dismissedToday: [], dismissedTodayTotal: 0, paused: true, pausedReason: "user_paused", nextWakeAt: null };
    const packet = buildCandidateCrmSituationPacket(crm, pausedAgenda, [HH_SUBJECT], false);
    const records = [entity("global", "autopilot_settings", "global:autopilot_settings:current", {
      enabled: true,
      armed: false,
      pauseReason: "user_paused",
      controlEpoch: 7,
      deepSeekConsent: {
        schemaVersion: 1,
        dataCategories: ["candidate_profile", "vacancy_and_company", "conversation_and_questionnaire"],
        confirmedAt: OBSERVED_AT,
      },
      updatedAt: OBSERVED_AT,
    }), candidateCrmDailySummaryCacheEntity({
      source: "ai",
      inputHash: packet.inputHash,
      generatedAt: OBSERVED_AT,
      headline: "Последняя подтверждённая сводка",
      brief: [],
      priorityActionIds: [],
      risks: [],
      evidenceRefs: [],
    }, stableHash("old-prompt"))];
    const store = {
      readSnapshot: vi.fn(async () => crm),
      readEntities: vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"]) => records.filter((record) => !entityType || record.entityType === entityType)),
      upsertEntities: vi.fn(async (items: CandidateCrmEntityInput[]) => { records.push(...items); }),
      readBoundHhSubject: vi.fn(async () => HH_SUBJECT),
      readProgress: vi.fn(async () => null),
      readAutopilotEvents: vi.fn(async () => []),
      bindHhSubject: vi.fn(async () => "unchanged"),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const runBridge = vi.fn(async (_kind: string, _url: string | null, envelope: BridgeJobEnvelope) => {
      if ((envelope.payload as Record<string, unknown>).commandId === "deepseek.create_fresh_chat") return deepSeekBridgeSuccess({ observationName: "fresh_chat_settings_verified" });
      throw new Error("page_agent_timeout");
    });
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: ["deepseek-1"] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
      inspectDeepSeekSpaces: vi.fn(async () => [{ spaceId: "deepseek-1", label: "DeepSeek", status: "ready" }]),
      runBridge,
      runVisibleBridge: vi.fn(),
      releaseBridgeOwner: vi.fn(),
      cancelPageAgentJobs: vi.fn(async () => undefined),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await coordinator.start();
    await coordinator.refreshSummary();
    let snapshot = await coordinator.snapshot();
    for (let attempt = 0; attempt < 20 && (snapshot.summaryGeneration.state === "queued" || snapshot.summaryGeneration.state === "generating"); attempt += 1) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      snapshot = await coordinator.snapshot();
    }
    coordinator.dispose();

    expect(snapshot.summary).toMatchObject({ source: "ai", generatedAt: OBSERVED_AT, headline: "Последняя подтверждённая сводка" });
    expect(snapshot.summaryGeneration).toMatchObject({ state: "waiting", generatedAt: null, reason: "deepseek_unavailable" });
    expect(snapshot.summaryGeneration.lastAttemptAt).not.toBeNull();
  });

  it("does not send a daily digest to DeepSeek while the user has paused Autopilot", async () => {
    const crm = dailySummarySnapshot();
    const records = [entity("global", "autopilot_settings", "global:autopilot_settings:current", {
      enabled: true,
      armed: false,
      pauseReason: "user_paused",
      controlEpoch: 3,
      deepSeekConsent: {
        schemaVersion: 1,
        dataCategories: ["candidate_profile", "vacancy_and_company", "conversation_and_questionnaire"],
        confirmedAt: OBSERVED_AT,
      },
      updatedAt: OBSERVED_AT,
    })];
    const inspectDeepSeekSpaces = vi.fn(async () => [{ spaceId: "deepseek-1", status: "ready" }]);
    const store = {
      readSnapshot: vi.fn(async () => crm),
      readEntities: vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"]) => records.filter((record) => !entityType || record.entityType === entityType)),
      readBoundHhSubject: vi.fn(async () => HH_SUBJECT),
      readProgress: vi.fn(async () => null),
      readAutopilotEvents: vi.fn(async () => []),
      bindHhSubject: vi.fn(async () => "unchanged"),
      upsertEntities: vi.fn(async () => undefined),
      commitRun: vi.fn(async (entities: CandidateCrmEntityInput[], summary: CandidateCrmRunSummary) => ({ ...summary, changedEntities: entities.length })),
      writeProgress: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: ["deepseek-1"] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
      runBridge: vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => bridgeResult(observationFor((envelope.payload as { surface: string }).surface))),
      releaseBridgeOwner: vi.fn(),
      inspectDeepSeekSpaces,
      cancelPageAgentJobs: vi.fn(async () => undefined),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await coordinator.start();
    await coordinator.runNow("manual", true);
    const snapshot = await coordinator.snapshot();
    await new Promise<void>((resolve) => setImmediate(resolve));
    coordinator.dispose();

    expect(snapshot.summaryGeneration).toMatchObject({ state: "waiting", reason: "autopilot_paused" });
    expect(inspectDeepSeekSpaces).not.toHaveBeenCalled();
  });

  it("waits for the first collection instead of starting a digest from startup snapshots", async () => {
    const crm = dailySummarySnapshot();
    const inspectDeepSeekSpaces = vi.fn(async () => [{ spaceId: "deepseek-1", status: "ready" }]);
    const store = {
      readSnapshot: vi.fn(async () => crm),
      readEntities: vi.fn(async () => []),
      readBoundHhSubject: vi.fn(async () => HH_SUBJECT),
      readProgress: vi.fn(async () => null),
      readAutopilotEvents: vi.fn(async () => []),
      bindHhSubject: vi.fn(async () => "unchanged"),
      upsertEntities: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: ["deepseek-1"] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
      inspectDeepSeekSpaces,
      runVisibleBridge: vi.fn(),
      cancelPageAgentJobs: vi.fn(async () => undefined),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    const beforeStart = await coordinator.snapshot();
    await coordinator.start();
    const afterStart = await coordinator.snapshot();
    await new Promise<void>((resolve) => setImmediate(resolve));
    coordinator.dispose();

    expect(beforeStart.summaryGeneration).toMatchObject({ state: "waiting", reason: "collection_active" });
    expect(afterStart.summaryGeneration).toMatchObject({ state: "waiting", reason: "collection_active" });
    expect(inspectDeepSeekSpaces).not.toHaveBeenCalled();
  });

  it("does not retry a persisted invalid digest for the same situation after restart", async () => {
    const crm = dailySummarySnapshot();
    const emptyAgenda: CandidateCrmAutopilotAgenda = { current: null, next: [], needsHelp: [], completedToday: [], completedTodayTotal: 0, dismissedToday: [], dismissedTodayTotal: 0, paused: true, pausedReason: "disabled", nextWakeAt: null };
    const packet = buildCandidateCrmSituationPacket(crm, emptyAgenda, [HH_SUBJECT], false);
    const records = [candidateCrmDailySummaryFailureEntity(packet.inputHash, "invalid_response", OBSERVED_AT)];
    const inspectDeepSeekSpaces = vi.fn(async () => [{ spaceId: "deepseek-1", status: "ready" }]);
    const store = {
      readSnapshot: vi.fn(async () => crm),
      readEntities: vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"]) => records.filter((record) => !entityType || record.entityType === entityType)),
      readBoundHhSubject: vi.fn(async () => HH_SUBJECT),
      readProgress: vi.fn(async () => null),
      readAutopilotEvents: vi.fn(async () => []),
      bindHhSubject: vi.fn(async () => "unchanged"),
    } as unknown as CandidateCrmStore;
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: ["deepseek-1"] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
      inspectDeepSeekSpaces,
      runVisibleBridge: vi.fn(),
      cancelPageAgentJobs: vi.fn(async () => undefined),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    const snapshot = await coordinator.snapshot();
    await new Promise<void>((resolve) => setImmediate(resolve));
    coordinator.dispose();

    expect(snapshot.summaryGeneration).toMatchObject({ state: "failed", inputHash: packet.inputHash, reason: "invalid_response" });
    expect(inspectDeepSeekSpaces).not.toHaveBeenCalled();
  });

  it("does not regenerate a ready digest when a concurrent snapshot read stale cache", async () => {
    const crm = dailySummarySnapshot();
    const agenda: CandidateCrmAutopilotAgenda = { current: null, next: [], needsHelp: [], completedToday: [], completedTodayTotal: 0, dismissedToday: [], dismissedTodayTotal: 0, paused: false, pausedReason: null, nextWakeAt: null };
    const packet = buildCandidateCrmSituationPacket(crm, agenda, [HH_SUBJECT], true);
    const records: CandidateCrmEntityInput[] = [{
      entityKey: "global:autopilot_settings:current",
      entityType: "autopilot_settings",
      accountSpaceId: "global",
      observedAt: OBSERVED_AT,
      payload: {
        enabled: true,
        armed: true,
        controlEpoch: 1,
        deepSeekConsent: {
          schemaVersion: 1,
          dataCategories: ["candidate_profile", "vacancy_and_company", "conversation_and_questionnaire"],
          confirmedAt: OBSERVED_AT,
        },
      },
    }];
    let releaseStaleRead!: () => void;
    let releaseCacheWrite!: () => void;
    const staleReadSeen = new Promise<void>((resolve) => { releaseStaleRead = resolve; });
    const cacheWritten = new Promise<void>((resolve) => { releaseCacheWrite = resolve; });
    let snapshotReadCount = 0;
    let summaryReadCount = 0;
    let submitCount = 0;
    const store = {
      readSnapshot: vi.fn(async () => {
        snapshotReadCount += 1;
        if (snapshotReadCount === 2) await cacheWritten;
        return crm;
      }),
      readEntities: vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"]) => {
        if (entityType === "crm_summary") {
          summaryReadCount += 1;
          const result = records.filter((record) => record.entityType === entityType);
          if (summaryReadCount === 2) releaseStaleRead();
          return result;
        }
        return records.filter((record) => !entityType || record.entityType === entityType);
      }),
      upsertEntities: vi.fn(async (items: CandidateCrmEntityInput[]) => {
        const cache = items.filter((item) => item.entityKey === "global:crm_summary:daily");
        records.push(...cache);
        if (cache.length) releaseCacheWrite();
      }),
      readBoundHhSubject: vi.fn(async () => HH_SUBJECT),
      readProgress: vi.fn(async () => null),
      readAutopilotEvents: vi.fn(async () => []),
      bindHhSubject: vi.fn(async () => "unchanged"),
      commitRun: vi.fn(async (entities, summary) => ({ ...summary, changedEntities: entities.length })),
      writeProgress: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const runDeepSeekBridge = vi.fn(async (_kind: string, _url: string | null, envelope: BridgeJobEnvelope) => {
      const command = envelope.payload as Record<string, unknown>;
      if (command.commandId === "deepseek.create_fresh_chat") return deepSeekBridgeSuccess({ observationName: "fresh_chat_settings_verified" });
      submitCount += 1;
      await staleReadSeen;
      return deepSeekBridgeSuccess(boundAiAnswer(command, JSON.stringify({ schemaVersion: 1, analysisKind: "crm_daily_digest", inputHash: packet.inputHash, headline: "Сводка готова", brief: [], priorityActionIds: [], risks: [], evidenceRefs: [] })));
    });
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: ["deepseek-1"] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
      inspectDeepSeekSpaces: vi.fn(async () => [{ spaceId: "deepseek-1", label: "DeepSeek", status: "ready" }]),
      runBridge: vi.fn(async (kind, url, envelope: BridgeJobEnvelope) => kind === "deepseek"
        ? runDeepSeekBridge(kind, url, envelope)
        : bridgeResult(observationFor((envelope.payload as { surface: string }).surface))),
      runVisibleBridge: vi.fn(),
      releaseBridgeOwner: vi.fn(),
      cancelPageAgentJobs: vi.fn(async () => undefined),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);
    await coordinator.start();
    await coordinator.runNow("manual");

    await coordinator.snapshot();
    const staleSnapshot = await coordinator.snapshot();
    await new Promise<void>((resolve) => setImmediate(resolve));
    const cachedSnapshot = await coordinator.snapshot();
    coordinator.dispose();

    expect(staleSnapshot.summaryGeneration.state).toBe("ready");
    expect(cachedSnapshot.summary.source).toBe("ai");
    expect(submitCount).toBe(1);
    expect(browser.releaseBridgeOwner).toHaveBeenCalledWith("hh", "candidate-crm-v1", "hh-1");
  });

  it("does not spin a wake timer for a reply awaiting uncertain-send reconciliation", async () => {
    const records = [
      entity("global", "autopilot_settings", "global:autopilot_settings:current", { enabled: true, armed: true, controlEpoch: 1, updatedAt: OBSERVED_AT }),
      entity("hh-1", "chat_reply", "hh-1:chat_reply:chat_reply_aaaaaaaaaaaaaaaaaaaaaaaa", {
        schemaVersion: 1,
        taskId: "chat_reply_aaaaaaaaaaaaaaaaaaaaaaaa",
        accountSpaceId: "hh-1",
        chatId: "42",
        opportunityId: "hh-1:opportunity:88",
        applicantId: "7",
        sourceMessageId: "8",
        sourceCreatedAt: OBSERVED_AT,
        sourceActor: "recruiter",
        status: "reconciling",
        detectedAt: OBSERVED_AT,
        updatedAt: OBSERVED_AT,
        phaseStartedAt: null,
        lastProgressAt: OBSERVED_AT,
        answerText: "Возможно, уже отправлено",
        sentMessageId: null,
        lastErrorCode: "candidate_crm_reply_unconfirmed",
        idempotencyKey: "stable-idempotency-key",
        attemptCount: 0,
        nextAttemptAt: null,
        controlEpoch: 1,
        conversationRevision: 0,
        opportunityRevision: 0,
        aiProvenance: null,
        evidenceRefs: [],
      }),
    ];
    const store = {
      readEntities: vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"]) => records.filter((record) => !entityType || record.entityType === entityType)),
    } as unknown as CandidateCrmStore;
    const schedule = vi.fn();

    await scheduleNextAutopilotWake(store, schedule);

    expect(schedule).not.toHaveBeenCalled();
  });

  it("does not spin a wake timer for a questionnaire parked for manual reconciliation", async () => {
    const records = [
      entity("global", "autopilot_settings", "global:autopilot_settings:current", { enabled: true, armed: true, controlEpoch: 1, updatedAt: OBSERVED_AT }),
      entity("hh-1", "questionnaire", "hh-1:questionnaire:questionnaire_cccccccccccccccccccccccc", {
        schemaVersion: 1, taskId: "questionnaire_cccccccccccccccccccccccc", accountSpaceId: "hh-1", chatId: "42", opportunityId: "hh-1:opportunity:88", sourceMessageId: "8", formId: "form", formUrl: "https://forms.gle/form", sourceFormUrl: "https://forms.gle/form", formTitle: "Анкета", status: "submission_uncertain", detectedAt: OBSERVED_AT, updatedAt: OBSERVED_AT, phaseStartedAt: null, lastProgressAt: OBSERVED_AT, questionCount: 1, answeredCount: 1, clarifications: [], lastErrorCode: "candidate_crm_questionnaire_reconciliation_disabled_manual_review", submittedAt: null, answers: [], userClarifications: {}, attemptCount: 0, nextAttemptAt: null, controlEpoch: 1, conversationRevision: 1, opportunityRevision: 0, aiProvenance: null, evidenceRefs: [],
      }),
    ];
    const store = { readEntities: vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"]) => records.filter((record) => !entityType || record.entityType === entityType)) } as unknown as CandidateCrmStore;
    const schedule = vi.fn();

    await scheduleNextAutopilotWake(store, schedule, new Set(["hh-1"]));

    expect(schedule).not.toHaveBeenCalled();
  });

  it("ignores due tasks outside the currently verified HH roster scope", async () => {
    const records = [
      entity("global", "autopilot_settings", "global:autopilot_settings:current", { enabled: true, armed: true, controlEpoch: 1, updatedAt: OBSERVED_AT }),
      entity("hh-removed", "chat_reply", "hh-removed:chat_reply:chat_reply_bbbbbbbbbbbbbbbbbbbbbbbb", {
        schemaVersion: 1, taskId: "chat_reply_bbbbbbbbbbbbbbbbbbbbbbbb", accountSpaceId: "hh-removed", chatId: "42", opportunityId: "hh-removed:opportunity:88", applicantId: "7", sourceMessageId: "8", sourceCreatedAt: OBSERVED_AT, sourceActor: "recruiter", status: "detected", detectedAt: OBSERVED_AT, updatedAt: OBSERVED_AT, phaseStartedAt: null, lastProgressAt: OBSERVED_AT, answerText: null, sentMessageId: null, lastErrorCode: null, idempotencyKey: "stable-idempotency-key", attemptCount: 0, nextAttemptAt: null, controlEpoch: 1, conversationRevision: 0, opportunityRevision: 0, aiProvenance: null, evidenceRefs: [],
      }),
    ];
    const store = {
      readEntities: vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"], accountSpaceIds?: ReadonlySet<string>) => records.filter((record) => (!entityType || record.entityType === entityType) && (!accountSpaceIds || accountSpaceIds.has(record.accountSpaceId)))),
    } as unknown as CandidateCrmStore;
    const schedule = vi.fn();

    await scheduleNextAutopilotWake(store, schedule, new Set(["hh-live"]));

    expect(schedule).not.toHaveBeenCalled();
  });

  it("rotates capped employer enrichment so repeated failures cannot starve the tail", () => {
    const employerIds = Array.from({ length: 100 }, (_, index) => String(index + 1));
    const first = selectEmployerEnrichmentBatch(employerIds, new Set(), "2026-07-13T12:00:00.000Z", 20);
    const second = selectEmployerEnrichmentBatch(employerIds, new Set(), "2026-07-13T13:00:00.000Z", 20);

    expect(first).toHaveLength(20);
    expect(second).toHaveLength(20);
    expect(second.filter((employerId) => first.includes(employerId))).toEqual([]);
    expect(new Set([...first, ...second])).toHaveLength(40);
  });

  it("enriches only signalled, manually requested, or due watched companies", () => {
    expect(selectCompanyIntelligenceEnrichmentBatch([
      { employerId: "quiet", level2Eligible: false, hasSnapshot: false, autoWatch: false, nextAutoRefreshAt: null, retryAt: null, manualRefreshRequested: false },
      { employerId: "signal", level2Eligible: true, hasSnapshot: false, autoWatch: false, nextAutoRefreshAt: null, retryAt: null, manualRefreshRequested: false },
      { employerId: "cooldown-signal", level2Eligible: true, hasSnapshot: false, autoWatch: false, nextAutoRefreshAt: null, retryAt: "2026-07-16T00:00:00.000Z", manualRefreshRequested: false },
      { employerId: "due-retry", level2Eligible: true, hasSnapshot: false, autoWatch: false, nextAutoRefreshAt: null, retryAt: "2026-07-14T00:00:00.000Z", manualRefreshRequested: false },
      { employerId: "fresh-watch", level2Eligible: true, hasSnapshot: true, autoWatch: true, nextAutoRefreshAt: "2026-07-16T00:00:00.000Z", retryAt: null, manualRefreshRequested: false },
      { employerId: "due-watch", level2Eligible: true, hasSnapshot: true, autoWatch: true, nextAutoRefreshAt: "2026-07-14T00:00:00.000Z", retryAt: null, manualRefreshRequested: false },
      { employerId: "manual", level2Eligible: false, hasSnapshot: true, autoWatch: false, nextAutoRefreshAt: null, retryAt: "2026-07-16T00:00:00.000Z", manualRefreshRequested: true },
    ], "2026-07-15T00:00:00.000Z", 20)).toEqual(["manual", "due-retry", "signal", "due-watch"]);
  });

  it("keeps successful surfaces when another surface fails and continues through chat history", async () => {
    let committedEntities: CandidateCrmEntityInput[] = [];
    let committedSummary: Omit<CandidateCrmRunSummary, "changedEntities"> | null = null;
    const store = {
      readEntities: vi.fn(async () => []),
      upsertEntities: vi.fn(async () => undefined),
      commitRun: vi.fn(async (entities, summary) => {
        committedEntities = entities;
        committedSummary = summary;
        return { ...summary, changedEntities: entities.length };
      }),
      writeProgress: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
      bindHhSubject: vi.fn(async () => "unchanged"),
    } as unknown as CandidateCrmStore;
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      runBridge: vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => bridgeResult(observationFor((envelope.payload as { surface: string }).surface))),
      cancelPageAgentJobs: vi.fn(async () => undefined),
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await coordinator.runNow();
    coordinator.dispose();

    expect(committedEntities.map((entity) => entity.entityType)).toEqual(["negotiation", "chat_summary", "conversation", "message", "sync_checkpoint", "company_intelligence"]);
    expect(committedEntities.find((item) => item.entityType === "message")?.entityKey).toBe("hh-1:message:42:3");
    expect(committedEntities.at(-1)?.payload).toMatchObject({ employerId: "9", manualRefreshRequestedAt: null, lastSnapshotError: expect.any(String) });
    expect(committedSummary).toMatchObject({ status: "partial", accountCount: 1, observedEntities: 6 });
    expect((committedSummary as Omit<CandidateCrmRunSummary, "changedEntities"> | null)?.errors).toContain("hh-1|profile|candidate_crm_hh_login_required");
    expect((committedSummary as Omit<CandidateCrmRunSummary, "changedEntities"> | null)?.sourceOutcomes).toEqual(expect.arrayContaining([
      expect.objectContaining({ accountSpaceId: "hh-1", surface: "profile", status: "failed", attempts: 1, observedRows: 0, durableEntities: 0 }),
      expect.objectContaining({ accountSpaceId: "hh-1", surface: "chat", status: "complete", durableEntities: 3 }),
    ]));
  });

  it("collects my-resumes, exact view times, lifetime negotiations routes, and commits one deduplicated batch", async () => {
    let committedEntities: CandidateCrmEntityInput[] = [];
    let committedSummary: Omit<CandidateCrmRunSummary, "changedEntities"> | null = null;
    const store = {
      readEntities: vi.fn(async () => []),
      upsertEntities: vi.fn(async () => undefined),
      commitRun: vi.fn(async (entities, summary) => {
        committedEntities = entities;
        committedSummary = summary;
        return { ...summary, changedEntities: entities.length };
      }),
      writeProgress: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
      bindHhSubject: vi.fn(async () => "unchanged"),
    } as unknown as CandidateCrmStore;
    const richResume = candidateResume({
      historyUrl: "https://hh.ru/applicant/resumeview/history?resumeHash=resume_hash",
      fieldPresence: { metrics: true },
      metrics: [{
        fieldPresence: { impressions: true, views: true, invitationsPrimary: true, invitationsSecondary: true, suitableVacancies: true, rawDisplay: true },
        metricWindow: "week", impressions: 100, views: 20, invitationsPrimary: 3, invitationsSecondary: 1, suitableVacancies: 40, rawDisplay: "За неделю",
      }],
    });
    const resume = candidateResume({
      historyUrl: richResume.historyUrl,
      fieldPresence: { metrics: true },
      metrics: [{
        fieldPresence: { impressions: false, views: true, invitationsPrimary: false, invitationsSecondary: false, suitableVacancies: false, rawDisplay: true },
        metricWindow: "week", impressions: null, views: 0, invitationsPrimary: null, invitationsSecondary: null, suitableVacancies: null, rawDisplay: "0 просмотров",
      }],
    });
    const profileOnlyResume = candidateResume({
      resumeHash: "profile_only_hash",
      numericId: "6",
      title: "Уже удалённое резюме",
      url: "https://hh.ru/resume/profile_only_hash",
      historyUrl: "https://hh.ru/applicant/resumeview/history?resumeHash=profile_only_hash",
    });
    const runBridge = vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => {
      const surface = (envelope.payload as { surface: string }).surface;
      const base = { schemaVersion: 2 as const, observationName: "candidate_crm_observed" as const, status: "ready" as const, completeness: "complete" as const, observedAt: OBSERVED_AT, url: String(_url), diagnostics: [] };
      if (surface === "profile") return bridgeResult({ ...base, surface: "profile", profile: { name: "Кандидат", avatarUrl: null, canChangeAvatar: false, jobSearchStatus: "Ищу", responseActivityText: null, responseStreakCount: null, residenceText: null, searchAreaText: null, contacts: [], experience: [], education: [], languages: [], vehicle: [], skillsMethods: [], artifacts: [] }, resumes: [richResume, profileOnlyResume] });
      if (surface === "resumes") return bridgeResult({ ...base, surface: "resumes", resumes: [resume] });
      if (surface === "resume_history") return bridgeResult({ ...base, surface: "resume_history", resumeHash: resume.resumeHash, resumeTitle: resume.title, newViews: 3, totalViews: 3, page: 0, pageCount: 1, nextPageUrl: null, days: [{ date: "2026-06-01T00:00:00.000Z", dateLabel: "1 июня", views: [{ employerId: "9", employerName: "Компания", employerUrl: "https://hh.ru/employer/9", count: 3, time: "09:00", times: ["09:00", "10:00"], timeRaw: "09:00, 10:00" }] }] });
      if (surface === "negotiations") return bridgeResult({ ...base, completeness: "empty_confirmed", surface: "negotiations", filter: new URL(String(_url)).searchParams.get("filter"), providerStateFilter: new URL(String(_url)).searchParams.get("state") || null, listRootFound: true, emptyStateText: "Пусто", tabs: [], page: 0, pageCount: 1, nextPageUrl: null, items: [] });
      if (surface === "chat_index") return bridgeResult({ ...base, completeness: "empty_confirmed", surface: "chat_index", page: 0, pageCount: 1, total: 0, hasNextPage: false, chats: [] });
      if (surface === "employer") return bridgeResult({ ...base, surface: "employer", employerId: "9", name: "Компания", descriptionText: "Описание", detailsText: "Реквизиты", siteUrl: null, logoUrl: null, address: null, industries: null, category: null, rating: null, reviewCount: null, recommendation: null, vacancyCount: 0, badges: [] });
      if (surface === "employer_vacancies") return bridgeResult({ ...base, surface: "employer_vacancies", employerId: "9", availabilityState: "empty", page: 0, pageCount: 1, hasNextPage: false, vacancies: [] });
      throw new Error(`unexpected surface ${surface}`);
    });
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      runBridge,
      cancelPageAgentJobs: vi.fn(async () => undefined),
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await coordinator.runNow("manual");
    coordinator.dispose();

    expect(committedSummary).toMatchObject({ status: "completed", errors: [] });
    expect((committedSummary as Omit<CandidateCrmRunSummary, "changedEntities"> | null)?.sourceOutcomes).toEqual(expect.arrayContaining([
      expect.objectContaining({ surface: "profile", status: "complete", observedRows: 3, durableEntities: 4 }),
      expect.objectContaining({ surface: "resumes", status: "complete", observedRows: 1, durableEntities: 3 }),
      expect.objectContaining({ surface: "resume_history", status: "complete", durableEntities: 6, providerPageCount: 1 }),
      expect.objectContaining({ surface: "negotiations", status: "empty_confirmed", attempts: expect.any(Number), observedRows: 0 }),
      expect.objectContaining({ surface: "chat_index", status: "empty_confirmed", providerTotal: 0, providerPageCount: 1 }),
    ]));
    expect(runBridge.mock.calls.map((call) => String(call[1]))).toEqual(expect.arrayContaining([
      "https://hh.ru/applicant/my_resumes",
      "https://hh.ru/applicant/negotiations?filter=archived&state=",
      "https://hh.ru/applicant/negotiations?filter=deleted&state=",
    ]));
    expect(runBridge.mock.calls.filter((call) => (call[2].payload as { surface: string }).surface === "chat_index")
      .every((call) => call[1] === "https://hh.ru/chat")).toBe(true);
    expect(committedEntities.filter((entity) => entity.entityType === "resume_metric_snapshot")).toHaveLength(4);
    expect(committedEntities).toEqual(expect.arrayContaining([
      expect.objectContaining({
        entityKey: "hh-1:resume_metric_snapshot:resume_hash:resume_history_snapshot",
        payload: expect.objectContaining({ historySnapshotComplete: true, historyTotalViews: 3, historyObservedViews: 3 }),
      }),
    ]));
    expect(committedEntities.find((entity) => entity.entityKey === "hh-1:resume:resume_hash")?.payload.metrics).toEqual(expect.arrayContaining([
      expect.objectContaining({ metricWindow: "week", impressions: 100, views: 0, invitationsPrimary: 3, invitationsSecondary: 1, suitableVacancies: 40 }),
    ]));
    expect(committedEntities.filter((entity) => entity.entityType === "resume_view").map((entity) => entity.payload.precision)).toEqual(["exact", "exact", "grouped"]);
    expect(committedEntities.filter((entity) => entity.entityType === "resume_view").every((entity) => entity.payload.date === "2026-06-01T00:00:00.000Z")).toBe(true);
    expect(committedEntities.find((entity) => entity.entityKey === "hh-1:resume:resume_hash")?.payload).toMatchObject({ providerPresence: "listed", activeOnProvider: true });
    expect(committedEntities.find((entity) => entity.entityKey === "hh-1:resume:profile_only_hash")?.payload).toMatchObject({ providerPresence: "absent", activeOnProvider: false });
    expect(runBridge.mock.calls.some((call) => String(call[1]).includes("resumeHash=profile_only_hash"))).toBe(false);
    expect(new Set(committedEntities.map((entity) => entity.entityKey)).size).toBe(committedEntities.length);
  });

  it("persists a lifetime negotiation even when its last activity predates the rolling message window", async () => {
    let committedEntities: CandidateCrmEntityInput[] = [];
    const store = {
      readEntities: vi.fn(async () => []),
      upsertEntities: vi.fn(async () => undefined),
      commitRun: vi.fn(async (entities, summary) => {
        committedEntities = entities;
        return { ...summary, changedEntities: entities.length };
      }),
      writeProgress: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
      bindHhSubject: vi.fn(async () => "unchanged"),
    } as unknown as CandidateCrmStore;
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      runBridge: vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => {
        const observation = observationFor((envelope.payload as { surface: string }).surface);
        if (observation.surface !== "negotiations") return bridgeResult(observation);
        return bridgeResult({
          ...observation,
          items: observation.items.map((item) => ({ ...item, activityAt: "2024-01-01T00:00:00.000Z" })),
        });
      }),
      cancelPageAgentJobs: vi.fn(async () => undefined),
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await coordinator.runNow("manual");
    coordinator.dispose();

    expect(committedEntities.filter((entity) => entity.entityType === "negotiation")).toHaveLength(1);
    expect(committedEntities.find((entity) => entity.entityType === "negotiation")?.payload.activityAt).toBe("2024-01-01T00:00:00.000Z");
  });

  it("stops HH surface fan-out on an explicit global network failure", async () => {
    let committedSummary: Omit<CandidateCrmRunSummary, "changedEntities"> | null = null;
    const store = {
      readEntities: vi.fn(async () => []),
      upsertEntities: vi.fn(async () => undefined),
      commitRun: vi.fn(async (entities, summary) => {
        committedSummary = summary;
        return { ...summary, changedEntities: entities.length };
      }),
      writeProgress: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
      bindHhSubject: vi.fn(async () => "unchanged"),
    } as unknown as CandidateCrmStore;
    const runBridge = vi.fn(async () => {
      throw new Error("Request failed: net::ERR_NAME_NOT_RESOLVED (-105)");
    });
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      runBridge,
      cancelPageAgentJobs: vi.fn(async () => undefined),
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await coordinator.runNow("manual");
    coordinator.dispose();

    expect(runBridge).toHaveBeenCalledOnce();
    expect(committedSummary).toMatchObject({ status: "failed", observedEntities: 0 });
    expect((committedSummary as Omit<CandidateCrmRunSummary, "changedEntities"> | null)?.errors).toEqual(["hh-1|network|err_name_not_resolved"]);
  });

  it("backs repeated background network failures off from one to five to fifteen minutes", () => {
    expect([1, 2, 3, 4, 99].map(candidateCrmNetworkRetryDelayMs)).toEqual([60_000, 300_000, 900_000, 900_000, 900_000]);
  });

  it("backs a persistent partial full crawl off without advancing its full watermark", () => {
    expect([1, 2, 3, 4, 5, 99].map(candidateCrmPartialFullRetryDelayMs)).toEqual([300_000, 600_000, 1_200_000, 2_400_000, 3_600_000, 3_600_000]);
  });

  it("restores the last full-crawl watermark after an app restart", async () => {
    const attemptedAt = new Date().toISOString();
    const summaries: CandidateCrmRunSummary[] = [];
    const store = {
      readCollectionMetadata: vi.fn(async () => ({
        lastCollectionAt: attemptedAt,
        sourceOutcomes: [{
          accountSpaceId: "hh-1",
          surface: "profile",
          status: "complete",
          failureKind: null,
          attemptedAt,
          observedAt: attemptedAt,
          attempts: 1,
          observedRows: 1,
          durableEntities: 1,
          diagnostics: [],
          providerTotal: null,
          providerPageCount: null,
          facets: [],
        }],
      })),
      readEntities: vi.fn(async () => []),
      upsertEntities: vi.fn(async () => undefined),
      commitRun: vi.fn(async (entities, summary) => {
        summaries.push({ ...summary, changedEntities: entities.length });
        return summaries.at(-1)!;
      }),
      writeProgress: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
      bindHhSubject: vi.fn(async () => "unchanged"),
    } as unknown as CandidateCrmStore;
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      runBridge: vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => bridgeResult(observationFor((envelope.payload as { surface: string }).surface))),
      cancelPageAgentJobs: vi.fn(async () => undefined),
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await coordinator.start();
    await coordinator.runNow("scheduled");
    coordinator.dispose();

    expect(summaries.map((summary) => summary.collectionKind)).toEqual(["activity"]);
  });

  it("restores an unfinished chat-history continuation after restart without repeating full surfaces", async () => {
    const attemptedAt = new Date().toISOString();
    const checkpoint = entity("hh-1", "sync_checkpoint", "hh-1:sync_checkpoint:chat_history", {
      checkpointKind: "chat_history",
      fullHistoryCompletedAt: null,
      lastSuccessfulCheckAt: attemptedAt,
    });
    const summaries: CandidateCrmRunSummary[] = [];
    const store = {
      readCollectionMetadata: vi.fn(async () => ({
        lastCollectionAt: attemptedAt,
        sourceOutcomes: [{
          accountSpaceId: "hh-1",
          surface: "profile",
          status: "complete",
          failureKind: null,
          attemptedAt,
          observedAt: attemptedAt,
          attempts: 1,
          observedRows: 1,
          durableEntities: 1,
          diagnostics: [],
          providerTotal: null,
          providerPageCount: null,
          facets: [],
        }],
      })),
      readEntities: vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"]) => entityType === "sync_checkpoint" ? [checkpoint] : []),
      upsertEntities: vi.fn(async () => undefined),
      commitRun: vi.fn(async (entities, summary) => {
        summaries.push({ ...summary, changedEntities: entities.length });
        return summaries.at(-1)!;
      }),
      writeProgress: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
      bindHhSubject: vi.fn(async () => "unchanged"),
    } as unknown as CandidateCrmStore;
    const runBridge = vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => bridgeResult(observationFor((envelope.payload as { surface: string }).surface)));
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      runBridge,
      cancelPageAgentJobs: vi.fn(async () => undefined),
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await coordinator.start();
    await coordinator.runNow("scheduled");
    coordinator.dispose();

    expect(summaries.map((summary) => summary.collectionKind)).toEqual(["full"]);
    expect(runBridge.mock.calls.map((call) => (call[2].payload as { surface: string }).surface)).toEqual(["chat_index", "chat"]);
  });

  it("continues other HH surfaces after a page-agent timeout", async () => {
    const store = {
      readEntities: vi.fn(async () => []),
      upsertEntities: vi.fn(async () => undefined),
      commitRun: vi.fn(async (entities, summary) => ({ ...summary, changedEntities: entities.length })),
      writeProgress: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
      bindHhSubject: vi.fn(async () => "unchanged"),
    } as unknown as CandidateCrmStore;
    const runBridge = vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => {
      const surface = (envelope.payload as { surface: string }).surface;
      if (surface === "profile") throw new Error("page_agent_timeout");
      return bridgeResult(observationFor(surface));
    });
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      runBridge,
      cancelPageAgentJobs: vi.fn(async () => undefined),
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await coordinator.runNow("manual");
    coordinator.dispose();

    const surfaces = runBridge.mock.calls.map((call) => (call[2].payload as { surface: string }).surface);
    expect(surfaces[0]).toBe("profile");
    expect(surfaces).toEqual(expect.arrayContaining(["negotiations", "chat_index", "chat"]));
  });

  it("keeps a full-retry intent after a partial pass even when an older successful watermark is fresh", async () => {
    const summaries: Array<{ collectionKind?: string }> = [];
    let profileCalls = 0;
    const store = {
      readEntities: vi.fn(async () => []),
      upsertEntities: vi.fn(async () => undefined),
      commitRun: vi.fn(async (entities, summary) => { summaries.push(summary); return { ...summary, changedEntities: entities.length }; }),
      writeProgress: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
      bindHhSubject: vi.fn(async () => "unchanged"),
    } as unknown as CandidateCrmStore;
    const runBridge = vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => {
      const observation = observationFor((envelope.payload as { surface: string }).surface);
      if (observation.surface === "profile") {
        profileCalls += 1;
        return bridgeResult({ ...observation, status: profileCalls === 2 ? "login_required" : "ready" });
      }
      if (observation.surface === "negotiations") return bridgeResult({ ...observation, completeness: "empty_confirmed", items: [], emptyStateText: "Пусто" });
      if (observation.surface === "chat_index") return bridgeResult({ ...observation, completeness: "empty_confirmed", total: 0, chats: [] });
      return bridgeResult(observation);
    });
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      runBridge,
      cancelPageAgentJobs: vi.fn(async () => undefined),
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await coordinator.runNow("manual");
    await coordinator.runNow("manual");
    await coordinator.runNow("scheduled");
    coordinator.dispose();

    expect(summaries.map((summary) => summary.collectionKind)).toEqual(["full", "full", "full"]);
  });

  it("uses only the first roster Space for duplicate logins to the same HH Subject", async () => {
    const store = {
      readEntities: vi.fn(async () => []),
      upsertEntities: vi.fn(async () => undefined),
      commitRun: vi.fn(async (entities, summary) => ({ ...summary, changedEntities: entities.length })),
      writeProgress: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
      bindHhSubject: vi.fn(async () => "unchanged"),
    } as unknown as CandidateCrmStore;
    const runBridge = vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope, _purpose, _spaceId) => bridgeResult(observationFor((envelope.payload as { surface: string }).surface)));
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-2", "hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [
        { id: "hh-1", kind: "hh", label: "HH 1", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT },
        { id: "hh-2", kind: "hh", label: "HH 2", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT },
      ],
      runBridge,
      cancelPageAgentJobs: vi.fn(async () => undefined),
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await coordinator.runNow("manual");
    coordinator.dispose();

    expect(runBridge).toHaveBeenCalled();
    expect(new Set(runBridge.mock.calls.map((call) => call[4]))).toEqual(new Set(["hh-2"]));
    expect(store.commitRun).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ accountCount: 1 }));
  });

  it("reports an explicit no-HH-account blocker instead of committing an empty run", async () => {
    const store = {
      readEntities: vi.fn(async () => []),
      commitRun: vi.fn(),
      writeProgress: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: [], deepseekSpaceIds: [] }),
      spaces: () => [],
      runBridge: vi.fn(),
      cancelPageAgentJobs: vi.fn(async () => undefined),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await expect(coordinator.runNow("manual")).rejects.toThrow("candidate_crm_no_hh_accounts");

    expect(store.commitRun).not.toHaveBeenCalled();
    expect(browser.runBridge).not.toHaveBeenCalled();
    coordinator.dispose();
  });

  it("keeps Autopilot working on a healthy HH Space when another roster Space is logged out", async () => {
    const entities = new Map<string, CandidateCrmEntityInput>();
    const store = {
      readEntities: vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"], accountSpaceIds?: ReadonlySet<string>) => [...entities.values()].filter((item) => (!entityType || item.entityType === entityType) && (!accountSpaceIds || item.accountSpaceId === "global" || accountSpaceIds.has(item.accountSpaceId)))),
      upsertEntities: vi.fn(async (items: CandidateCrmEntityInput[]) => { for (const item of items) entities.set(item.entityKey, item); }),
      bindHhSubject: vi.fn(async () => "unchanged"),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-ready", "hh-logged-out"], deepseekSpaceIds: [] }),
      spaces: () => [
        { id: "hh-ready", kind: "hh", label: "HH ready", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT },
        { id: "hh-logged-out", kind: "hh", label: "HH logged out", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT },
      ],
      hhSubjectKey: vi.fn(async (spaceId: string) => spaceId === "hh-ready" ? HH_SUBJECT : null),
      runBridge: vi.fn(),
      cancelPageAgentJobs: vi.fn(async () => undefined),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await expect(coordinator.setAutopilot(ENABLE_AUTOPILOT)).resolves.toBeUndefined();
    await vi.waitFor(() => expect(store.readEntities).toHaveBeenCalledWith("message", new Set(["hh-ready"])));

    expect(browser.runBridge).not.toHaveBeenCalled();
    coordinator.dispose();
  });

  it("fails closed when a Space is logged into a different HH candidate than its stored binding", async () => {
    const store = {
      readEntities: vi.fn(async () => []),
      commitRun: vi.fn(),
      writeProgress: vi.fn(async () => undefined),
      bindHhSubject: vi.fn(async () => "changed" as const),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-changed"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-changed", kind: "hh", label: "HH changed", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
      runBridge: vi.fn(),
      cancelPageAgentJobs: vi.fn(async () => undefined),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await expect(coordinator.runNow("manual")).rejects.toThrow("candidate_crm_hh_identity_unavailable");

    expect(browser.runBridge).not.toHaveBeenCalled();
    expect(store.commitRun).not.toHaveBeenCalled();
    coordinator.dispose();
  });

  it("fails closed instead of merging two different HH Subjects into one CRM", async () => {
    const subjectB = `hh_subject_v2_${"b".repeat(64)}`;
    const store = {
      readEntities: vi.fn(async () => []),
      commitRun: vi.fn(),
      writeProgress: vi.fn(async () => undefined),
      bindHhSubject: vi.fn(async () => "unchanged"),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-a", "hh-b"], deepseekSpaceIds: [] }),
      spaces: () => [
        { id: "hh-a", kind: "hh", label: "HH A", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT },
        { id: "hh-b", kind: "hh", label: "HH B", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT },
      ],
      hhSubjectKey: vi.fn(async (spaceId: string) => spaceId === "hh-a" ? HH_SUBJECT : subjectB),
      runBridge: vi.fn(),
      cancelPageAgentJobs: vi.fn(async () => undefined),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await expect(coordinator.runNow("manual")).rejects.toThrow("candidate_crm_hh_subject_conflict");

    expect(browser.runBridge).not.toHaveBeenCalled();
    expect(store.commitRun).not.toHaveBeenCalled();
    coordinator.dispose();
  });

  it("starts the existing questionnaire queue without forcing a full CRM collection", async () => {
    const entities = new Map<string, CandidateCrmEntityInput>();
    const store = {
      readEntities: vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"]) => [...entities.values()].filter((entity) => !entityType || entity.entityType === entityType)),
      upsertEntities: vi.fn(async (items: CandidateCrmEntityInput[]) => { for (const item of items) entities.set(item.entityKey, item); }),
      writeProgress: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
      bindHhSubject: vi.fn(async () => "unchanged"),
    } as unknown as CandidateCrmStore;
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      runBridge: vi.fn(),
      cancelPageAgentJobs: vi.fn(async () => undefined),
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await coordinator.setAutopilot(ENABLE_AUTOPILOT);
    await vi.waitFor(() => expect(store.readEntities).toHaveBeenCalledWith("message", expect.any(Set)));
    coordinator.dispose();

    expect(browser.runBridge).not.toHaveBeenCalled();
  });

  it("lets an active auto-apply session own the browser lane", async () => {
    const runEvent = { eventId: "event-1", runId: "run-1", workItemId: "task-1", occurredAt: OBSERVED_AT, event: "operation_finished" as const, phase: "answering", attempt: 0, errorCode: null, nextAttemptAt: null, accountSpaceId: "hh-1", provider: "deepseek" as const, providerSpaceId: "deepseek-1", webContentsId: 42, operationId: "op-1", commandId: "deepseek.submit_prompt", operationStartedAt: OBSERVED_AT, operationFinishedAt: OBSERVED_AT, controlEpoch: 1, conversationRevision: 0, opportunityRevision: 0, evidenceRefs: [] };
    const store = {
      readEntities: vi.fn(async () => []),
      readSnapshot: vi.fn(async () => ({ totals: { opportunities: 0, activeOpportunities: 0, companies: 0, conversations: 0, openActions: 0, unreadMessages: 0, evaluatedVacancies: 0 }, opportunities: [], companies: [], conversations: [], actions: [], vacancyEvaluations: [], sourceUpdatedAt: new Date(0).toISOString(), generatedAt: OBSERVED_AT, freshness: "empty", schemaVersion: 1, lookbackDays: 14 })),
      commitRun: vi.fn(),
      writeProgress: vi.fn(),
      flush: vi.fn(),
      bindHhSubject: vi.fn(async () => "unchanged"),
      readBoundHhSubject: vi.fn(async () => HH_SUBJECT),
      readAutopilotEvents: vi.fn(async () => [runEvent]),
    } as unknown as CandidateCrmStore;
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      runBridge: vi.fn(),
      cancelPageAgentJobs: vi.fn(async () => undefined),
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const runtimeStore = {
      readActiveSessionId: vi.fn(async () => "auto-apply-1"),
      readSession: vi.fn(async () => ({ sessionState: "processing" })),
    };
    const coordinator = createCandidateCrmCoordinator(browser, store, runtimeStore as never);

    await coordinator.runNow("scheduled");
    const snapshot = await coordinator.snapshot();
    coordinator.dispose();

    expect(browser.runBridge).not.toHaveBeenCalled();
    expect(store.commitRun).not.toHaveBeenCalled();
    expect(snapshot.collection.blockedReason).toBe("auto_apply_active");
    expect(snapshot.autopilot.runEvents).toEqual([runEvent]);
    expect(store.readAutopilotEvents).toHaveBeenCalledWith(new Set(["hh-1"]));
  });

  it("keeps manual refresh mutation-free while projecting newly detected work", async () => {
    const store = {
      readEntities: vi.fn(async () => []),
      upsertEntities: vi.fn(async () => undefined),
      commitRun: vi.fn(async (entities, summary) => ({ ...summary, changedEntities: entities.length })),
      writeProgress: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
      bindHhSubject: vi.fn(async () => "unchanged"),
    } as unknown as CandidateCrmStore;
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      runBridge: vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => bridgeResult(observationFor((envelope.payload as { surface: string }).surface))),
      runVisibleBridge: vi.fn(),
      cancelPageAgentJobs: vi.fn(async () => undefined),
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await coordinator.runNow("manual");
    coordinator.dispose();

    expect(store.readEntities).toHaveBeenCalledWith("message", new Set(["hh-1"]));
    expect(browser.runVisibleBridge).not.toHaveBeenCalled();
  });

  it("runs a detached manual refresh after an in-flight Autopilot pass finishes", async () => {
    let releaseAutopilot!: () => void;
    const autopilotGate = new Promise<void>((resolve) => { releaseAutopilot = resolve; });
    const entities = new Map<string, CandidateCrmEntityInput>();
    const commitRun = vi.fn(async (items, summary) => ({ ...summary, changedEntities: items.length }));
    const store = {
      readEntities: vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"]) => [...entities.values()].filter((item) => !entityType || item.entityType === entityType)),
      upsertEntities: vi.fn(async (items: CandidateCrmEntityInput[]) => { for (const item of items) entities.set(item.entityKey, item); }),
      readBoundHhSubject: vi.fn(async () => HH_SUBJECT),
      commitRun,
      writeProgress: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
      bindHhSubject: vi.fn(async () => "unchanged"),
    } as unknown as CandidateCrmStore;
    const runBridge = vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => bridgeResult(observationFor((envelope.payload as { surface: string }).surface)));
    const hhSubjectKey = vi.fn(async () => HH_SUBJECT);
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      runBridge,
      releaseBridgeOwner: vi.fn(),
      cancelPageAgentJobs: vi.fn(async () => undefined),
      hhSubjectKey,
    } as unknown as BrowserHost;
    let activeSessionReads = 0;
    const runtimeStore = {
      readActiveSessionId: vi.fn(async () => {
        activeSessionReads += 1;
        if (activeSessionReads === 1) await autopilotGate;
        return null;
      }),
      readSession: vi.fn(),
    };
    const coordinator = createCandidateCrmCoordinator(browser, store, runtimeStore as never);
    await coordinator.setAutopilot(ENABLE_AUTOPILOT);
    await vi.waitFor(() => expect(runtimeStore.readActiveSessionId).toHaveBeenCalled());
    const identityReadsBeforeRefresh = hhSubjectKey.mock.calls.length;

    await coordinator.runNow("manual", false);
    expect(runBridge).not.toHaveBeenCalled();
    expect(hhSubjectKey).toHaveBeenCalledTimes(identityReadsBeforeRefresh);
    releaseAutopilot();

    await vi.waitFor(() => expect(commitRun).toHaveBeenCalledOnce());
    expect(runBridge).toHaveBeenCalled();
    coordinator.dispose();
  });

  it("turns a local conversation opt-out into a global execution fence before it resolves", async () => {
    const entities = new Map<string, CandidateCrmEntityInput>([
      ["hh-1:conversation:42", entity("hh-1", "conversation", "hh-1:conversation:42", { chatId: "42" })],
    ]);
    const store = {
      readEntities: vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"]) => [...entities.values()].filter((item) => !entityType || item.entityType === entityType)),
      upsertEntities: vi.fn(async (items: CandidateCrmEntityInput[]) => { for (const item of items) entities.set(item.entityKey, item); }),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const browser = {
      cancelPageAgentJobs: vi.fn(async () => undefined),
      operationalRoster: () => ({ hhSpaceIds: [], deepseekSpaceIds: [] }),
      spaces: () => [],
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await coordinator.setConversationAutopilot("hh-1:conversation:42", false);

    expect(browser.cancelPageAgentJobs).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: "candidate_crm_autopilot",
      controlEpoch: 1,
      reason: "pause_session",
    }));
    expect(entities.get("global:autopilot_settings:current")?.payload).toMatchObject({ enabled: false, armed: false, controlEpoch: 1 });
    coordinator.dispose();
  });

  it("cancels active page-agent work before a slow local opt-out write can finish", async () => {
    let releaseControlWrite!: () => void;
    let controlWriteStarted!: () => void;
    const controlWriteGate = new Promise<void>((resolve) => { releaseControlWrite = resolve; });
    const controlWriteSeen = new Promise<void>((resolve) => { controlWriteStarted = resolve; });
    const entities = new Map<string, CandidateCrmEntityInput>([
      ["hh-1:conversation:42", entity("hh-1", "conversation", "hh-1:conversation:42", { chatId: "42" })],
      ["global:autopilot_settings:current", entity("global", "autopilot_settings", "global:autopilot_settings:current", { enabled: true, armed: false, controlEpoch: 2, updatedAt: OBSERVED_AT })],
    ]);
    const store = {
      readEntities: vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"]) => [...entities.values()].filter((item) => !entityType || item.entityType === entityType)),
      upsertEntities: vi.fn(async (items: CandidateCrmEntityInput[]) => {
        if (items.some((item) => item.entityType === "conversation_autopilot")) {
          controlWriteStarted();
          await controlWriteGate;
        }
        for (const item of items) entities.set(item.entityKey, item);
      }),
      bindHhSubject: vi.fn(async () => "unchanged"),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const cancelPageAgentJobs = vi.fn(async () => undefined);
    const browser = {
      cancelPageAgentJobs,
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);
    await coordinator.start();
    cancelPageAgentJobs.mockClear();

    const disabling = coordinator.setConversationAutopilot("hh-1:conversation:42", false);
    await controlWriteSeen;

    expect(cancelPageAgentJobs).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: "candidate_crm_autopilot",
      controlEpoch: Number.MAX_SAFE_INTEGER,
      reason: "pause_session",
    }));
    releaseControlWrite();
    await disabling;
    coordinator.dispose();
  });

  it("finishes startup disarm and page-agent cancellation before Start resolves", async () => {
    let releaseWrite!: () => void;
    const writeGate = new Promise<void>((resolve) => { releaseWrite = resolve; });
    const entities = new Map<string, CandidateCrmEntityInput>([["global:autopilot_settings:current", entity("global", "autopilot_settings", "global:autopilot_settings:current", { enabled: true, armed: true, controlEpoch: 2, updatedAt: OBSERVED_AT })]]);
    const store = {
      readEntities: vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"]) => [...entities.values()].filter((item) => !entityType || item.entityType === entityType)),
      upsertEntities: vi.fn(async (items: CandidateCrmEntityInput[]) => { await writeGate; for (const item of items) entities.set(item.entityKey, item); }),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const browser = { cancelPageAgentJobs: vi.fn(async () => undefined), operationalRoster: () => ({ hhSpaceIds: [], deepseekSpaceIds: [] }), spaces: () => [] } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    const starting = coordinator.start();
    expect(starting).toBeInstanceOf(Promise);
    releaseWrite();
    await starting;

    expect(browser.cancelPageAgentJobs).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "candidate_crm_autopilot", controlEpoch: 3 }));
    coordinator.dispose();
  });

  it("does not start deferred autopilot work after disposal", async () => {
    let releaseBrowserOwnership!: () => void;
    const browserOwnershipGate = new Promise<void>((resolve) => { releaseBrowserOwnership = resolve; });
    let blockDisarm = false;
    let releaseDisarm!: () => void;
    const disarmGate = new Promise<void>((resolve) => { releaseDisarm = resolve; });
    const entities = new Map<string, CandidateCrmEntityInput>();
    const readEntities = vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"]) => [...entities.values()].filter((item) => !entityType || item.entityType === entityType));
    const store = {
      readEntities,
      upsertEntities: vi.fn(async (items: CandidateCrmEntityInput[]) => {
        if (blockDisarm && items.some((item) => item.entityType === "autopilot_settings" && item.payload.armed === false)) await disarmGate;
        for (const item of items) entities.set(item.entityKey, item);
      }),
      bindHhSubject: vi.fn(async () => "unchanged"),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const browser = {
      cancelPageAgentJobs: vi.fn(async () => undefined),
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const runtimeStore = {
      readActiveSessionId: vi.fn(async () => { await browserOwnershipGate; return null; }),
      readSession: vi.fn(),
    };
    const coordinator = createCandidateCrmCoordinator(browser, store, runtimeStore as never);
    await coordinator.setAutopilot(ENABLE_AUTOPILOT);
    blockDisarm = true;

    coordinator.dispose();
    releaseBrowserOwnership();
    await Promise.resolve();
    await Promise.resolve();

    expect(readEntities).not.toHaveBeenCalledWith("message");
    releaseDisarm();
  });

  it("does not resolve global Autopilot Pause until the stale run drains", async () => {
    let releaseOwnershipCheck!: () => void;
    const ownershipGate = new Promise<void>((resolve) => { releaseOwnershipCheck = resolve; });
    let ownershipCheckStarted!: () => void;
    const ownershipCheckSeen = new Promise<void>((resolve) => { ownershipCheckStarted = resolve; });
    const entities = new Map<string, CandidateCrmEntityInput>();
    const store = {
      readEntities: vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"]) => [...entities.values()].filter((item) => !entityType || item.entityType === entityType)),
      upsertEntities: vi.fn(async (items: CandidateCrmEntityInput[]) => { for (const item of items) entities.set(item.entityKey, item); }),
      bindHhSubject: vi.fn(async () => "unchanged"),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const browser = {
      cancelPageAgentJobs: vi.fn(async () => undefined),
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const runtimeStore = {
      readActiveSessionId: vi.fn(async () => { ownershipCheckStarted(); await ownershipGate; return null; }),
      readSession: vi.fn(),
    };
    const coordinator = createCandidateCrmCoordinator(browser, store, runtimeStore as never);
    await coordinator.setAutopilot(ENABLE_AUTOPILOT);
    await ownershipCheckSeen;

    let paused = false;
    const pausing = coordinator.setAutopilot({ action: "pause" }).then(() => { paused = true; });
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(paused).toBe(false);
    releaseOwnershipCheck();
    await pausing;
    expect(paused).toBe(true);
    expect(entities.get("global:autopilot_settings:current")?.payload).toMatchObject({ enabled: true, armed: false, pauseReason: "user_paused" });
    coordinator.dispose();
  });

  it("cancels an in-flight collection before the shutdown flush barrier", async () => {
    let releaseBridge!: () => void;
    const bridgeGate = new Promise<void>((resolve) => { releaseBridge = resolve; });
    const commitRun = vi.fn(async (entities, summary) => ({ ...summary, changedEntities: entities.length }));
    const flush = vi.fn(async () => undefined);
    const store = {
      readEntities: vi.fn(async () => []),
      upsertEntities: vi.fn(async () => undefined),
      commitRun,
      writeProgress: vi.fn(async () => undefined),
      flush,
      bindHhSubject: vi.fn(async () => "unchanged"),
    } as unknown as CandidateCrmStore;
    const runBridge = vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => {
      await bridgeGate;
      return bridgeResult(observationFor((envelope.payload as { surface: string }).surface));
    });
    const cancelPageAgentJobs = vi.fn(async (input: { sessionId?: string }) => {
      if (input.sessionId === "candidate_crm_background") releaseBridge();
    });
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      runBridge,
      cancelPageAgentJobs,
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);
    const collection = coordinator.runNow("manual");
    await vi.waitFor(() => expect(runBridge).toHaveBeenCalled());

    await coordinator.shutdown();
    await collection;

    expect(cancelPageAgentJobs).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "candidate_crm_background" }));
    expect(commitRun).not.toHaveBeenCalled();
    expect(flush).toHaveBeenCalledOnce();
  });

  it("disarms Autopilot and drains collection during system suspend without disposing CRM", async () => {
    let releaseBridge!: () => void;
    const bridgeGate = new Promise<void>((resolve) => { releaseBridge = resolve; });
    const entities = new Map<string, CandidateCrmEntityInput>();
    entities.set("global:autopilot_settings:current", entity("global", "autopilot_settings", "global:autopilot_settings:current", {
      enabled: true,
      armed: true,
      controlEpoch: 1,
      pauseReason: null,
      updatedAt: OBSERVED_AT,
    }));
    const commitRun = vi.fn(async (items, summary) => ({ ...summary, changedEntities: items.length }));
    const flush = vi.fn(async () => undefined);
    const store = {
      readEntities: vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"]) => [...entities.values()].filter((item) => !entityType || item.entityType === entityType)),
      upsertEntities: vi.fn(async (items: CandidateCrmEntityInput[]) => { for (const item of items) entities.set(item.entityKey, item); }),
      commitRun,
      writeProgress: vi.fn(async () => undefined),
      flush,
      bindHhSubject: vi.fn(async () => "unchanged"),
    } as unknown as CandidateCrmStore;
    const runBridge = vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => {
      await bridgeGate;
      return bridgeResult(observationFor((envelope.payload as { surface: string }).surface));
    });
    const cancelPageAgentJobs = vi.fn(async (input: { sessionId?: string }) => {
      if (input.sessionId === "candidate_crm_background") releaseBridge();
    });
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      runBridge,
      cancelPageAgentJobs,
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);
    await coordinator.start();
    const armedAfterStartup = entities.get("global:autopilot_settings:current")!;
    entities.set(armedAfterStartup.entityKey, {
      ...armedAfterStartup,
      payload: { ...armedAfterStartup.payload, armed: true, pauseReason: null },
    });
    const collection = coordinator.runNow("manual");
    await vi.waitFor(() => expect(runBridge).toHaveBeenCalled());

    await coordinator.suspend();
    await collection;

    expect(commitRun).not.toHaveBeenCalled();
    expect(flush).toHaveBeenCalledOnce();
    expect(entities.get("global:autopilot_settings:current")?.payload).toMatchObject({
      enabled: true,
      armed: false,
      controlEpoch: 3,
      pauseReason: "system_suspend_requires_resume",
    });
    expect(cancelPageAgentJobs).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "candidate_crm_background" }));
    expect(await coordinator.runNow("manual", false)).toBeUndefined();
    coordinator.dispose();
  });

  it("returns a manual refresh request after scheduling while collection continues", async () => {
    let releaseBridge!: () => void;
    const bridgeGate = new Promise<void>((resolve) => { releaseBridge = resolve; });
    const commitRun = vi.fn(async (entities, summary) => ({ ...summary, changedEntities: entities.length }));
    const store = {
      readEntities: vi.fn(async () => []),
      upsertEntities: vi.fn(async () => undefined),
      commitRun,
      writeProgress: vi.fn(async () => undefined),
      bindHhSubject: vi.fn(async () => "unchanged"),
    } as unknown as CandidateCrmStore;
    const runBridge = vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => {
      await bridgeGate;
      return bridgeResult(observationFor((envelope.payload as { surface: string }).surface));
    });
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      runBridge,
      releaseBridgeOwner: vi.fn(),
      cancelPageAgentJobs: vi.fn(async () => undefined),
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    const requested = coordinator.runNow("manual", false);
    await vi.waitFor(() => expect(runBridge).toHaveBeenCalled());
    expect(commitRun).not.toHaveBeenCalled();
    const requestState = await Promise.race([
      requested.then(() => "returned" as const),
      new Promise<"waiting">((resolve) => setTimeout(() => resolve("waiting"), 20)),
    ]);

    releaseBridge();
    await requested;
    expect(requestState).toBe("returned");
    await coordinator.runNow("scheduled");
    expect(commitRun).toHaveBeenCalledOnce();
    coordinator.dispose();
  });

  it("projects cached CRM data immediately while a collection owns the store", async () => {
    let releaseBridge!: () => void;
    const bridgeGate = new Promise<void>((resolve) => { releaseBridge = resolve; });
    let releaseProjectionRead!: () => void;
    const projectionReadGate = new Promise<void>((resolve) => { releaseProjectionRead = resolve; });
    let progress: Parameters<NonNullable<CandidateCrmStore["writeProgress"]>>[0] | null = null;
    const readSnapshot = vi.fn(async () => {
      if (readSnapshot.mock.calls.length > 1) await projectionReadGate;
      return dailySummarySnapshot();
    });
    const store = {
      readSnapshot,
      readEntities: vi.fn(async () => []),
      readBoundHhSubject: vi.fn(async () => HH_SUBJECT),
      readProgress: vi.fn(async () => progress),
      readAutopilotEvents: vi.fn(async () => []),
      upsertEntities: vi.fn(async () => undefined),
      commitRun: vi.fn(async (entities, summary) => ({ ...summary, changedEntities: entities.length })),
      writeProgress: vi.fn(async (value) => { progress = value; }),
      bindHhSubject: vi.fn(async () => "unchanged"),
    } as unknown as CandidateCrmStore;
    const runBridge = vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => {
      await bridgeGate;
      return bridgeResult(observationFor((envelope.payload as { surface: string }).surface));
    });
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      runBridge,
      releaseBridgeOwner: vi.fn(),
      cancelPageAgentJobs: vi.fn(async () => undefined),
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);
    await coordinator.snapshot();

    await coordinator.runNow("manual", false);
    await vi.waitFor(() => expect(runBridge).toHaveBeenCalled());
    const liveSnapshot = coordinator.snapshot();
    const live = await Promise.race([
      liveSnapshot,
      new Promise<"waiting">((resolve) => setTimeout(() => resolve("waiting"), 20)),
    ]);

    releaseProjectionRead();
    await liveSnapshot;
    expect(live).not.toBe("waiting");
    expect(live).toMatchObject({ collection: { status: "running", currentRunKind: "full" } });
    expect(readSnapshot).toHaveBeenCalledOnce();
    releaseBridge();
    await coordinator.runNow("scheduled");
    coordinator.dispose();
  });

  it("reports a failed detached collection instead of losing the error", async () => {
    const onError = vi.fn();
    const store = {
      readEntities: vi.fn(async () => []),
      writeProgress: vi.fn(async () => undefined),
      commitRun: vi.fn(async () => { throw new Error("detached_collection_failed"); }),
      bindHhSubject: vi.fn(async () => "unchanged"),
    } as unknown as CandidateCrmStore;
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      runBridge: vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => bridgeResult(observationFor((envelope.payload as { surface: string }).surface))),
      releaseBridgeOwner: vi.fn(),
      cancelPageAgentJobs: vi.fn(async () => undefined),
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store, undefined, onError);

    await coordinator.runNow("manual", false);
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "detached_collection_failed" })));
    coordinator.dispose();
  });

  it("does not start collection after yielding while HH subject preflight is still pending", async () => {
    let releaseSubject!: () => void;
    const subjectGate = new Promise<void>((resolve) => { releaseSubject = resolve; });
    const runBridge = vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => bridgeResult(observationFor((envelope.payload as { surface: string }).surface)));
    const store = {
      readEntities: vi.fn(async () => []),
      commitRun: vi.fn(async (entities, summary) => ({ ...summary, changedEntities: entities.length })),
      writeProgress: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
      bindHhSubject: vi.fn(async () => "unchanged"),
    } as unknown as CandidateCrmStore;
    const hhSubjectKey = vi.fn(async () => { await subjectGate; return HH_SUBJECT; });
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      runBridge,
      cancelPageAgentJobs: vi.fn(async () => undefined),
      hhSubjectKey,
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);
    const collection = coordinator.runNow("manual");
    await vi.waitFor(() => expect(hhSubjectKey).toHaveBeenCalled());

    await coordinator.yieldBrowserLane();
    releaseSubject();
    await collection;

    expect(runBridge).not.toHaveBeenCalled();
    expect(store.commitRun).not.toHaveBeenCalled();
    coordinator.dispose();
  });

  it("cancels and drains an in-flight collection before deleting its Account Space", async () => {
    let releaseFirstBridge!: () => void;
    const firstBridgeGate = new Promise<void>((resolve) => { releaseFirstBridge = resolve; });
    let firstBridge = true;
    const commitRun = vi.fn(async (entities, summary) => ({ ...summary, changedEntities: entities.length }));
    const deleteAccountSpace = vi.fn(async () => undefined);
    const beginAccountSpaceDeletion = vi.fn(async () => undefined);
    const completeAccountSpaceDeletion = vi.fn(async () => undefined);
    const store = {
      readEntities: vi.fn(async () => []),
      commitRun,
      deleteAccountSpace,
      beginAccountSpaceDeletion,
      completeAccountSpaceDeletion,
      writeProgress: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
      bindHhSubject: vi.fn(async () => "unchanged"),
    } as unknown as CandidateCrmStore;
    const runBridge = vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => {
      if (firstBridge) { firstBridge = false; await firstBridgeGate; }
      return bridgeResult(observationFor((envelope.payload as { surface: string }).surface));
    });
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      runBridge,
      cancelPageAgentJobs: vi.fn(async () => undefined),
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);
    const collection = coordinator.runNow("manual");
    await vi.waitFor(() => expect(runBridge).toHaveBeenCalled());

    const removeBrowserData = vi.fn(async () => undefined);
    const removal = coordinator.removeAccountSpace("hh-1", removeBrowserData);
    await Promise.resolve();
    expect(deleteAccountSpace).not.toHaveBeenCalled();

    releaseFirstBridge();
    await Promise.all([collection, removal]);

    expect(commitRun).not.toHaveBeenCalled();
    expect(removeBrowserData).toHaveBeenCalledOnce();
    expect(deleteAccountSpace).toHaveBeenCalledOnce();
    expect(beginAccountSpaceDeletion.mock.invocationCallOrder[0]).toBeLessThan(deleteAccountSpace.mock.invocationCallOrder[0]!);
    expect(removeBrowserData.mock.invocationCallOrder[0]).toBeLessThan(deleteAccountSpace.mock.invocationCallOrder[0]!);
    expect(deleteAccountSpace.mock.invocationCallOrder[0]).toBeLessThan(completeAccountSpaceDeletion.mock.invocationCallOrder[0]!);
    expect(browser.cancelPageAgentJobs).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "candidate_crm_background" }));
    coordinator.dispose();
  });

  it("recovers an interrupted Account Space deletion instead of orphaning CRM data", async () => {
    const pending = new Map([["11111111-1111-4111-8111-111111111111", OBSERVED_AT]]);
    const deleteAccountSpace = vi.fn(async () => undefined);
    const store = {
      readEntities: vi.fn(async () => []),
      beginAccountSpaceDeletion: vi.fn(async (spaceId: string, requestedAt: string) => { pending.set(spaceId, requestedAt); }),
      readPendingAccountSpaceDeletions: vi.fn(async () => [...pending].map(([spaceId, requestedAt]) => ({ spaceId, requestedAt }))),
      completeAccountSpaceDeletion: vi.fn(async (spaceId: string) => { pending.delete(spaceId); }),
      deleteAccountSpace,
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: [], deepseekSpaceIds: [] }),
      spaces: () => [],
      cancelPageAgentJobs: vi.fn(async () => undefined),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);
    const removeBrowserData = vi.fn()
      .mockRejectedValueOnce(new Error("disk_busy"))
      .mockResolvedValueOnce(undefined);

    await expect(coordinator.removeAccountSpace("11111111-1111-4111-8111-111111111111", removeBrowserData)).rejects.toThrow("disk_busy");
    expect(pending.size).toBe(1);
    expect(deleteAccountSpace).not.toHaveBeenCalled();

    await coordinator.recoverAccountSpaceDeletions(removeBrowserData);

    expect(removeBrowserData).toHaveBeenCalledTimes(2);
    expect(deleteAccountSpace).toHaveBeenCalledOnce();
    expect(pending.size).toBe(0);
    coordinator.dispose();
  });

  it("persists manual representatives without replacing company intelligence", async () => {
    const entityKey = "hh-1:company_intelligence:3776";
    const records = [entity("hh-1", "company_intelligence", entityKey, { employerId: "3776", autoWatch: true })];
    const store = {
      readEntities: vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"]) => records.filter((record) => !entityType || record.entityType === entityType)),
      readEntity: vi.fn(async (key: string) => records.find((record) => record.entityKey === key) ?? null),
      upsertEntities: vi.fn(async (items: CandidateCrmEntityInput[]) => {
        for (const item of items) {
          const index = records.findIndex((record) => record.entityKey === item.entityKey);
          if (index >= 0) records[index] = item;
          else records.push(item);
        }
      }),
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      cancelPageAgentJobs: vi.fn(async () => undefined),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store);

    await coordinator.mutateCompanyRepresentative({ accountSpaceId: "hh-1", employerId: "3776", action: "upsert", name: "Анна Иванова", role: "HRD", contacts: "anna@example.com" });

    const saved = records.find((record) => record.entityKey === entityKey)!;
    expect(saved.payload.autoWatch).toBe(true);
    expect(saved.payload.representatives).toEqual([expect.objectContaining({ name: "Анна Иванова", role: "HRD", contacts: "anna@example.com", source: "manual" })]);
    const representativeId = (saved.payload.representatives as Array<{ representativeId: string }>)[0]!.representativeId;

    await coordinator.mutateCompanyRepresentative({ accountSpaceId: "hh-1", employerId: "3776", action: "delete", representativeId });

    expect(records.find((record) => record.entityKey === entityKey)?.payload).toMatchObject({ autoWatch: true, representatives: [] });
    coordinator.dispose();
  });

  it.each([
    {
      name: "provider total changes between pages",
      pages: [
        chatIndexObservation(0, 2, [indexedChat("1")], true),
        chatIndexObservation(1, 3, [indexedChat("2")], false),
      ],
      error: "hh-1|chat_index|candidate_crm_chat_index_total_changed",
    },
    {
      name: "final unique count differs from total",
      pages: [
        chatIndexObservation(0, 2, [indexedChat("1")], true),
        chatIndexObservation(1, 2, [indexedChat("1")], false),
      ],
      error: "hh-1|chat_index|candidate_crm_chat_index_count_mismatch",
    },
  ])("suppresses authoritative chat tombstones when $name", async ({ pages, error }) => {
    const existing = [
      entity("hh-1", "chat_summary", "hh-1:chat_summary:99", { chatId: "99", lastMessageAt: "2020-01-01T00:00:00.000Z", activeOnProvider: true }),
      entity("hh-1", "conversation", "hh-1:conversation:99", { chatId: "99", activeOnProvider: true }),
    ];

    const result = await runChatCollectionScenario({ existing, pages });

    expect(result.summary).toMatchObject({ status: "partial", errors: expect.arrayContaining([error]) });
    expect(result.entities.some((candidate) => candidate.entityKey.endsWith(":99") && candidate.payload.activeOnProvider === false)).toBe(false);
  });

  it("visits 75 chats in 50 + 25 recent-first tranches without repeats, then completes the checkpoint", async () => {
    const chats = Array.from({ length: 75 }, (_, index) => ({
      ...indexedChat(String(index + 1)),
      lastMessageAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
    }));
    chats[74] = { ...chats[74]!, unreadCount: 1, lastMessageAt: "2020-01-01T00:00:00.000Z" };
    const pages = [chatIndexObservation(0, chats.length, chats, false)];

    const result = await runChatCollectionScenario({ existing: [], pages, runs: 2 });

    expect(result.summaries.map((summary) => summary.status)).toEqual(["partial", "completed"]);
    expect(result.chatIdsByRun.map((chatIds) => chatIds.length)).toEqual([50, 25]);
    expect(result.chatIdsByRun[0]).toEqual(expect.arrayContaining(["75", "74", "26"]));
    expect(result.chatIdsByRun[0]).not.toEqual(expect.arrayContaining(["1", "25"]));
    expect(result.chatIds).toHaveLength(75);
    expect(Object.values(result.historyRequestsByChat).every((requests) => requests.length === 1)).toBe(true);
    expect(result.entities.find((candidate) => candidate.entityType === "sync_checkpoint")?.payload.fullHistoryCompletedAt).toBe(OBSERVED_AT);
    expect(result.collectionMessageReads).toBeGreaterThan(0);
    const chatOwners = result.runBridge.mock.calls
      .filter((call) => (call[2].payload as { surface: string }).surface === "chat")
      .map((call) => call[3]);
    expect(new Set(chatOwners)).toEqual(new Set([
      "candidate-crm-v1-worker-0",
      "candidate-crm-v1-worker-1",
    ]));
  });

  it("continues a bounded routine refresh fairly after restart", async () => {
    const chats = Array.from({ length: 75 }, (_, index) => ({
      ...indexedChat(String(index + 1)),
      lastMessageAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
    }));
    const existing = [
      entity("hh-1", "sync_checkpoint", "hh-1:sync_checkpoint:chat_history", {
        checkpointKind: "chat_history",
        fullHistoryCompletedAt: OBSERVED_AT,
        lastSuccessfulCheckAt: OBSERVED_AT,
      }),
      ...chats.flatMap((chat) => [
        entity("hh-1", "chat_summary", `hh-1:chat_summary:${chat.chatId}`, {
          chatId: chat.chatId,
          lastMessageAt: "2020-01-01T00:00:00.000Z",
          activeOnProvider: true,
        }),
        entity("hh-1", "conversation", `hh-1:conversation:${chat.chatId}`, {
          chatId: chat.chatId,
          historyComplete: true,
          activeOnProvider: true,
        }),
      ]),
    ];

    const result = await runChatCollectionScenario({
      existing,
      pages: [chatIndexObservation(0, chats.length, chats, false)],
      reasons: ["scheduled", "scheduled"],
      restartBetweenRuns: true,
    });

    expect(result.summaries.map((summary) => summary.status)).toEqual(["partial", "completed"]);
    expect(result.chatIdsByRun.map((chatIds) => chatIds.length)).toEqual([50, 25]);
    expect(new Set(result.chatIds).size).toBe(75);
    expect(result.collectionMessageReads).toBe(0);
  });

  it("continues old chats whose first known message date replaces a synced null", async () => {
    const chats = Array.from({ length: 75 }, (_, index) => ({
      ...indexedChat(String(index + 1)),
      lastMessageAt: "2020-01-01T00:00:00.000Z",
    }));
    const existing = [
      entity("hh-1", "sync_checkpoint", "hh-1:sync_checkpoint:chat_history", {
        checkpointKind: "chat_history",
        fullHistoryCompletedAt: OBSERVED_AT,
        lastSuccessfulCheckAt: OBSERVED_AT,
      }),
      ...chats.flatMap((chat) => [
        entity("hh-1", "chat_summary", `hh-1:chat_summary:${chat.chatId}`, {
          chatId: chat.chatId,
          lastMessageAt: null,
          detailSyncedLastMessageAt: null,
          activeOnProvider: true,
        }),
        entity("hh-1", "conversation", `hh-1:conversation:${chat.chatId}`, {
          chatId: chat.chatId,
          historyComplete: true,
          activeOnProvider: true,
        }),
      ]),
    ];

    const result = await runChatCollectionScenario({
      existing,
      pages: [chatIndexObservation(0, chats.length, chats, false)],
      reasons: ["scheduled", "scheduled"],
      restartBetweenRuns: true,
    });

    expect(result.chatIdsByRun.map((chatIds) => chatIds.length)).toEqual([50, 25]);
    expect(new Set(result.chatIds).size).toBe(75);
  });

  it("samples only five unchanged safety-window chats without scheduling a continuation", async () => {
    const chats = Array.from({ length: 75 }, (_, index) => ({
      ...indexedChat(String(index + 1)),
      lastMessageAt: OBSERVED_AT,
    }));
    const existing = [
      entity("hh-1", "sync_checkpoint", "hh-1:sync_checkpoint:chat_history", {
        checkpointKind: "chat_history",
        fullHistoryCompletedAt: OBSERVED_AT,
        lastSuccessfulCheckAt: OBSERVED_AT,
      }),
      ...chats.flatMap((chat) => [
        entity("hh-1", "chat_summary", `hh-1:chat_summary:${chat.chatId}`, {
          chatId: chat.chatId,
          lastMessageAt: chat.lastMessageAt,
          activeOnProvider: true,
        }),
        entity("hh-1", "conversation", `hh-1:conversation:${chat.chatId}`, {
          chatId: chat.chatId,
          historyComplete: true,
          activeOnProvider: true,
        }),
      ]),
    ];

    const result = await runChatCollectionScenario({
      existing,
      pages: [chatIndexObservation(0, chats.length, chats, false)],
      reasons: ["scheduled"],
    });

    expect(result.summary).toMatchObject({ status: "completed" });
    expect(result.chatIdsByRun.map((chatIds) => chatIds.length)).toEqual([5]);
    expect(result.collectionMessageReads).toBe(0);
  });

  it("does not let a chat-only continuation postpone the hourly full surfaces", async () => {
    vi.useFakeTimers();
    try {
      const startedAt = Date.parse("2026-07-27T10:00:00.000Z");
      const chats = Array.from({ length: 75 }, (_, index) => ({
        ...indexedChat(String(index + 1)),
        lastMessageAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
      }));
      const result = await runChatCollectionScenario({
        existing: [],
        pages: [chatIndexObservation(0, chats.length, chats, false)],
        reasons: ["manual", "scheduled", "scheduled"],
        runAt: [
          new Date(startedAt).toISOString(),
          new Date(startedAt + 59 * 60_000).toISOString(),
          new Date(startedAt + 61 * 60_000).toISOString(),
        ],
      });

      expect(result.surfacesByRun[1]).not.toContain("profile");
      expect(result.surfacesByRun[2]).toContain("profile");
      expect(result.surfacesByRun.flat().filter((surface) => surface === "profile")).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits for active chat workers before committing after a global failure", async () => {
    let releaseSlowChat!: () => void;
    const slowChat = new Promise<void>((resolve) => { releaseSlowChat = resolve; });
    const chatIds: string[] = [];
    const traceEvents: string[] = [];
    const commitRun = vi.fn(async (entities: CandidateCrmEntityInput[], summary: Omit<CandidateCrmRunSummary, "changedEntities">) => ({
      ...summary,
      changedEntities: entities.length,
    }));
    const store = {
      readEntities: vi.fn(async () => []),
      upsertEntities: vi.fn(async () => undefined),
      commitRun,
      writeProgress: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined),
      bindHhSubject: vi.fn(async () => "unchanged"),
    } as unknown as CandidateCrmStore;
    const runBridge = vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope) => {
      const payload = envelope.payload as { surface: string; chatId?: string };
      if (payload.surface === "profile") return bridgeResult({ ...observationFor("profile"), status: "ready" });
      if (payload.surface === "resumes") return bridgeResult(observationFor("resumes"));
      if (payload.surface === "negotiations") return bridgeResult({ ...observationFor("negotiations"), items: [] } as Extract<HhCandidateCrmObservation, { surface: "negotiations" }>);
      if (payload.surface === "chat_index") return bridgeResult(chatIndexObservation(0, 4, ["1", "2", "3", "4"].map(indexedChat), false));
      if (payload.surface === "chat") {
        const chatId = String(payload.chatId);
        chatIds.push(chatId);
        if (chatId === "1") await slowChat;
        if (chatId === "2") throw new Error("Request failed: net::ERR_NAME_NOT_RESOLVED (-105)");
        return bridgeResult({ ...completeChatObservation(chatId), historyComplete: true });
      }
      throw new Error(`unexpected surface ${payload.surface}`);
    });
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
      spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      runBridge,
      cancelPageAgentJobs: vi.fn(async () => undefined),
      hhSubjectKey: vi.fn(async () => HH_SUBJECT),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(
      browser,
      store,
      undefined,
      undefined,
      undefined,
      (event) => { traceEvents.push(event.event); },
    );

    const running = coordinator.runNow("manual");
    await vi.waitFor(() => expect(chatIds).toEqual(expect.arrayContaining(["1", "2"])));
    await new Promise<void>((resolve) => setImmediate(resolve));
    const committedBeforeRelease = commitRun.mock.calls.length;
    releaseSlowChat();
    await running;
    await new Promise<void>((resolve) => setImmediate(resolve));
    coordinator.dispose();

    expect(committedBeforeRelease).toBe(0);
    expect(chatIds).toEqual(["1", "2"]);
    expect(commitRun).toHaveBeenCalledOnce();
    expect(commitRun.mock.calls[0]?.[0]).toEqual(expect.arrayContaining([
      expect.objectContaining({ entityType: "conversation", payload: expect.objectContaining({ chatId: "1" }) }),
    ]));
    expect(traceEvents.at(-1)).toBe("candidate_crm_collection_completed");
  });

  it("uses the successful first sync checkpoint to avoid reopening unchanged old chats", async () => {
    const pages = [chatIndexObservation(0, 42, Array.from({ length: 42 }, (_, index) => indexedChat(String(index + 1))), false)];

    const result = await runChatCollectionScenario({
      existing: [],
      pages,
      runs: 2,
      chatObservation: (chatId) => ({ ...completeChatObservation(chatId), resourcesTruncated: false, historyComplete: true }),
    });

    expect(result.summaries.map((summary) => summary.collectionKind)).toEqual(["full", "activity"]);
    expect(result.summaries[0]).toMatchObject({ status: "completed" });
    expect(result.summaries[1]).toMatchObject({ status: "completed" });
    const surfaces = result.runBridge.mock.calls.map((call) => (call[2].payload as { surface: string }).surface);
    expect(surfaces.filter((surface) => surface === "profile")).toHaveLength(1);
    expect(surfaces.filter((surface) => surface === "resumes")).toHaveLength(1);
    expect(surfaces.filter((surface) => surface === "chat")).toHaveLength(42);
  });

  it("parks applicant-hidden employer vacancies without poisoning the full CRM refresh", async () => {
    const hidden = {
      ...observationForEmployerVacancies("9"),
      completeness: "partial" as const,
      availabilityState: "hidden_by_applicant" as const,
      diagnostics: ["employer_vacancies_hidden_by_applicant"],
    };

    const result = await runChatCollectionScenario({
      existing: [entity("hh-1", "company_intelligence", "hh-1:company_intelligence:9", {
        schemaVersion: 1,
        employerId: "9",
        autoWatch: false,
        manualRefreshRequestedAt: OBSERVED_AT,
        lastSnapshotAt: "2026-07-01T00:00:00.000Z",
        currentVacancies: [{ vacancyId: "old", vacancyUrl: "https://hh.ru/vacancy/old" }],
      })],
      pages: [chatIndexObservation(0, 0, [], false)],
      negotiationObservation: observationFor("negotiations") as Extract<HhCandidateCrmObservation, { surface: "negotiations" }>,
      employerVacanciesObservation: hidden,
    });

    expect(result.summary).toMatchObject({ status: "completed", errors: [] });
    expect(result.entities.find((candidate) => candidate.entityKey === "hh-1:company_intelligence:9")?.payload).toMatchObject({
      lastSnapshotError: "candidate_crm_employer_vacancies_hidden_by_applicant",
      nextSnapshotAttemptAt: expect.any(String),
      currentVacancies: [{ vacancyId: "old", vacancyUrl: "https://hh.ru/vacancy/old" }],
    });
    expect((result.summary as Omit<CandidateCrmRunSummary, "changedEntities"> | null)?.sourceOutcomes).toEqual(expect.arrayContaining([
      expect.objectContaining({ surface: "employer_vacancies", status: "partial", failureKind: "unavailable", diagnostics: ["employer_vacancies_hidden_by_applicant"] }),
    ]));
  });

  it("keeps bounded company and resume-history gaps diagnostic without retrying the whole CRM", async () => {
    const resume = candidateResume({ historyUrl: "https://hh.ru/applicant/resumeview/history?resumeHash=resume_hash" });
    const freshObservedAt = new Date().toISOString();
    const result = await runChatCollectionScenario({
      existing: [entity("hh-1", "company_intelligence", "hh-1:company_intelligence:9", {
        schemaVersion: 1,
        employerId: "9",
        autoWatch: false,
        manualRefreshRequestedAt: OBSERVED_AT,
      })],
      pages: [chatIndexObservation(0, 0, [], false)],
      resumesObservation: { ...(observationFor("resumes") as Extract<HhCandidateCrmObservation, { surface: "resumes" }>), resumes: [resume] },
      resumeHistoryObservation: {
        schemaVersion: 2,
        observationName: "candidate_crm_observed",
        status: "ready",
        completeness: "complete",
        observedAt: freshObservedAt,
        url: resume.historyUrl!,
        diagnostics: [],
        surface: "resume_history",
        resumeHash: resume.resumeHash,
        resumeTitle: resume.title,
        newViews: 3,
        totalViews: 4,
        page: 0,
        pageCount: 1,
        nextPageUrl: null,
        days: [{ date: freshObservedAt, dateLabel: "сегодня", views: [{ employerId: "9", employerName: "Компания", employerUrl: "https://hh.ru/employer/9", count: 3, time: null, times: [], timeRaw: null }] }],
      },
      employerVacanciesObservation: {
        ...observationForEmployerVacancies("9"),
        completeness: "partial",
        availabilityState: "unknown",
        diagnostics: ["employer_vacancies_empty_state_unproven"],
      },
    });

    expect(result.summary).toMatchObject({ status: "completed", errors: [] });
    expect((result.summary as Omit<CandidateCrmRunSummary, "changedEntities"> | null)?.sourceOutcomes).toEqual(expect.arrayContaining([
      expect.objectContaining({ surface: "resume_history", status: "partial", diagnostics: ["resume_history_count_mismatch"] }),
      expect.objectContaining({ surface: "employer_vacancies", status: "partial", diagnostics: ["employer_vacancies_empty_state_unproven"] }),
    ]));
  });

  it("reactivates returned chats and rotates stale quiet conversation detail", async () => {
    const existing = [
      entity("hh-1", "chat_summary", "hh-1:chat_summary:1", { chatId: "1", lastMessageAt: "2020-01-01T00:00:00.000Z", activeOnProvider: false }),
      entity("hh-1", "conversation", "hh-1:conversation:1", { chatId: "1", activeOnProvider: false }),
      entity("hh-1", "chat_summary", "hh-1:chat_summary:2", { chatId: "2", lastMessageAt: "2020-01-01T00:00:00.000Z", activeOnProvider: true }),
      entity("hh-1", "conversation", "hh-1:conversation:2", { chatId: "2", activeOnProvider: true }),
    ];

    const result = await runChatCollectionScenario({ existing, pages: [chatIndexObservation(0, 2, [indexedChat("1"), indexedChat("2")], false)] });

    expect(result.summary).toMatchObject({ status: "completed", errors: [] });
    expect(result.chatIds).toEqual(["1", "2"]);
    expect(result.includeAllHistoryByChat).toEqual({ "1": true, "2": true });
    expect(result.entities.filter((candidate) => candidate.entityType === "conversation").map((candidate) => candidate.payload)).toEqual(expect.arrayContaining([
      expect.objectContaining({ chatId: "1", activeOnProvider: true }),
      expect.objectContaining({ chatId: "2", activeOnProvider: true }),
    ]));
  });

  it("preserves unobserved conversation groups while accepting explicit false and empty values", async () => {
    const existing = [
      entity("hh-1", "chat_summary", "hh-1:chat_summary:1", { chatId: "1", lastMessageAt: "2020-01-01T00:00:00.000Z", activeOnProvider: true }),
      entity("hh-1", "conversation", "hh-1:conversation:1", {
        chatId: "1", activeOnProvider: true, pinned: true, writeAllowed: true, writeDisabledReasons: ["old"], enabledOperations: ["old"],
        historyComplete: true,
        participants: [{ participantId: "7" }], resourceSnapshots: [{ kind: "VACANCY", resourceId: "1", attributes: { title: "old" } }],
      }),
    ];

    const result = await runChatCollectionScenario({
      existing,
      pages: [chatIndexObservation(0, 1, [{ ...indexedChat("1"), lastMessageAt: OBSERVED_AT }], false)],
      chatObservation: (chatId) => ({
        ...completeChatObservation(chatId),
        fieldPresence: { pinned: true, enabledOperations: true, writeAllowed: false, writeDisabledReasons: false, participants: false, resourceSnapshots: false, historyComplete: false },
        pinned: false,
        enabledOperations: [],
        writeAllowed: null,
        writeDisabledReasons: [],
        participants: [],
        resourceSnapshots: [],
        historyComplete: false,
      }),
    });

    expect(result.includeAllHistoryByChat).toEqual({ "1": true });
    expect(result.entities.find((candidate) => candidate.entityKey === "hh-1:conversation:1")?.payload).toMatchObject({
      pinned: false,
      enabledOperations: [],
      writeAllowed: true,
      writeDisabledReasons: ["old"],
      participants: [{ participantId: "7" }],
      resourceSnapshots: [{ kind: "VACANCY", resourceId: "1", attributes: { title: "old" } }],
      historyComplete: true,
    });
  });

  it("reopens an incomplete legacy chat as one exhaustive first-sync read", async () => {
    const existing = [
      entity("hh-1", "chat_summary", "hh-1:chat_summary:1", { chatId: "1", lastMessageAt: "2020-01-01T00:00:00.000Z", activeOnProvider: true }),
      entity("hh-1", "conversation", "hh-1:conversation:1", { chatId: "1", activeOnProvider: true, historyComplete: false }),
      entity("hh-1", "message", "hh-1:message:1:10", { chatId: "1", messageId: "10", createdAt: "2020-01-01T00:00:00.000Z" }),
      entity("hh-1", "message", "hh-1:message:1:20", { chatId: "1", messageId: "20", createdAt: "2020-01-02T00:00:00.000Z" }),
    ];

    const result = await runChatCollectionScenario({
      existing,
      pages: [chatIndexObservation(0, 1, [indexedChat("1")], false)],
      chatObservation: (chatId, request) => ({ ...completeChatObservation(chatId), historyComplete: request.includeAllHistory }),
    });

    expect(result.historyRequestsByChat["1"]).toEqual([{ includeAllHistory: true }]);
    expect(result.entities.find((candidate) => candidate.entityKey === "hh-1:conversation:1")?.payload.historyComplete).toBe(true);
  });

  it("opens an unread chat even when its indexed timestamp was already stored", async () => {
    const existing = [
      entity("hh-1", "chat_summary", "hh-1:chat_summary:1", { chatId: "1", lastMessageAt: OBSERVED_AT, unreadCount: 1, activeOnProvider: true }),
      entity("hh-1", "conversation", "hh-1:conversation:1", { chatId: "1", activeOnProvider: true, historyComplete: true }),
    ];
    const unread = { ...indexedChat("1"), lastMessageAt: OBSERVED_AT, unreadCount: 1 };

    const result = await runChatCollectionScenario({
      existing,
      pages: [chatIndexObservation(0, 1, [unread], false)],
      chatObservation: (chatId) => {
        const observed = observationFor("chat");
        if (observed.surface !== "chat") throw new Error("chat observation mismatch");
        return {
          ...completeChatObservation(chatId),
          unreadCount: 0,
          messages: [{ ...observed.messages[0]!, chatId, messageId: "4" }],
        };
      },
    });

    expect(result.markAsReadByChat).toEqual({ "1": true });
    expect([...result.entities].reverse().find((candidate) => candidate.entityKey === "hh-1:chat_summary:1")?.payload.unreadCount).toBe(0);
    expect(result.entities.some((candidate) => candidate.entityKey === "hh-1:message:1:4")).toBe(true);
    expect(result.runBridge.mock.calls.some((call) => (call[2].payload as { surface: string }).surface === "chat" && call[1] === "https://hh.ru/chat/1")).toBe(true);
  });

  it("merges sparse complete negotiation observations fieldwise without losing durable joins or capabilities", async () => {
    const sparse = observationFor("negotiations");
    if (sparse.surface !== "negotiations") throw new Error("negotiations observation mismatch");
    const previous = entity("hh-1", "negotiation", "hh-1:negotiation:123", {
      negotiationTopicId: "topic-123",
      vacancyId: "123",
      vacancyTitle: "Role",
      vacancyUrl: "https://hh.ru/vacancy/123",
      employerId: "9",
      employerName: "Acme",
      employerUrl: "https://hh.ru/employer/9",
      chatId: "42",
      resumeId: "5",
      availableTransitions: ["INTERVIEW"],
      hasChat: true,
      hasNewMessages: true,
      actionsAvailable: ["negotiations-delete"],
    });
    const item = {
      ...sparse.items[0]!,
      fieldPresence: {
        negotiationTopicId: false,
        employerId: false,
        employerName: false,
        employerUrl: false,
        chatId: false,
        resumeId: false,
        availableTransitions: false,
        hasChat: false,
        hasNewMessages: true,
        actionsAvailable: true,
      },
      negotiationTopicId: null,
      employerId: null,
      employerName: null,
      employerUrl: null,
      chatId: null,
      resumeId: null,
      availableTransitions: [],
      hasChat: false,
      hasNewMessages: false,
      actionsAvailable: [],
    };

    const result = await runChatCollectionScenario({
      existing: [previous],
      pages: [chatIndexObservation(0, 0, [], false)],
      negotiationObservation: { ...sparse, items: [item] },
    });

    expect(result.entities.find((candidate) => candidate.entityKey === previous.entityKey)?.payload).toMatchObject({
      negotiationTopicId: "topic-123",
      employerId: "9",
      employerName: "Acme",
      employerUrl: "https://hh.ru/employer/9",
      chatId: "42",
      resumeId: "5",
      availableTransitions: ["INTERVIEW"],
      hasChat: true,
      hasNewMessages: false,
      actionsAvailable: [],
    });
  });

  it("keeps an unrecoverable deletion quarantined without aborting startup recovery", async () => {
    const spaceId = "11111111-1111-4111-8111-111111111111";
    const pending = new Map([[spaceId, OBSERVED_AT]]);
    const deleteAccountSpace = vi.fn(async () => undefined);
    const onError = vi.fn();
    const store = {
      readEntities: vi.fn(async () => []),
      beginAccountSpaceDeletion: vi.fn(async () => undefined),
      readPendingAccountSpaceDeletions: vi.fn(async () => [...pending].map(([id, requestedAt]) => ({ spaceId: id, requestedAt }))),
      completeAccountSpaceDeletion: vi.fn(async (id: string) => { pending.delete(id); }),
      deleteAccountSpace,
      flush: vi.fn(async () => undefined),
    } as unknown as CandidateCrmStore;
    const browser = {
      operationalRoster: () => ({ hhSpaceIds: [spaceId], deepseekSpaceIds: [] }),
      spaces: () => [{ id: spaceId, kind: "hh", label: "Deleting HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
      cancelPageAgentJobs: vi.fn(async () => undefined),
    } as unknown as BrowserHost;
    const coordinator = createCandidateCrmCoordinator(browser, store, undefined, onError);
    const removeBrowserData = vi.fn(async () => { throw new Error("disk_busy"); });

    await expect(coordinator.recoverAccountSpaceDeletions(removeBrowserData)).resolves.toEqual([{ spaceId, errorCode: "disk_busy" }]);

    expect(pending.size).toBe(1);
    expect(deleteAccountSpace).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledOnce();
    coordinator.dispose();
  });
});

function bridgeResult(observation: HhCandidateCrmObservation) {
  return { status: "succeeded", adapterCommandResult: { kind: "success", observation } } as never;
}

function entity(accountSpaceId: string, entityType: CandidateCrmEntityInput["entityType"], entityKey: string, payload: Record<string, unknown>): CandidateCrmEntityInput {
  return { accountSpaceId, entityType, entityKey, payload: entityType === "autopilot_settings" && payload.enabled === true && payload.mode === undefined ? { ...payload, mode: "automatic" } : payload, observedAt: OBSERVED_AT };
}

function indexedChat(chatId: string): Extract<HhCandidateCrmObservation, { surface: "chat_index" }>["chats"][number] {
  return { chatId, conversationType: "NEGOTIATION", currentParticipantId: "7", title: `Chat ${chatId}`, subtitle: null, unreadCount: 0, lastMessageAt: "2020-01-01T00:00:00.000Z", lastMessageText: null, vacancyId: null, resumeId: null, negotiationTopicId: null, hasAutomationSignal: false };
}

function chatIndexObservation(page: number, total: number, chats: Extract<HhCandidateCrmObservation, { surface: "chat_index" }>["chats"], hasNextPage: boolean): Extract<HhCandidateCrmObservation, { surface: "chat_index" }> {
  return { schemaVersion: 2, observationName: "candidate_crm_observed", status: "ready", completeness: "complete", observedAt: OBSERVED_AT, url: "https://hh.ru/applicant/profile/me", diagnostics: [], surface: "chat_index", page, pageCount: hasNextPage ? page + 2 : page + 1, total, hasNextPage, chats };
}

function completeChatObservation(chatId: string): Extract<HhCandidateCrmObservation, { surface: "chat" }> {
  const observation = observationFor("chat");
  if (observation.surface !== "chat") throw new Error("chat observation mismatch");
  return { ...observation, chatId, vacancyId: null, resumeId: null, negotiationTopicId: null, applicantState: null, ownerEmployerId: null, ownerEmployerState: null, unreadCount: 0, messages: [] };
}

async function runChatCollectionScenario(input: {
  existing: CandidateCrmEntityInput[];
  pages: Array<Extract<HhCandidateCrmObservation, { surface: "chat_index" }>>;
  chatObservation?: (chatId: string, request: { includeAllHistory: boolean; historyBeforeMessageId?: string; markAsRead?: boolean }) => Extract<HhCandidateCrmObservation, { surface: "chat" }>;
  negotiationObservation?: Extract<HhCandidateCrmObservation, { surface: "negotiations" }>;
  employerVacanciesObservation?: Extract<HhCandidateCrmObservation, { surface: "employer_vacancies" }>;
  resumesObservation?: Extract<HhCandidateCrmObservation, { surface: "resumes" }>;
  resumeHistoryObservation?: Extract<HhCandidateCrmObservation, { surface: "resume_history" }>;
  runs?: number;
  reasons?: CandidateCrmRunReason[];
  runAt?: string[];
  restartBetweenRuns?: boolean;
}) {
  let entities: CandidateCrmEntityInput[] = [];
  let summaryValue: Omit<CandidateCrmRunSummary, "changedEntities"> | null = null;
  let durable = [...input.existing];
  let collectionActive = false;
  let collectionMessageReads = 0;
  const summaries: Array<Omit<CandidateCrmRunSummary, "changedEntities">> = [];
  const readEntities = vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"]) => {
    if (collectionActive && entityType === "message") collectionMessageReads += 1;
    return durable.filter((candidate) => !entityType || candidate.entityType === entityType);
  });
  const store = {
    readEntities,
    upsertEntities: vi.fn(async () => undefined),
    commitRun: vi.fn(async (committed: CandidateCrmEntityInput[], summary: Omit<CandidateCrmRunSummary, "changedEntities">) => {
      collectionActive = false;
      entities = committed;
      summaryValue = summary;
      summaries.push(summary);
      durable = [...new Map([...durable, ...committed].map((candidate) => [candidate.entityKey, candidate])).values()];
      return { ...summary, changedEntities: committed.length };
    }),
    writeProgress: vi.fn(async (progress: { stage?: string }) => {
      if (progress.stage === "starting") collectionActive = true;
    }),
    flush: vi.fn(async () => undefined),
    bindHhSubject: vi.fn(async () => "unchanged"),
  } as unknown as CandidateCrmStore;
  const chatIds: string[] = [];
  const chatIdsByRun: string[][] = [];
  const surfacesByRun: string[][] = [];
  let activeRun = 0;
  const includeAllHistoryByChat: Record<string, boolean> = {};
  const markAsReadByChat: Record<string, boolean> = {};
  const historyRequestsByChat: Record<string, Array<{ includeAllHistory: boolean; historyBeforeMessageId?: string; markAsRead?: boolean }>> = {};
  const runBridge = vi.fn(async (_kind, _url, envelope: BridgeJobEnvelope, _ownerKey?: string) => {
    const payload = envelope.payload as { surface: string; page?: number; chatId?: string; includeAllHistory?: boolean; historyBeforeMessageId?: string; markAsRead?: boolean };
    (surfacesByRun[activeRun] ??= []).push(payload.surface);
    if (payload.surface === "profile") return bridgeResult({ ...observationFor("profile"), status: "ready" });
    if (payload.surface === "resumes") return bridgeResult(input.resumesObservation ?? observationFor("resumes"));
    if (payload.surface === "resume_history") return bridgeResult(input.resumeHistoryObservation ?? (() => { throw new Error("unexpected resume history"); })());
    if (payload.surface === "negotiations") {
      const observation = observationFor("negotiations");
      if (observation.surface !== "negotiations") throw new Error("negotiations observation mismatch");
      return bridgeResult(input.negotiationObservation ?? { ...observation, items: [] });
    }
    if (payload.surface === "chat_index") {
      const page = input.pages[payload.page ?? 0]!;
      return bridgeResult({
        ...page,
        chats: page.chats.map((chat) => markAsReadByChat[chat.chatId] ? { ...chat, unreadCount: 0 } : chat),
      });
    }
    if (payload.surface === "chat") {
      const chatId = String(payload.chatId);
      if (!chatIds.includes(chatId)) chatIds.push(chatId);
      const currentRunChatIds = (chatIdsByRun[activeRun] ??= []);
      if (!currentRunChatIds.includes(chatId)) currentRunChatIds.push(chatId);
      includeAllHistoryByChat[chatId] = payload.includeAllHistory === true;
      if (payload.markAsRead === true) markAsReadByChat[chatId] = true;
      const request = {
        includeAllHistory: payload.includeAllHistory === true,
        ...(payload.historyBeforeMessageId ? { historyBeforeMessageId: payload.historyBeforeMessageId } : {}),
        ...(payload.markAsRead === true ? { markAsRead: true } : {}),
      };
      (historyRequestsByChat[chatId] ??= []).push(request);
      return bridgeResult(input.chatObservation?.(chatId, request) ?? completeChatObservation(chatId));
    }
    if (payload.surface === "employer") return bridgeResult({ ...observationForEmployer(), employerId: String((envelope.payload as { employerId?: string }).employerId ?? "unknown") });
    if (payload.surface === "employer_vacancies") return bridgeResult(input.employerVacanciesObservation ?? observationForEmployerVacancies(String((envelope.payload as { employerId?: string }).employerId ?? "unknown")));
    throw new Error(`unexpected surface ${payload.surface}`);
  });
  const browser = {
    operationalRoster: () => ({ hhSpaceIds: ["hh-1"], deepseekSpaceIds: [] }),
    spaces: () => [{ id: "hh-1", kind: "hh", label: "HH", createdAt: OBSERVED_AT, lastUsedAt: OBSERVED_AT }],
    runBridge,
    cancelPageAgentJobs: vi.fn(async () => undefined),
    hhSubjectKey: vi.fn(async () => HH_SUBJECT),
  } as unknown as BrowserHost;
  let coordinator = createCandidateCrmCoordinator(browser, store);
  const runCount = input.reasons?.length ?? input.runs ?? 1;
  for (let run = 0; run < runCount; run += 1) {
    if (run > 0 && input.restartBetweenRuns) {
      coordinator.dispose();
      coordinator = createCandidateCrmCoordinator(browser, store);
    }
    activeRun = run;
    if (input.runAt?.[run]) vi.setSystemTime(input.runAt[run]!);
    await coordinator.runNow(input.reasons?.[run] ?? (run === 0 ? "manual" : "scheduled"));
  }
  coordinator.dispose();
  return { entities, summary: summaryValue, summaries, chatIds, chatIdsByRun, surfacesByRun, includeAllHistoryByChat, markAsReadByChat, historyRequestsByChat, runBridge, readEntities, collectionMessageReads };
}

function observationForEmployer(): Extract<HhCandidateCrmObservation, { surface: "employer" }> {
  return { schemaVersion: 2, observationName: "candidate_crm_observed", status: "ready", completeness: "complete", observedAt: OBSERVED_AT, url: "https://hh.ru/employer/9", diagnostics: [], surface: "employer", employerId: "9", name: "Acme", descriptionText: "", detailsText: "", siteUrl: null, logoUrl: null, address: null, industries: null, category: null, rating: null, reviewCount: null, recommendation: null, vacancyCount: 0, badges: [] };
}

function observationForEmployerVacancies(employerId: string): Extract<HhCandidateCrmObservation, { surface: "employer_vacancies" }> {
  return { schemaVersion: 2, observationName: "candidate_crm_observed", status: "ready", completeness: "empty_confirmed", observedAt: OBSERVED_AT, url: `https://hh.ru/employer/${employerId}/vacancies`, diagnostics: [], surface: "employer_vacancies", employerId, availabilityState: "empty", page: 0, pageCount: 1, hasNextPage: false, vacancies: [] };
}

function candidateResume(overrides: Partial<HhResumeSummary> = {}): HhResumeSummary {
  return {
    providerPresence: "listed",
    resumeHash: "resume_hash",
    numericId: "5",
    title: "Head of Sales",
    url: "https://hh.ru/resume/resume_hash",
    historyUrl: null,
    viewsText: null,
    invitationsText: null,
    upkeepText: null,
    detailsText: null,
    detailParts: [],
    employmentTypes: [],
    desiredSalaryAmount: null,
    desiredSalaryCurrency: null,
    desiredAreaText: null,
    recommendationText: null,
    recommendationKind: null,
    suitableVacancyCount: null,
    hasRecommendations: false,
    actionsAvailable: [],
    metrics: [],
    ...overrides,
  };
}

function observationFor(surface: string): HhCandidateCrmObservation {
  const base = { schemaVersion: 2 as const, observationName: "candidate_crm_observed" as const, status: "ready" as const, completeness: "complete" as const, observedAt: OBSERVED_AT, url: "https://hh.ru/", diagnostics: [] };
  if (surface === "profile") return { ...base, surface: "profile", status: "login_required", profile: { name: null, avatarUrl: null, canChangeAvatar: false, jobSearchStatus: null, responseActivityText: null, responseStreakCount: null, residenceText: null, searchAreaText: null, contacts: [], experience: [], education: [], languages: [], vehicle: [], skillsMethods: [], artifacts: [] }, resumes: [] };
  if (surface === "resumes") return { ...base, surface: "resumes", resumes: [] };
  if (surface === "negotiations") return { ...base, surface: "negotiations", filter: "all", providerStateFilter: null, listRootFound: true, emptyStateText: null, tabs: [], page: 0, pageCount: 1, nextPageUrl: null, items: [{ negotiationTopicId: "88", vacancyId: "123", vacancyTitle: "Роль", vacancyUrl: "https://hh.ru/vacancy/123", employerId: "9", employerName: "Компания", employerUrl: "https://hh.ru/employer/9", chatId: "42", resumeId: "5", state: "viewed", providerState: "VIEWED", providerSubState: "SHOW", funnelStage: "SCREENING", initialTopicType: "RESPONSE", currentTopicType: "NEGOTIATION", topicSource: "APPLICANT", availableTransitions: [], videoInterviewState: null, applicantQuestionState: null, createdAt: OBSERVED_AT, activityAt: OBSERVED_AT, activityLabel: "сегодня", employerActivityText: null, responseRatePercent: null, hasChat: true, hasText: true, hasNewMessages: false, viewedByOpponent: true, hasResponseLetter: true, archived: false, deleted: false, responseSummary: null, actionsAvailable: [], conversationMessagesCount: 1 }] };
  if (surface === "chat_index") return { ...base, surface: "chat_index", page: 0, pageCount: 1, total: 1, hasNextPage: false, chats: [{ chatId: "42", conversationType: "NEGOTIATION", currentParticipantId: "7", title: "Диалог", subtitle: null, unreadCount: 1, lastMessageAt: OBSERVED_AT, lastMessageText: "Сообщение", vacancyId: "123", resumeId: "5", negotiationTopicId: "9", hasAutomationSignal: false }] };
  if (surface === "chat") return { ...base, surface: "chat", chatId: "42", conversationType: "NEGOTIATION", currentParticipantId: "7", vacancyId: "123", resumeId: "5", negotiationTopicId: "9", applicantState: "INTERVIEW", initialTopicType: null, currentTopicType: null, topicSource: null, availableTransitions: [], videoInterviewState: null, applicantQuestionState: null, unreadCount: 1, pinned: false, notificationEnabled: true, writeAllowed: true, writeDisabledReasons: [], enabledOperations: [], ownerViolatesRules: false, ownerEmployerId: "9", ownerEmployerState: "OPEN", lastViewedByOpponentMessageId: null, lastViewedByCurrentUserMessageId: null, onlineUntilTime: null, lastActivityTime: OBSERVED_AT, callAvailable: false, responseReminderAllowed: false, sendFileAllowed: true, missingResources: {}, resumeHashById: { "5": "resume-5" }, resourceSnapshots: [], historyComplete: true, hasAutomationParticipant: false, participants: [], negotiationTopics: [], messages: [{ messageId: "3", chatId: "42", createdAt: OBSERVED_AT, messageType: "SIMPLE", text: "Сообщение", actorKind: "recruiter", actorName: "Рекрутер", actorId: "8", automationKind: null, classificationSignal: "provider_human_participant", workflowState: null, workflowTransitionId: null, workflowTopicId: null, declinedByApplicant: null, canEdit: false, canDelete: false, onlyVisibleForMyType: false, hasContent: true, hidden: false, shouldCheckLinks: false, resourceIds: {}, structuredResources: [] }] };
  throw new Error(`unexpected surface ${surface}`);
}

function dailySummarySnapshot(): CandidateCrmSnapshot {
  return {
    schemaVersion: 1,
    generatedAt: OBSERVED_AT,
    sourceUpdatedAt: OBSERVED_AT,
    lastCollectionAt: OBSERVED_AT,
    sourceCompleteness: "complete",
    sourceErrors: [],
    lookbackDays: 14,
    freshness: "fresh",
    totals: { opportunities: 0, activeOpportunities: 0, companies: 0, conversations: 0, openActions: 0, unreadMessages: 0, evaluatedVacancies: 1 },
    actions: [],
    opportunities: [],
    companies: [],
    conversations: [],
    vacancyEvaluations: [],
  };
}

function deepSeekBridgeSuccess(observation: unknown) {
  return { status: "succeeded", frameMetadata: { tabId: 42 }, adapterCommandResult: { kind: "success", observation } };
}

function boundAiAnswer(command: Record<string, unknown>, text: string) {
  const preSubmitAssistantCount = Number(command.preSubmitAssistantCount ?? 0);
  return {
    aiTaskId: command.aiTaskId,
    operationId: command.operationId,
    stage: command.stage,
    attemptNumber: command.attemptNumber,
    text,
    answerHash: stableHash(text),
    bindingEvidence: {
      promptHash: command.promptHash,
      submittedPromptHash: command.promptHash,
      assistantAnswerIndex: preSubmitAssistantCount + 1,
      preSubmitAssistantCount,
      answerSourceMode: "fixture_bound_answer",
      stable: true,
    },
  };
}
