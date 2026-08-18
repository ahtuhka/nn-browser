export type DeepSeekSpaceRuntimeStatus = {
  state: "ready" | "login_required" | "cooldown" | "unavailable" | "quarantined";
  reason?: string;
  changedAt?: string;
  retryAt?: string;
};

export type DeepSeekSpacePoolState = {
  spaceIds: readonly string[];
  assignments: Readonly<Record<string, string>>;
  statuses: Readonly<Record<string, DeepSeekSpaceRuntimeStatus>>;
  currentSpaceId?: string;
};

export function createDeepSeekSpacePool(spaceIds: readonly string[] = []): DeepSeekSpacePoolState {
  const uniqueIds = [...new Set(spaceIds.filter(Boolean))];
  return {
    spaceIds: uniqueIds,
    assignments: {},
    statuses: Object.fromEntries(uniqueIds.map((spaceId) => [spaceId, { state: "ready" as const }])),
  };
}

export function assignDeepSeekSpace(
  pool: DeepSeekSpacePoolState,
  assignmentKey: string,
  preferredIndex: number,
  now: string = new Date().toISOString(),
): { pool: DeepSeekSpacePoolState; spaceId: string | null } {
  const assigned = pool.assignments[assignmentKey];
  if (assigned && isEligibleDeepSeekSpace(pool, assigned, now)) {
    return { pool: { ...pool, currentSpaceId: assigned }, spaceId: assigned };
  }
  const total = pool.spaceIds.length;
  for (let offset = 0; offset < total; offset += 1) {
    const spaceId = pool.spaceIds[(Math.max(0, preferredIndex) + offset) % total];
    if (!spaceId || !isEligibleDeepSeekSpace(pool, spaceId, now)) continue;
    return {
      pool: {
        ...pool,
        assignments: { ...pool.assignments, [assignmentKey]: spaceId },
        currentSpaceId: spaceId,
      },
      spaceId,
    };
  }
  return { pool: { ...pool, currentSpaceId: undefined }, spaceId: null };
}

export function quarantineDeepSeekSpace(
  pool: DeepSeekSpacePoolState,
  spaceId: string,
  reason: string,
  changedAt: string,
  state: DeepSeekSpaceRuntimeStatus["state"] = "quarantined",
  retryAt?: string,
): DeepSeekSpacePoolState {
  if (!pool.spaceIds.includes(spaceId)) return pool;
  return {
    ...pool,
    assignments: Object.fromEntries(Object.entries(pool.assignments).filter(([, assignedSpaceId]) => assignedSpaceId !== spaceId)),
    statuses: { ...pool.statuses, [spaceId]: { state, reason, changedAt, ...(retryAt ? { retryAt } : {}) } },
    currentSpaceId: pool.currentSpaceId === spaceId ? undefined : pool.currentSpaceId,
  };
}

export function eligibleDeepSeekSpaceIds(pool: DeepSeekSpacePoolState, now: string = new Date().toISOString()): string[] {
  return pool.spaceIds.filter((spaceId) => isEligibleDeepSeekSpace(pool, spaceId, now));
}

export function reconcileDeepSeekSpaceStatuses(
  pool: DeepSeekSpacePoolState,
  observed: Readonly<Record<string, DeepSeekSpaceRuntimeStatus>>,
): DeepSeekSpacePoolState {
  const statuses = Object.fromEntries(pool.spaceIds.map((spaceId) => {
    const previous = pool.statuses[spaceId];
    const next = observed[spaceId];
    const stickyQuarantine = previous?.state === "quarantined" && ["bad_answer", "answer_unbound", "provider_refusal_local"].includes(previous.reason ?? "");
    return [spaceId, stickyQuarantine ? previous : next ?? previous ?? { state: "ready" as const }];
  }));
  const eligible = new Set(pool.spaceIds.filter((spaceId) => statuses[spaceId]?.state === "ready"));
  return {
    ...pool,
    statuses,
    assignments: Object.fromEntries(Object.entries(pool.assignments).filter(([, spaceId]) => eligible.has(spaceId))),
    currentSpaceId: pool.currentSpaceId && eligible.has(pool.currentSpaceId) ? pool.currentSpaceId : undefined,
  };
}

export function activeDeepSeekSpaceId(pool: DeepSeekSpacePoolState, now: string = new Date().toISOString()): string | undefined {
  if (pool.currentSpaceId && pool.spaceIds.includes(pool.currentSpaceId) && isEligibleDeepSeekSpace(pool, pool.currentSpaceId, now)) return pool.currentSpaceId;
  return eligibleDeepSeekSpaceIds(pool, now)[0];
}

/*
  Аккаунт снова пригоден, когда он готов — или когда его остывание истекло.

  Раньше пригодным считался только `ready`, а `retryAt` записывался и не читался
  никем. Из-за этого любое непригодное состояние становилось вечным: аккаунт,
  выпавший из пула на две минуты по «Messages too frequent», не возвращался в
  него до конца сессии, и когда так выпадали все, сессия отказывалась
  продолжаться при живых аккаунтах.

  Карантин сессии (`quarantined`) остаётся липким намеренно: его ставят по
  ответу самой модели — плохой ответ, несвязанный ответ, отказ, — и время тут
  ничего не лечит. Его снимает только перезапуск сессии.
*/
function isEligibleDeepSeekSpace(pool: DeepSeekSpacePoolState, spaceId: string, now: string): boolean {
  const status = pool.statuses[spaceId];
  if (!status) return false;
  if (status.state === "ready") return true;
  if (status.state === "quarantined") return false;
  const retryAt = Date.parse(status.retryAt ?? "");
  return Number.isFinite(retryAt) && retryAt <= Date.parse(now);
}
