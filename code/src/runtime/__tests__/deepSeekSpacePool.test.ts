import { describe, expect, it } from "vitest";
import {
  activeDeepSeekSpaceId,
  assignDeepSeekSpace,
  createDeepSeekSpacePool,
  eligibleDeepSeekSpaceIds,
  quarantineDeepSeekSpace,
  reconcileDeepSeekSpaceStatuses,
} from "../deepseek-space-pool/DeepSeekSpacePool";
import { createInitialRuntimeState } from "../state/RuntimeState";
import { reduceRuntime } from "../workflow/reducer";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";

describe("DeepSeek Account Space pool", () => {
  it("applies shared account health without reviving a current-session quarantine", () => {
    let pool = createDeepSeekSpacePool(["quarantined", "cooldown", "ready"]);
    pool = quarantineDeepSeekSpace(pool, "quarantined", "bad_answer", "2026-07-12T10:00:00.000Z");
    pool = quarantineDeepSeekSpace(pool, "cooldown", "provider_blocker", "2026-07-12T10:01:00.000Z", "cooldown");

    const reconciled = reconcileDeepSeekSpaceStatuses(pool, {
      quarantined: { state: "ready", changedAt: "2026-07-12T11:00:00.000Z" },
      cooldown: { state: "ready", changedAt: "2026-07-12T11:00:00.000Z" },
      ready: { state: "login_required", reason: "login_required", changedAt: "2026-07-12T11:00:00.000Z" },
    });

    expect(reconciled.statuses.quarantined?.state).toBe("quarantined");
    expect(reconciled.statuses.cooldown?.state).toBe("ready");
    expect(reconciled.statuses.ready?.state).toBe("login_required");
    expect(eligibleDeepSeekSpaceIds(reconciled)).toEqual(["cooldown"]);
  });

  it("uses the current eligible Space for post-session work and falls back after quarantine", () => {
    let pool = assignDeepSeekSpace(createDeepSeekSpacePool(["a", "b"]), "vacancy", 1).pool;
    expect(activeDeepSeekSpaceId(pool)).toBe("b");

    pool = quarantineDeepSeekSpace(pool, "b", "renderer_gone", "2026-07-12T10:00:00.000Z", "unavailable");
    expect(activeDeepSeekSpaceId(pool)).toBe("a");

    pool = quarantineDeepSeekSpace(pool, "a", "login_gate", "2026-07-12T10:01:00.000Z", "login_required");
    expect(activeDeepSeekSpaceId(pool)).toBeUndefined();
  });

  it("does not trust a restored current Space outside the selected pool", () => {
    const pool = {
      ...createDeepSeekSpacePool(["selected"]),
      currentSpaceId: "stale",
      statuses: { selected: { state: "ready" as const }, stale: { state: "ready" as const } },
    };

    expect(activeDeepSeekSpaceId(pool)).toBe("selected");
  });

  it("assigns vacancies in stable round-robin order", () => {
    let pool = createDeepSeekSpacePool(["a", "b", "c"]);
    const first = assignDeepSeekSpace(pool, "vacancy-1", 0);
    pool = first.pool;
    const second = assignDeepSeekSpace(pool, "vacancy-2", 1);
    pool = second.pool;
    const retry = assignDeepSeekSpace(pool, "vacancy-1", 2);

    expect([first.spaceId, second.spaceId, retry.spaceId]).toEqual(["a", "b", "a"]);
    expect(retry.pool.assignments).toEqual({ "vacancy-1": "a", "vacancy-2": "b" });
  });

  it("removes a quarantined Space and reassigns only its vacancy", () => {
    let pool = createDeepSeekSpacePool(["a", "b", "c"]);
    pool = assignDeepSeekSpace(pool, "vacancy-1", 0).pool;
    pool = assignDeepSeekSpace(pool, "vacancy-2", 1).pool;
    pool = quarantineDeepSeekSpace(pool, "a", "login_gate", "2026-07-12T10:00:00.000Z", "login_required");

    const reassigned = assignDeepSeekSpace(pool, "vacancy-1", 0);
    expect(reassigned.spaceId).toBe("b");
    expect(reassigned.pool.assignments["vacancy-2"]).toBe("b");
    expect(eligibleDeepSeekSpaceIds(reassigned.pool)).toEqual(["b", "c"]);
    expect(reassigned.pool.statuses.a).toMatchObject({ state: "login_required", reason: "login_gate" });
  });

  it("reports exhaustion without inventing an assignment", () => {
    let pool = createDeepSeekSpacePool(["a"]);
    pool = quarantineDeepSeekSpace(pool, "a", "technical_error", "2026-07-12T10:00:00.000Z");
    const result = assignDeepSeekSpace(pool, "vacancy-1", 0);

    expect(result.spaceId).toBeNull();
    expect(result.pool.assignments).toEqual({});
  });

  it("persists vacancy affinity and reassigns it after a quarantine event", () => {
    let state = createInitialRuntimeState("session-pool");
    const queueFrozen = {
      eventId: "queue-frozen",
      eventSeq: 1,
      sessionId: state.sessionId,
      correlationId: state.correlationId,
      type: RUNTIME_EVENT_TYPES.hhQueueFreezeCompleted,
      occurredAt: "2026-07-12T09:59:00.000Z",
      payload: {},
    };
    state = { ...state, deepSeekSpacePool: createDeepSeekSpacePool(["a", "b"]), queueCursor: 0, queueFreeze: {} as never, events: [queueFrozen] };
    state = reduceRuntime(state, {
      eventId: "start-vacancy",
      eventSeq: 2,
      sessionId: state.sessionId,
      correlationId: state.correlationId,
      type: RUNTIME_EVENT_TYPES.hhVacancyUnitStarted,
      occurredAt: "2026-07-12T10:00:00.000Z",
      payload: { vacancyId: "vacancy-1", queueCursor: 0 },
    });
    expect(state.deepSeekSpacePool.assignments["vacancy-1"]).toBe("a");

    state = reduceRuntime(state, {
      eventId: "quarantine-a",
      eventSeq: 3,
      sessionId: state.sessionId,
      correlationId: state.correlationId,
      type: RUNTIME_EVENT_TYPES.deepSeekSpaceQuarantined,
      occurredAt: "2026-07-12T10:01:00.000Z",
      payload: { deepSeekSpaceId: "a", reason: "login_gate", status: "login_required" },
    });

    expect(state.deepSeekSpacePool.assignments["vacancy-1"]).toBe("b");
    expect(state.deepSeekSpacePool.statuses.a.state).toBe("login_required");
  });

  it("quarantines a failed post-session provider Space before the next report", () => {
    let state = createInitialRuntimeState("session-report-pool");
    state = { ...state, deepSeekSpacePool: createDeepSeekSpacePool(["a", "b"]) };

    state = reduceRuntime(state, {
      eventId: "market-failed",
      eventSeq: 1,
      sessionId: state.sessionId,
      correlationId: state.correlationId,
      type: RUNTIME_EVENT_TYPES.marketIntelligenceReportAccepted,
      occurredAt: "2026-07-12T10:00:00.000Z",
      payload: {
        report: { status: "failed", failureReason: "deepseek_document_unavailable" },
        aiAttemptRecords: [{
          aiAttemptId: "attempt-market",
          aiTaskId: "market",
          sessionId: state.sessionId,
          deepSeekSpaceId: "a",
          stage: "market_final_market_analysis",
          attemptNumber: 1,
          status: "provider_health_observed",
          providerHealthStatus: "provider_unavailable",
          validatorOutcome: { accepted: false, reason: "deepseek_document_unavailable" },
          createdAt: "2026-07-12T10:00:00.000Z",
          updatedAt: "2026-07-12T10:00:00.000Z",
          evidenceRefs: [],
        }],
      },
    });

    expect(state.deepSeekSpacePool.statuses.a).toMatchObject({ state: "unavailable", reason: "deepseek_document_unavailable" });
    expect(activeDeepSeekSpaceId(state.deepSeekSpacePool)).toBe("b");
  });

  /*
    Полевой прогон 03.08.2026: аккаунты выпадали из пула по временным сбоям
    страницы и не возвращались, потому что `retryAt` записывался и не читался.
    Когда выпали все, сессия отказалась продолжаться при живых аккаунтах.
  */
  it("takes a cooled-down account back once its retry time has passed", () => {
    const pool = quarantineDeepSeekSpace(
      createDeepSeekSpacePool(["a", "b"]),
      "a",
      "provider_rate_limited_too_frequent",
      "2026-08-03T10:00:00.000Z",
      "cooldown",
      "2026-08-03T10:02:00.000Z",
    );

    expect(eligibleDeepSeekSpaceIds(pool, "2026-08-03T10:01:59.000Z")).toEqual(["b"]);
    expect(eligibleDeepSeekSpaceIds(pool, "2026-08-03T10:02:00.000Z")).toEqual(["a", "b"]);
  });

  it("revives the last account instead of leaving the pool empty", () => {
    const pool = quarantineDeepSeekSpace(
      createDeepSeekSpacePool(["only"]),
      "only",
      "composer_unavailable",
      "2026-08-03T10:00:00.000Z",
      "unavailable",
      "2026-08-03T10:02:00.000Z",
    );

    expect(eligibleDeepSeekSpaceIds(pool, "2026-08-03T10:01:00.000Z")).toEqual([]);
    expect(eligibleDeepSeekSpaceIds(pool, "2026-08-03T10:03:00.000Z")).toEqual(["only"]);
    expect(activeDeepSeekSpaceId(pool, "2026-08-03T10:03:00.000Z")).toBe("only");
  });

  it("never revives a session quarantine or a login gate by waiting", () => {
    let pool = createDeepSeekSpacePool(["answer", "login"]);
    pool = quarantineDeepSeekSpace(pool, "answer", "bad_answer", "2026-08-03T10:00:00.000Z");
    pool = quarantineDeepSeekSpace(pool, "login", "login_gate", "2026-08-03T10:00:00.000Z", "login_required");

    /* Даже спустя сутки: плохой ответ модели и разлогин временем не лечатся. */
    expect(eligibleDeepSeekSpaceIds(pool, "2026-08-04T10:00:00.000Z")).toEqual([]);
  });

  it("assigns work to an account whose cooldown expired", () => {
    const pool = quarantineDeepSeekSpace(
      createDeepSeekSpacePool(["a"]),
      "a",
      "provider_rate_limited_too_frequent",
      "2026-08-03T10:00:00.000Z",
      "cooldown",
      "2026-08-03T10:02:00.000Z",
    );

    expect(assignDeepSeekSpace(pool, "vacancy-1", 0, "2026-08-03T10:01:00.000Z").spaceId).toBeNull();
    expect(assignDeepSeekSpace(pool, "vacancy-1", 0, "2026-08-03T10:02:30.000Z").spaceId).toBe("a");
  });
});
