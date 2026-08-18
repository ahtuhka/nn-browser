import { describe, expect, it } from "vitest";
import type { VacancyRef } from "../../domain/vacancy/VacancyRef";
import { createDeepSeekSpacePool } from "../deepseek-space-pool/DeepSeekSpacePool";
import { createMemoryRuntimeSessionStore } from "../storage/RuntimeSessionStore";
import { createInitialRuntimeState, type RuntimeState } from "../state/RuntimeState";
import { pauseSession } from "../commands/pauseSession";
import { createFakeAiProviderPort } from "../../testing/fakes/fakeAiProviderPort";
import { createFakeHhPort } from "../../testing/fakes/fakeHhPort";
import { setCapabilityFlag } from "../capability/capabilityFlags";
import { buildJournalProjection } from "../journal/buildJournalProjection";
import { buildRuntimeTruthProjection } from "../truth/buildRuntimeTruthProjection";
import { buildRuntimeTruthTiming } from "../truth/buildRuntimeTruthTimingSections";
import { createRuntimeOrchestrator } from "../orchestrator/RuntimeOrchestrator";
import type { RuntimeTraceRecord } from "../workflow/executeEffect";
import { markParkingConditionVerifiedClear } from "../parking/ParkingResumeLedger";
import { runParkingResumeCheck } from "../orchestrator/parkingResumeRunner";
import { testFitContract } from "../__tests__/fitContractTestFixture";
import { WAKE_REASON_ID_MAP } from "../contracts/wakeReasons";
import {
  initializeTurboRuntime,
  prepareTurboAssignments,
  runTurboStep,
  runTurboUntilIdle,
  selectTurboLaneWork,
  turboQueueInProgress,
  type TurboRuntimeState,
} from "./TurboRuntime";

describe("turbo runtime", () => {
  it("gives every ready DeepSeek account one distinct vacancy", () => {
    const prepared = prepareTurboAssignments(turboReadyState([vacancy("v1"), vacancy("v2"), vacancy("v3")]), NOW);

    expect(prepared.turboRuntime?.lanes.map((lane) => [lane.deepSeekSpaceId, lane.vacancyId])).toEqual([
      ["deepseek_1", "v1"],
      ["deepseek_2", "v2"],
    ]);
    expect(new Set(prepared.turboRuntime?.lanes.map((lane) => lane.vacancyId)).size).toBe(2);
    expect(prepared.turboRuntime?.lanes.every((lane) => lane.runtime?.sessionSnapshot?.fitContract?.contractRev === 1)).toBe(true);
    expect(prepared.turboRuntime?.lanes[0]?.runtime?.sessionSnapshot?.fitContract).not.toBe(prepared.sessionSnapshot?.fitContract);
  });

  it("has no three-account cap", () => {
    const accountIds = ["deepseek_1", "deepseek_2", "deepseek_3", "deepseek_4", "deepseek_5"];
    const prepared = prepareTurboAssignments(turboReadyState(accountIds.map((_, index) => vacancy(`v${index + 1}`)), accountIds), NOW);

    expect(prepared.turboRuntime?.lanes.map((lane) => lane.deepSeekSpaceId)).toEqual(accountIds);
    expect(new Set(prepared.turboRuntime?.lanes.map((lane) => lane.vacancyId)).size).toBe(5);
  });

  it("keeps shared session history out of every standard Turbo lane", () => {
    const base = withQueueFreezeEvents(turboReadyState([vacancy("v1"), vacancy("v2")]));
    const noisy: RuntimeState = {
      ...base,
      events: [
        ...base.events,
        ...Array.from({ length: 100 }, (_, index) => ({
          eventId: `OLD_${index}`,
          eventSeq: base.events.length + index + 1,
          sessionId: base.sessionId,
          correlationId: base.correlationId,
          type: "OLD_VACANCY_EVENT",
          occurredAt: NOW,
          payload: { vacancyId: `old-${index}` },
        })),
      ],
      aiAttemptRecords: Array.from({ length: 100 }, (_, index) => ({
        aiAttemptId: `attempt-old-${index}`,
        aiTaskId: `task-old-${index}`,
        sessionId: base.sessionId,
        vacancyId: `old-${index}`,
        deepSeekSpaceId: "deepseek_1",
        stage: "stage1_route_fit_capsule" as const,
        attemptNumber: 1,
        status: "accepted" as const,
        createdAt: NOW,
        updatedAt: NOW,
        evidenceRefs: [],
      })),
    };

    const prepared = prepareTurboAssignments(noisy, NOW);

    for (const lane of prepared.turboRuntime?.lanes ?? []) {
      expect(lane.runtime?.queue).toHaveLength(1);
      expect(lane.runtime?.queueFreeze?.queue).toHaveLength(1);
      expect(lane.runtime?.events.some((event) => event.type === "OLD_VACANCY_EVENT")).toBe(false);
      expect(lane.runtime?.aiAttemptRecords.every((record) => record.vacancyId === lane.vacancyId)).toBe(true);
    }
  });

  it("preserves unchanged Turbo lane references", () => {
    const first = prepareTurboAssignments(withQueueFreezeEvents(turboReadyState([vacancy("v1"), vacancy("v2")])), NOW);
    const second = prepareTurboAssignments(first, NOW);

    expect(second.turboRuntime).toBe(first.turboRuntime);
    expect(second.turboRuntime?.lanes).toBe(first.turboRuntime?.lanes);
  });

  it("lets the first free lane take the next vacancy without disturbing a busy lane", () => {
    const first = prepareTurboAssignments(turboReadyState([vacancy("v1"), vacancy("v2"), vacancy("v3")]), NOW);
    const turbo = first.turboRuntime as TurboRuntimeState;
    const freed = {
      ...first,
      hhVacancyTerminals: [terminal("v1")],
      turboRuntime: {
        ...turbo,
        lanes: turbo.lanes.map((lane, index) => index === 0
          ? { ...lane, status: "idle" as const, vacancyId: undefined, queueIndex: undefined, runtime: undefined }
          : lane),
      },
    };

    const prepared = prepareTurboAssignments(freed, NOW);

    expect(prepared.turboRuntime?.lanes[0]?.vacancyId).toBe("v3");
    expect(prepared.turboRuntime?.lanes[1]?.vacancyId).toBe("v2");
  });

  it("recovers a crash after terminal commit by freeing that lane before any extra effect", () => {
    const assigned = prepareTurboAssignments(turboReadyState([vacancy("v1"), vacancy("v2"), vacancy("v3")]), NOW);
    const recovered = prepareTurboAssignments({ ...assigned, hhVacancyTerminals: [terminal("v1")] }, NOW);

    expect(recovered.turboRuntime?.lanes[0]).toMatchObject({ status: "running", vacancyId: "v3", queueIndex: 2 });
    expect(recovered.turboRuntime?.lanes[1]).toMatchObject({ status: "running", vacancyId: "v2", queueIndex: 1 });
  });

  it("does not start a shared-letter duplicate before its representative artifact exists", () => {
    const representative = vacancy("rep", { duplicatePolicyRole: "representative", duplicateGroupId: "group_1" });
    const member = vacancy("member", {
      duplicatePolicyRole: "shared_letter_member",
      duplicateGroupId: "group_1",
      duplicateRepresentativeVacancyId: "rep",
    });
    const independent = vacancy("independent");

    const prepared = prepareTurboAssignments(turboReadyState([representative, member, independent]), NOW);

    expect(prepared.turboRuntime?.lanes.map((lane) => lane.vacancyId)).toEqual(["rep", "independent"]);
  });

  it("terminalizes dependent duplicates instead of deadlocking when their representative needs no letter", () => {
    const representative = vacancy("rep", { duplicatePolicyRole: "representative", duplicateGroupId: "group_1" });
    const member = vacancy("member", { duplicatePolicyRole: "shared_letter_member", duplicateGroupId: "group_1", duplicateRepresentativeVacancyId: "rep" });
    const state = turboReadyState([representative, member]);
    const prepared = prepareTurboAssignments({
      ...state,
      hhVacancyTerminals: [{ ...terminal("rep"), terminalKind: "route_bad", reasonCode: "route_bad", route: "ROUTE_BAD" }],
    }, NOW);

    expect(prepared.hhVacancyTerminals).toEqual(expect.arrayContaining([
      expect.objectContaining({ vacancyId: "member", terminalKind: "route_bad", reasonCode: "shared_duplicate_representative_has_no_reusable_letter" }),
    ]));
    expect(prepared.turboRuntime?.lanes.every((lane) => lane.vacancyId === undefined)).toBe(true);
  });

  it("runs every safe lane concurrently but admits only one HH mutation lane", () => {
    const parent = turboReadyState([vacancy("v1"), vacancy("v2"), vacancy("v3")]);
    const turbo = initializeTurboRuntime(parent, NOW);
    const laneRuntime = (vacancyId: string, effectState: "ai" | "respond") => ({
      ...parent,
      queue: [vacancy(vacancyId)],
      activeVacancyUnit: { vacancyId, queueCursor: 0, startedAt: NOW },
      currentVacancy: {
        vacancyId,
        sourceId: "source",
        url: `https://hh.ru/vacancy/${vacancyId}`,
        title: vacancyId,
        descriptionText: "description",
        observedAt: NOW,
      },
      stage1: effectState === "respond" ? { route: "ROUTE_GOOD" as const, fitCapsule: { role: "role", diagnostic: "diagnostic", match: "match", mismatch: "none" } } : undefined,
      stage2PlanningText: effectState === "respond" ? "plan" : undefined,
      coverLetterText: effectState === "respond" ? "letter" : undefined,
      responseAttemptState: effectState === "respond" ? "needs_preflight" as const : undefined,
      plannedActions: effectState === "respond" ? [{
        actionId: `action_${vacancyId}`,
        type: "planned_hh_response_action" as const,
        vacancyId,
        selectedResumeId: "resume_1",
        coverLetterText: "letter",
        submitAllowed: true,
        createdAt: NOW,
      }] : [],
    });
    const state: RuntimeState = {
      ...parent,
      turboRuntime: {
        ...turbo,
        lanes: [
          { ...turbo.lanes[0]!, status: "running", vacancyId: "v1", queueIndex: 0, runtime: laneRuntime("v1", "ai"), committedEventCount: parent.events.length },
          { ...turbo.lanes[1]!, status: "running", vacancyId: "v2", queueIndex: 1, runtime: laneRuntime("v2", "respond"), committedEventCount: parent.events.length },
          { laneId: "turbo_lane_deepseek_3", deepSeekSpaceId: "deepseek_3", status: "running", vacancyId: "v3", queueIndex: 2, runtime: laneRuntime("v3", "respond"), committedEventCount: parent.events.length },
        ],
      },
    };

    const work = selectTurboLaneWork(state);

    expect(work.filter((item) => item.requiresResponseMutationLease)).toHaveLength(1);
    expect(work.some((item) => item.laneId === "turbo_lane_deepseek_1")).toBe(true);
    expect(work).toHaveLength(2);
  });

  it("serializes shared HH reads without crossing lane identity", async () => {
    let activeReads = 0;
    let maximumActiveReads = 0;
    const baseHh = createFakeHhPort();
    const hh = {
      ...baseHh,
      async scrapeVacancy(command: Parameters<typeof baseHh.scrapeVacancy>[0]) {
        activeReads += 1;
        maximumActiveReads = Math.max(maximumActiveReads, activeReads);
        await new Promise((resolve) => setTimeout(resolve, 10));
        const result = await baseHh.scrapeVacancy(command);
        activeReads -= 1;
        return result;
      },
    };
    const store = createMemoryRuntimeSessionStore();
    const seeded = withAiCapability(withQueueFreezeEvents(turboReadyState([vacancy("v1"), vacancy("v2")])));
    await store.writeSession(seeded);

    const started = await runTurboStep(seeded, { hh, ai: createFakeAiProviderPort() }, store);
    const firstScraped = await runTurboStep(started, { hh, ai: createFakeAiProviderPort() }, store);
    const bothScraped = await runTurboStep(firstScraped, { hh, ai: createFakeAiProviderPort() }, store);

    expect(maximumActiveReads).toBe(1);
    expect(bothScraped.turboRuntime?.lanes.map((lane) => [lane.vacancyId, lane.runtime?.currentVacancy?.vacancyId])).toEqual([
      ["v1", "v1"],
      ["v2", "v2"],
    ]);
    expect(new Set(bothScraped.durableUnits.map((unit) => unit.durableUnitId)).size).toBe(bothScraped.durableUnits.length);
  });

  it("binds parallel DeepSeek answers to the vacancy and account that requested them", async () => {
    let activeAi = 0;
    let maximumActiveAi = 0;
    const commands: Array<{ aiTaskId: string; deepSeekSpaceId?: string }> = [];
    const baseAi = createFakeAiProviderPort();
    const ai = {
      ...baseAi,
      async runStage(command: Parameters<typeof baseAi.runStage>[0]) {
        commands.push({ aiTaskId: command.aiTaskId, deepSeekSpaceId: command.deepSeekSpaceId });
        activeAi += 1;
        maximumActiveAi = Math.max(maximumActiveAi, activeAi);
        await new Promise((resolve) => setTimeout(resolve, 10));
        const result = await baseAi.runStage(command);
        activeAi -= 1;
        return result;
      },
    };
    const store = createMemoryRuntimeSessionStore();
    const seeded = withAiCapability(withQueueFreezeEvents(turboReadyState([vacancy("v1"), vacancy("v2")])));
    await store.writeSession(seeded);

    const started = await runTurboStep(seeded, { hh: createFakeHhPort(), ai }, store);
    const firstScraped = await runTurboStep(started, { hh: createFakeHhPort(), ai }, store);
    const bothScraped = await runTurboStep(firstScraped, { hh: createFakeHhPort(), ai }, store);
    const analyzed = await runTurboStep(bothScraped, { hh: createFakeHhPort(), ai }, store);

    expect(maximumActiveAi).toBe(2);
    expect(commands.length).toBeGreaterThanOrEqual(2);
    expect(commands).toEqual(expect.arrayContaining([
      expect.objectContaining({ aiTaskId: expect.stringContaining("_v1_deepseek_1_"), deepSeekSpaceId: "deepseek_1" }),
      expect.objectContaining({ aiTaskId: expect.stringContaining("_v2_deepseek_2_"), deepSeekSpaceId: "deepseek_2" }),
    ]));
    expect(analyzed.turboRuntime?.lanes.map((lane) => [lane.vacancyId, lane.runtime?.stage1?.route])).toEqual([
      ["v1", "ROUTE_GOOD"],
      ["v2", "ROUTE_GOOD"],
    ]);
    const truth = buildRuntimeTruthProjection(analyzed, NOW);
    expect(truth.counters).toMatchObject({ vacanciesProcessed: 2 });
    expect(truth.analytics).toMatchObject({ currentAiEligibleIndex: 2, completedAiProcessingCount: 2, remainingAiEligibleCount: 0, routeGoodCount: 2 });
  });

  it("finishes a process-only queue with free-cashier rotation and no crossed AI ownership", async () => {
    const store = createMemoryRuntimeSessionStore();
    const base = turboReadyState([vacancy("v1"), vacancy("v2"), vacancy("v3")]);
    const seeded = withAiCapability(withQueueFreezeEvents({
      ...base,
      mode: "collect_plus_process",
      sessionSnapshot: { ...base.sessionSnapshot!, mode: "collect_plus_process" },
    }));
    await store.writeSession(seeded);
    const orchestrator = createRuntimeOrchestrator({ hh: createFakeHhPort(), ai: createFakeAiProviderPort() }, store);

    let state = seeded;
    for (let step = 0; step < 20 && state.hhVacancyTerminals.length < state.queue.length; step += 1) {
      state = await orchestrator.step(state);
    }

    expect(state.hhVacancyTerminals.map((record) => record.vacancyId).sort()).toEqual(["v1", "v2", "v3"]);
    expect(state.hhVacancyTerminals.every((record) => Boolean(record.coverLetterText?.trim()))).toBe(true);
    const stage1ByVacancy = new Map(state.aiAttemptRecords
      .filter((record) => record.stage === "stage1_route_fit_capsule" && record.status === "accepted")
      .map((record) => [record.vacancyId, record.deepSeekSpaceId]));
    expect(stage1ByVacancy).toEqual(new Map([
      ["v1", "deepseek_1"],
      ["v2", "deepseek_2"],
      ["v3", "deepseek_1"],
    ]));
    expect(buildRuntimeTruthProjection(state, NOW).counters.vacanciesProcessed).toBe(3);
  });

  it("hands the next vacancy to a free lane while another DeepSeek lane is still busy", async () => {
    let releaseSlowLane!: () => void;
    let reportSlowLaneStarted!: () => void;
    let reportThirdVacancyStarted!: () => void;
    const slowLaneRelease = new Promise<void>((resolve) => { releaseSlowLane = resolve; });
    const slowLaneStarted = new Promise<void>((resolve) => { reportSlowLaneStarted = resolve; });
    const thirdVacancyStarted = new Promise<void>((resolve) => { reportThirdVacancyStarted = resolve; });
    const baseAi = createFakeAiProviderPort();
    const ai = {
      ...baseAi,
      async runStage(command: Parameters<typeof baseAi.runStage>[0]) {
        if (command.aiTaskId.includes("_v3_")) reportThirdVacancyStarted();
        if (command.stage === "stage1_route_fit_capsule" && command.aiTaskId.includes("_v2_")) {
          reportSlowLaneStarted();
          await slowLaneRelease;
        }
        return baseAi.runStage(command);
      },
    };
    const store = createMemoryRuntimeSessionStore();
    const runtimeTrace: RuntimeTraceRecord[] = [];
    const base = turboReadyState([vacancy("v1"), vacancy("v2"), vacancy("v3")]);
    const seeded = withAiCapability(withQueueFreezeEvents({
      ...base,
      mode: "collect_plus_process",
      sessionSnapshot: { ...base.sessionSnapshot!, mode: "collect_plus_process" },
    }));
    await store.writeSession(seeded);
    const orchestrator = createRuntimeOrchestrator({ hh: createFakeHhPort(), ai, runtimeTrace: (record) => runtimeTrace.push(record) }, store);
    const run = orchestrator.runUntilIdle(seeded);

    await slowLaneStarted;
    const thirdStartedBeforeSlowLaneFinished = await Promise.race([
      thirdVacancyStarted.then(() => true),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), 500)),
    ]);
    releaseSlowLane();
    const finished = await run;

    expect(thirdStartedBeforeSlowLaneFinished).toBe(true);
    expect(finished.hhVacancyTerminals.map((record) => record.vacancyId).sort()).toEqual(["v1", "v2", "v3"]);
    expect(runtimeTrace.findIndex((record) => record.event === "turbo_lane_effect_started" && record.vacancyId === "v3" && record.effectType === "DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE"))
      .toBeLessThan(runtimeTrace.findIndex((record) => record.event === "turbo_lane_effect_finished" && record.vacancyId === "v2" && record.effectType === "DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE"));
    expect(runtimeTrace.at(0)?.event).toBe("turbo_scheduler_started");
    expect(runtimeTrace.at(-1)?.event).toBe("turbo_scheduler_stopped");
  });

  it("parks a destroyed read-only renderer locally while another lane keeps moving", async () => {
    let releaseSlowAi!: () => void;
    const slowAiRelease = new Promise<void>((resolve) => { releaseSlowAi = resolve; });
    const fallbackRelease = setTimeout(releaseSlowAi, 200);
    const baseAi = createFakeAiProviderPort();
    const ai = {
      ...baseAi,
      async runStage(command: Parameters<typeof baseAi.runStage>[0]) {
        if (command.aiTaskId.includes("_v1_")) await slowAiRelease;
        return baseAi.runStage(command);
      },
    };
    const baseHh = createFakeHhPort();
    const hh = {
      ...baseHh,
      async scrapeVacancy(command: Parameters<typeof baseHh.scrapeVacancy>[0]) {
        if (command.vacancy.vacancyId === "v2") throw new Error("page_agent_web_contents_destroyed");
        return baseHh.scrapeVacancy(command);
      },
    };
    const store = createMemoryRuntimeSessionStore();
    const runtimeTrace: RuntimeTraceRecord[] = [];
    const cancellations: Array<{ sessionId: string; controlEpoch: number }> = [];
    const seeded = withAiCapability(withQueueFreezeEvents(turboReadyState([vacancy("v1"), vacancy("v2")])));
    await store.writeSession(seeded);
    const started = await runTurboStep(seeded, { hh: baseHh, ai: baseAi }, store);
    const firstScraped = await runTurboStep(started, { hh: baseHh, ai: baseAi }, store);

    const finished = await runTurboUntilIdle(firstScraped, {
      hh,
      ai,
      runtimeTrace: (record) => runtimeTrace.push(record),
      cancelInFlight: async (input) => {
        cancellations.push(input);
        releaseSlowAi();
      },
    }, store, 2);
    clearTimeout(fallbackRelease);

    expect(finished.sessionState).toBe("processing");
    expect(cancellations).toEqual([]);
    expect(runtimeTrace.find((record) => record.vacancyId === "v2" && record.reasonCode === "adapter_retry_delay"))
      .toMatchObject({ event: "turbo_lane_effect_finished", outcome: "rejected" });
    expect(runtimeTrace.at(-1)).toMatchObject({ event: "turbo_scheduler_stopped", inFlightLaneCount: 0 });
  });

  it("observes an external pause fence without waiting for a stuck DeepSeek lane", async () => {
    let reportAiStarted!: () => void;
    let releaseAi!: () => void;
    const aiStarted = new Promise<void>((resolve) => { reportAiStarted = resolve; });
    const aiRelease = new Promise<void>((resolve) => { releaseAi = resolve; });
    const baseAi = createFakeAiProviderPort();
    const ai = {
      ...baseAi,
      async runStage(command: Parameters<typeof baseAi.runStage>[0]) {
        reportAiStarted();
        await aiRelease;
        return baseAi.runStage(command);
      },
    };
    const store = createMemoryRuntimeSessionStore();
    const runtimeTrace: RuntimeTraceRecord[] = [];
    const seeded = withAiCapability(withQueueFreezeEvents(turboReadyState([vacancy("v1")], ["deepseek_1"])));
    await store.writeSession(seeded);
    const scraped = await runTurboStep(seeded, { hh: createFakeHhPort(), ai: baseAi }, store);
    let reportCancelled!: () => void;
    const cancelled = new Promise<void>((resolve) => { reportCancelled = resolve; });
    const run = runTurboUntilIdle(scraped, {
      hh: createFakeHhPort(),
      ai,
      runtimeTrace: (record) => runtimeTrace.push(record),
      cancelInFlight: async () => {
        reportCancelled();
        releaseAi();
      },
    }, store);
    await aiStarted;
    const running = (await store.readSession(seeded.sessionId))!;
    await store.writeSession(pauseSession(running, {
      commandId: "pause_session",
      commandInstanceId: "pause_stuck_turbo",
      sessionId: running.sessionId,
      issuedAt: NOW,
      payload: { reason: "test_pause" },
    }));

    const cancelledPromptly = await Promise.race([
      cancelled.then(() => true),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), 750)),
    ]);
    if (!cancelledPromptly) releaseAi();
    const paused = await run;

    expect(cancelledPromptly).toBe(true);
    expect(paused).toMatchObject({ sessionState: "paused_by_user", controlEpoch: 1 });
    expect(runtimeTrace.at(-1)).toMatchObject({ event: "turbo_scheduler_stopped", reasonCode: "turbo_control_fence:paused_by_user" });
  });

  it("does not release the shared HH lease when an unrelated AI lane finishes", async () => {
    let releaseSecondRead!: () => void;
    let reportSecondReadStarted!: () => void;
    const secondReadRelease = new Promise<void>((resolve) => { releaseSecondRead = resolve; });
    const secondReadStarted = new Promise<void>((resolve) => { reportSecondReadStarted = resolve; });
    let activeHhReads = 0;
    let maximumActiveHhReads = 0;
    const baseHh = createFakeHhPort();
    const hh = {
      ...baseHh,
      async scrapeVacancy(command: Parameters<typeof baseHh.scrapeVacancy>[0]) {
        activeHhReads += 1;
        maximumActiveHhReads = Math.max(maximumActiveHhReads, activeHhReads);
        if (command.vacancy.vacancyId === "v2") {
          reportSecondReadStarted();
          await secondReadRelease;
        }
        const result = await baseHh.scrapeVacancy(command);
        activeHhReads -= 1;
        return result;
      },
    };
    const store = createMemoryRuntimeSessionStore();
    const base = turboReadyState([vacancy("v1"), vacancy("v2"), vacancy("v3")]);
    const seeded = withAiCapability(withQueueFreezeEvents({
      ...base,
      mode: "collect_plus_process",
      sessionSnapshot: { ...base.sessionSnapshot!, mode: "collect_plus_process" },
    }));
    await store.writeSession(seeded);

    const run = createRuntimeOrchestrator({ hh, ai: createFakeAiProviderPort() }, store).runUntilIdle(seeded);
    await secondReadStarted;
    let inFlightState = (await store.readSession(seeded.sessionId))!;
    for (let attempt = 0; attempt < 100 && !inFlightState.turboRuntime?.lanes[0]?.runtime?.stage1; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlightState = (await store.readSession(seeded.sessionId))!;
    }
    releaseSecondRead();
    const finished = await run;

    expect(maximumActiveHhReads).toBe(1);
    expect(inFlightState.turboRuntime?.mutationLease).toMatchObject({ vacancyId: "v2", effectType: "HH_SCRAPE_VACANCY" });
    expect(finished.hhVacancyTerminals).toHaveLength(3);
  });

  it("finishes the parent session after the last turbo vacancy without inventing a next vacancy", async () => {
    const store = createMemoryRuntimeSessionStore();
    const terminalCommitCounts: number[] = [];
    const base = turboReadyState([vacancy("v1")]);
    const seeded = withAiCapability(withQueueFreezeEvents({
      ...base,
      mode: "collect_plus_process",
      sessionSnapshot: { ...base.sessionSnapshot!, mode: "collect_plus_process" },
    }));
    await store.writeSession(seeded);

    const finished = await createRuntimeOrchestrator(
      { hh: createFakeHhPort(), ai: createFakeAiProviderPort() },
      store,
      { onTerminalParentCommit: (state) => terminalCommitCounts.push(state.hhVacancyTerminals.length) },
    ).runUntilIdle(seeded);

    expect(finished.sessionState).toBe("done");
    expect(terminalCommitCounts).toEqual([1]);
    expect(finished.events.some((event) => event.type === "RUNTIME_BLOCKED" && event.payload.reason === "next_vacancy_before_current_terminal")).toBe(false);
  });

  it("estimates turbo time in waves of healthy lanes and refuses to guess with zero capacity", () => {
    const base = turboReadyState([vacancy("v0"), vacancy("v1"), vacancy("v2"), vacancy("v3"), vacancy("v4")]);
    const prepared = prepareTurboAssignments({
      ...base,
      events: [{ eventId: "start", eventSeq: 1, sessionId: base.sessionId, correlationId: base.correlationId, type: "VACANCY_UNIT_STARTED", occurredAt: "2026-07-19T12:00:00.000Z", payload: { vacancyId: "v0" } }],
      hhVacancyTerminals: [{ ...terminal("v0"), recordedAt: "2026-07-19T12:01:00.000Z" }],
    }, NOW);

    expect(buildRuntimeTruthTiming(prepared)).toMatchObject({ completedVacancyCount: 1, averageVacancyMs: 60_000, estimatedRemainingMs: 120_000 });
    const noCapacity: RuntimeState = {
      ...prepared,
      turboRuntime: { ...prepared.turboRuntime!, lanes: prepared.turboRuntime!.lanes.map((lane) => ({ ...lane, status: "disabled", vacancyId: undefined, queueIndex: undefined, runtime: undefined })) },
    };
    expect(buildRuntimeTruthTiming(noCapacity).estimatedRemainingMs).toBeUndefined();
  });

  it("pauses one rate-limited DeepSeek lane and preserves the rest of the stream", async () => {
    const baseAi = createFakeAiProviderPort();
    const ai = {
      ...baseAi,
      async runStage(command: Parameters<typeof baseAi.runStage>[0]) {
        if (command.deepSeekSpaceId !== "deepseek_1") return baseAi.runStage(command);
        return {
          kind: "retryable_infrastructure_error" as const,
          reason: "provider_rate_limited_too_frequent",
          diagnostics: {
            operationId: command.operationId,
            commandId: command.commandId,
            confidence: "high" as const,
            attemptNumber: command.attemptNumber,
            evidenceRefs: ["provider_rate_limited_too_frequent"],
          },
        };
      },
    };
    const store = createMemoryRuntimeSessionStore();
    const seeded = withAiCapability(withQueueFreezeEvents(turboReadyState([vacancy("v1"), vacancy("v2"), vacancy("v3")])));
    await store.writeSession(seeded);

    const started = await runTurboStep(seeded, { hh: createFakeHhPort(), ai }, store);
    const scraped = await runTurboStep(started, { hh: createFakeHhPort(), ai }, store);
    const analyzed = await runTurboStep(scraped, { hh: createFakeHhPort(), ai }, store);

    expect(analyzed.sessionState).toBe("processing");
    expect(analyzed.hhVacancyTerminals.some((record) => record.vacancyId === "v1")).toBe(false);
    expect(analyzed.turboRuntime?.lanes[0]).toMatchObject({
      deepSeekSpaceId: "deepseek_1",
      status: "running",
      vacancyId: "v1",
      runtime: {
        parkingResumeLedger: {
          records: [expect.objectContaining({
            kind: "adapter_retry_delay",
            resumeAfter: expect.any(String),
            diagnostics: expect.objectContaining({ reason: "provider_rate_limited_too_frequent" }),
          })],
        },
      },
    });
    expect(analyzed.turboRuntime?.lanes[1]).toMatchObject({ deepSeekSpaceId: "deepseek_2", status: "running", vacancyId: "v2" });
    expect(analyzed.parkingResumeLedger.records).toHaveLength(0);

    const resumeAfter = analyzed.turboRuntime?.lanes[0]?.runtime?.parkingResumeLedger.records.at(-1)?.resumeAfter;
    const resumed = prepareTurboAssignments(analyzed, new Date(Date.parse(resumeAfter!) + 1).toISOString());
    expect(selectTurboLaneWork(resumed)).toEqual(expect.arrayContaining([
      expect.objectContaining({ laneId: "turbo_lane_deepseek_1", effect: { type: "DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE" } }),
    ]));
  });

  it("drops only the timed-out vacancy and immediately reuses that DeepSeek lane", async () => {
    const baseAi = createFakeAiProviderPort();
    let timedOutAttempts = 0;
    const ai = {
      ...baseAi,
      async runStage(command: Parameters<typeof baseAi.runStage>[0]) {
        if (command.deepSeekSpaceId !== "deepseek_1") return baseAi.runStage(command);
        timedOutAttempts += 1;
        return {
          kind: "retryable_infrastructure_error" as const,
          reason: "page_agent_timeout",
          diagnostics: {
            operationId: command.operationId,
            commandId: command.commandId,
            confidence: "high" as const,
            attemptNumber: command.attemptNumber,
            evidenceRefs: ["page_agent_timeout"],
          },
        };
      },
    };
    const store = createMemoryRuntimeSessionStore();
    const seeded = withAiCapability(withQueueFreezeEvents(turboReadyState([vacancy("v1"), vacancy("v2"), vacancy("v3")])));
    await store.writeSession(seeded);

    const started = await runTurboStep(seeded, { hh: createFakeHhPort(), ai }, store);
    const scraped = await runTurboStep(started, { hh: createFakeHhPort(), ai }, store);
    const analyzed = await runTurboStep(scraped, { hh: createFakeHhPort(), ai }, store);

    expect(timedOutAttempts).toBe(3);
    expect(analyzed.sessionState).toBe("processing");
    expect(analyzed.hhVacancyTerminals).toEqual(expect.arrayContaining([
      expect.objectContaining({ vacancyId: "v1", terminalKind: "local_error_before_submit", reasonCode: "page_agent_timeout" }),
    ]));
    expect(analyzed.events.some((event) => event.type === "RUNTIME_BLOCKED" && event.payload.reason === "page_agent_timeout")).toBe(false);
    expect(analyzed.turboRuntime?.lanes[0]).toMatchObject({ deepSeekSpaceId: "deepseek_1", status: "running", vacancyId: "v3" });
    expect(analyzed.turboRuntime?.lanes[1]).toMatchObject({ deepSeekSpaceId: "deepseek_2", status: "running", vacancyId: "v2" });
  });

  it("keeps the mutation lease from safety check through the authoritative ledger result", async () => {
    const store = createMemoryRuntimeSessionStore();
    const seeded = withAiCapability(withQueueFreezeEvents(turboReadyState([vacancy("v1"), vacancy("v2")])));
    await store.writeSession(seeded);
    const started = await runTurboStep(seeded, { hh: createFakeHhPort(), ai: createFakeAiProviderPort() }, store);
    const firstScraped = await runTurboStep(started, { hh: createFakeHhPort(), ai: createFakeAiProviderPort() }, store);
    const bothScraped = await runTurboStep(firstScraped, { hh: createFakeHhPort(), ai: createFakeAiProviderPort() }, store);
    const turbo = bothScraped.turboRuntime!;
    const lanes = turbo.lanes.map((lane) => {
      const runtime = lane.runtime!;
      const vacancyId = lane.vacancyId!;
      return {
        ...lane,
        runtime: {
          ...runtime,
          stage1: { route: "ROUTE_GOOD" as const },
          stage2PlanningText: "plan",
          coverLetterText: "letter",
          plannedActions: [{ actionId: `action_${vacancyId}`, type: "planned_hh_response_action" as const, vacancyId, coverLetterText: "letter", submitAllowed: true, createdAt: NOW }],
          responseAttemptState: "needs_preflight" as const,
          currentNativeTest: { vacancyId, responseUrl: `https://hh.ru/applicant/vacancy_response?vacancyId=${vacancyId}`, status: "absent" as const, attemptCount: 0 },
        },
      };
    });
    const ready: RuntimeState = { ...bothScraped, turboRuntime: { ...turbo, lanes } };
    const releaseCountBefore = ready.events.filter((event) => event.type === "TURBO_MUTATION_LEASE_RELEASED").length;
    await store.writeSession(ready);

    const checked = await runTurboStep(ready, { hh: createFakeHhPort(), ai: createFakeAiProviderPort() }, store);
    const leasedLaneId = checked.turboRuntime?.mutationLease?.laneId;

    expect(leasedLaneId).toBeTruthy();
    expect(checked.events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: "TURBO_MUTATION_LEASE_ACQUIRED",
        payload: expect.objectContaining({ turboLaneId: leasedLaneId, vacancyId: expect.any(String), turboQueueCursor: expect.any(Number) }),
      }),
    ]));
    expect(checked.events.filter((event) => event.type === "TURBO_MUTATION_LEASE_RELEASED")).toHaveLength(releaseCountBefore);
    expect(checked.turboRuntime?.lanes.find((lane) => lane.laneId === leasedLaneId)?.runtime?.responseAttemptState).toBe("preflight_blocked");
    const next = selectTurboLaneWork(checked);
    expect(next.filter((item) => item.requiresResponseMutationLease)).toEqual([
      expect.objectContaining({ laneId: leasedLaneId, effect: { type: "COMMIT_RESPONSE_LEDGER" } }),
    ]);

    const committed = await runTurboStep(checked, { hh: createFakeHhPort(), ai: createFakeAiProviderPort() }, store);
    const release = committed.events.find((event) => event.type === "TURBO_MUTATION_LEASE_RELEASED"
      && event.payload.turboLaneId === leasedLaneId
      && event.payload.effectType === "CHECK_RESPONSE_SAFETY");
    expect(committed.turboRuntime?.mutationLease).toBeUndefined();
    expect(release?.payload).toMatchObject({ turboLaneId: leasedLaneId, effectType: "CHECK_RESPONSE_SAFETY" });
    expect(buildJournalProjection(committed)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: "TURBO_MUTATION_LEASE_ACQUIRED",
        scope: "vacancy",
        title: "Турбо-шлюз HH занят",
        params: expect.objectContaining({ turboLaneId: leasedLaneId, turboQueueCursor: expect.any(Number) }),
      }),
      expect.objectContaining({ kind: "TURBO_MUTATION_LEASE_RELEASED", title: "Турбо-шлюз HH свободен" }),
    ]));
  });

  it("never lends the HH mutation surface to another lane while a recovered lease is stale", () => {
    const prepared = prepareTurboAssignments(turboReadyState([vacancy("v1"), vacancy("v2")]), NOW);
    const turbo = prepared.turboRuntime!;
    const protectedLane = turbo.lanes[0]!;
    const waitingLane = turbo.lanes[1]!;
    const waitingRuntime = waitingLane.runtime!;
    const vacancyId = waitingLane.vacancyId!;
    const state: RuntimeState = {
      ...prepared,
      turboRuntime: {
        ...turbo,
        mutationLease: { laneId: protectedLane.laneId, vacancyId: protectedLane.vacancyId, effectType: "CHECK_RESPONSE_SAFETY", acquiredAt: NOW },
        lanes: turbo.lanes.map((lane) => lane.laneId === waitingLane.laneId ? {
          ...lane,
          runtime: {
            ...waitingRuntime,
            activeVacancyUnit: { vacancyId, queueCursor: waitingLane.queueIndex ?? 0, startedAt: NOW },
            currentVacancy: { vacancyId, sourceId: "source", url: `https://hh.ru/vacancy/${vacancyId}`, observedAt: NOW, title: "Vacancy", company: "Company", descriptionText: "Description" },
            stage1: { route: "ROUTE_GOOD" },
            stage2PlanningText: "plan",
            coverLetterText: "letter",
            plannedActions: [{ actionId: `action_${vacancyId}`, type: "planned_hh_response_action", vacancyId, coverLetterText: "letter", submitAllowed: true, createdAt: NOW }],
            responseAttemptState: "needs_preflight",
            currentNativeTest: { vacancyId, responseUrl: `https://hh.ru/applicant/vacancy_response?vacancyId=${vacancyId}`, status: "absent", attemptCount: 0 },
          },
        } : lane),
      },
    };

    const selected = selectTurboLaneWork(state);

    expect(selected).toEqual([expect.objectContaining({ laneId: protectedLane.laneId, requiresResponseMutationLease: false })]);
    expect(selected.some((item) => item.laneId === waitingLane.laneId)).toBe(false);
  });

  it("releases a crashed mutation lease when its terminal vacancy is replaced", async () => {
    const prepared = prepareTurboAssignments(turboReadyState([vacancy("v1"), vacancy("v2")], ["deepseek_1"]), NOW);
    const turbo = prepared.turboRuntime!;
    const lane = turbo.lanes[0]!;
    const crashed: RuntimeState = {
      ...prepared,
      hhVacancyTerminals: [terminal("v1")],
      turboRuntime: {
        ...turbo,
        mutationLease: {
          laneId: lane.laneId,
          vacancyId: "v1",
          effectType: "CHECK_RESPONSE_SAFETY",
          acquiredAt: NOW,
        },
      },
    };

    const recovered = prepareTurboAssignments(crashed, "2026-07-19T12:00:01.000Z");

    expect(recovered.turboRuntime?.mutationLease).toBeUndefined();
    expect(recovered.turboRuntime?.lanes[0]).toMatchObject({ status: "running", vacancyId: "v2" });
    expect(selectTurboLaneWork(recovered)).toEqual([
      expect.objectContaining({ laneId: lane.laneId, effect: { type: "START_HH_VACANCY_UNIT" } }),
    ]);

    const store = createMemoryRuntimeSessionStore();
    const runtimeTrace: RuntimeTraceRecord[] = [];
    await store.writeSession(crashed);
    await runTurboUntilIdle(crashed, {
      hh: createFakeHhPort(),
      ai: createFakeAiProviderPort(),
      runtimeTrace: (record) => runtimeTrace.push(record),
    }, store, 1);

    expect(runtimeTrace).toEqual(expect.arrayContaining([
      expect.objectContaining({ event: "turbo_lane_effect_started", vacancyId: "v2", effectType: "START_HH_VACANCY_UNIT" }),
    ]));
    expect(runtimeTrace.some((record) => record.event === "turbo_scheduler_stopped" && record.reasonCode === "turbo_no_runnable_work")).toBe(false);
  });

  it("keeps the parent alive when every DeepSeek lane is temporarily rate limited", async () => {
    const baseAi = createFakeAiProviderPort();
    const ai = {
      ...baseAi,
      async runStage(command: Parameters<typeof baseAi.runStage>[0]) {
        return {
          kind: "retryable_infrastructure_error" as const,
          reason: "provider_rate_limited_too_frequent",
          diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" as const, attemptNumber: command.attemptNumber },
        };
      },
    };
    const store = createMemoryRuntimeSessionStore();
    const seeded = withAiCapability(withQueueFreezeEvents(turboReadyState([vacancy("v1"), vacancy("v2"), vacancy("v3")])));
    await store.writeSession(seeded);

    const started = await runTurboStep(seeded, { hh: createFakeHhPort(), ai }, store);
    const firstScraped = await runTurboStep(started, { hh: createFakeHhPort(), ai }, store);
    const firstFailed = await runTurboStep(firstScraped, { hh: createFakeHhPort(), ai }, store);
    const waiting = await runTurboStep(firstFailed, { hh: createFakeHhPort(), ai }, store);

    expect(waiting.sessionState).toBe("processing");
    expect(waiting.hhVacancyTerminals).toHaveLength(0);
    expect(waiting.parkingResumeLedger.records).toHaveLength(0);
    expect(waiting.turboRuntime?.lanes.every((lane) =>
      lane.status === "running"
      && lane.runtime?.parkingResumeLedger.records.at(-1)?.kind === "adapter_retry_delay"
      && lane.runtime.parkingResumeLedger.records.at(-1)?.diagnostics.reason === "provider_rate_limited_too_frequent"
    )).toBe(true);

    let writes = 0;
    const traced: RuntimeTraceRecord[] = [];
    const observedStore = {
      ...store,
      async writeSession(state: RuntimeState) {
        writes += 1;
        await store.writeSession(state);
      },
    };
    const unchanged = await createRuntimeOrchestrator(
      { hh: createFakeHhPort(), ai, runtimeTrace: (record) => traced.push(record) },
      observedStore,
    ).wake(waiting, WAKE_REASON_ID_MAP.adapterRetryDelay);

    expect(unchanged).toBe(waiting);
    expect(writes).toBe(0);
    expect(traced).toEqual([]);
  });

  it("rejects vacancy reads that return after a parent pause fence", async () => {
    let releaseReads!: () => void;
    let startedReads = 0;
    let readStarted!: () => void;
    const readsStarted = new Promise<void>((resolve) => { readStarted = resolve });
    const release = new Promise<void>((resolve) => { releaseReads = resolve });
    const baseHh = createFakeHhPort();
    const hh = {
      ...baseHh,
      async scrapeVacancy(command: Parameters<typeof baseHh.scrapeVacancy>[0]) {
        startedReads += 1;
        if (startedReads === 1) readStarted();
        await release;
        return baseHh.scrapeVacancy(command);
      },
    };
    const store = createMemoryRuntimeSessionStore();
    const seeded = withQueueFreezeEvents(turboReadyState([vacancy("v1"), vacancy("v2")]));
    await store.writeSession(seeded);
    const started = await runTurboStep(seeded, { hh, ai: createFakeAiProviderPort() }, store);

    const inFlight = runTurboStep(started, { hh, ai: createFakeAiProviderPort() }, store);
    await readsStarted;
    const parent = (await store.readSession(seeded.sessionId))!;
    await store.writeSession(pauseSession(parent, {
      commandId: "pause_session",
      commandInstanceId: "pause_turbo",
      sessionId: parent.sessionId,
      issuedAt: new Date().toISOString(),
      payload: { reason: "test_pause" },
    }));
    releaseReads();
    const paused = await inFlight;

    expect(paused.sessionState).toBe("paused_by_user");
    expect(paused.controlEpoch).toBe(1);
    expect(paused.turboRuntime?.lanes.every((lane) => !lane.runtime?.currentVacancy)).toBe(true);
    expect(paused.hhVacancyTerminals).toHaveLength(0);
  });

  it("turns an HH captcha in one lane into a global fence for every lane", async () => {
    const baseHh = createFakeHhPort();
    const hh = {
      ...baseHh,
      async scrapeVacancy(command: Parameters<typeof baseHh.scrapeVacancy>[0]) {
        const result = await baseHh.scrapeVacancy(command);
        if (result.kind !== "success") return result;
        if (command.vacancy.vacancyId === "v1") return { ...result, observation: { ...result.observation, observationName: "global_captcha_candidate" as const } };
        await new Promise((resolve) => setTimeout(resolve, 20));
        return result;
      },
    };
    const store = createMemoryRuntimeSessionStore();
    const seeded = withQueueFreezeEvents(turboReadyState([vacancy("v1"), vacancy("v2")]));
    await store.writeSession(seeded);
    const started = await runTurboStep(seeded, { hh, ai: createFakeAiProviderPort() }, store);

    const fenced = await runTurboStep(started, { hh, ai: createFakeAiProviderPort() }, store);

    expect(fenced.sessionState).toBe("hh_blocked");
    expect(fenced.controlEpoch).toBe(1);
    expect(fenced.parkingResumeLedger.records.at(-1)).toMatchObject({ kind: "hh_blocked", diagnostics: { reason: "hh_captcha" } });
    expect(fenced.turboRuntime?.lanes.every((lane) => !lane.runtime?.currentVacancy)).toBe(true);
    expect(turboQueueInProgress(fenced)).toBe(false);

    const parking = fenced.parkingResumeLedger.records.at(-1)!;
    const verified = { ...fenced, parkingResumeLedger: markParkingConditionVerifiedClear(fenced.parkingResumeLedger, parking.parkingResumeRecordId, "2026-07-19T12:01:00.000Z") };
    const parentResumed = runParkingResumeCheck(verified, parking.wakeReasonId, "2026-07-19T12:01:00.000Z");
    const recovered = prepareTurboAssignments(parentResumed, "2026-07-19T12:01:00.000Z");
    expect(recovered.turboRuntime?.lanes.some((lane) => lane.runtime && !lane.runtime.parkingResumeLedger.records.some((record) => !record.resumedAt))).toBe(true);
  });
});

const NOW = "2026-07-19T12:00:00.000Z";

function turboReadyState(queue: VacancyRef[], deepSeekSpaceIds: string[] = ["deepseek_1", "deepseek_2"]): RuntimeState {
  const state = createInitialRuntimeState("session_turbo", NOW);
  const pool = createDeepSeekSpacePool(deepSeekSpaceIds);
  return {
    ...state,
    mode: "collect_plus_process_plus_respond",
    sessionState: "processing",
    externalAiConsentAccepted: true,
    candidateProfileContextAccepted: true,
    sessionSnapshot: {
      sessionSnapshotId: "snapshot_turbo",
      sessionId: state.sessionId,
      mode: "collect_plus_process_plus_respond",
      sessionPlan: { planId: "plan_turbo", name: "Turbo", launchKind: "planned_sources", sources: [], createdAt: NOW, updatedAt: NOW, validationSummary: {}, sourceStats: {} },
      deepSeekSpaceIds: pool.spaceIds as string[],
      fitContract: testFitContract(),
      turboModeEnabled: true,
      createdAt: NOW,
      sourceOfTruthEventSeq: 1,
      aiDataTransferConsentAccepted: true,
      finalSelectedSettingsPreviewAccepted: true,
    },
    sourceBatch: { sourceBatchId: "source_batch_turbo", sources: [], createdAt: NOW },
    queue,
    queueFreeze: { queueFreezeId: "freeze_turbo", sourceBatchId: null, frozenAt: NOW, frozen: true, queue, excludedCandidates: [], sourceStats: [], sourceAttributionRefsByVacancyId: [], duplicateGroups: [], priorVacancyWork: [] },
    deepSeekSpacePool: pool,
  };
}

function vacancy(vacancyId: string, extra: Partial<VacancyRef> = {}): VacancyRef {
  return { vacancyId, sourceId: "source", sourceAttributionKey: "source", url: `https://hh.ru/vacancy/${vacancyId}`, ...extra };
}

function terminal(vacancyId: string) {
  return {
    terminalRecordId: `terminal_${vacancyId}`,
    sessionId: "session_turbo",
    vacancyId,
    terminalKind: "letter_ready" as const,
    reasonCode: "letter_ready",
    recordedAt: NOW,
    evidenceRefs: [],
  };
}

function withQueueFreezeEvents(state: RuntimeState): RuntimeState {
  const types = ["SESSION_STARTED", "HH_SOURCE_COLLECTION_COMPLETED", "QUEUE_FREEZE_STARTED", "QUEUE_FREEZE_COMPLETED"];
  return {
    ...state,
    events: types.map((type, index) => ({
      eventId: `${type}_${index + 1}`,
      eventSeq: index + 1,
      sessionId: state.sessionId,
      correlationId: state.correlationId,
      type,
      occurredAt: NOW,
      payload: type === "QUEUE_FREEZE_COMPLETED" ? { snapshot: state.queueFreeze } : {},
    })),
  };
}

function withAiCapability(state: RuntimeState): RuntimeState {
  return {
    ...state,
    capabilityFlags: setCapabilityFlag(state.capabilityFlags, "cap.ai_processing.enabled", true, "ready_for_ai_processing", NOW, ["acceptance:turbo_ai"]),
  };
}
