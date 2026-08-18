import type { HhResponseSubmissionHistory } from "./HhResponseSubmissionHistory";

export type HhResponseRolling24hLimitCheck = { allowed: boolean; limit: number; used: number; remaining: number; windowStartedAt: string; nextEligibleAt: string | null };

const ROLLING_24H_MS = 24 * 60 * 60 * 1000;

export function checkHhResponseDailyLimit(history: HhResponseSubmissionHistory, nowIso: string, limit: number): HhResponseRolling24hLimitCheck {
  const now = Date.parse(nowIso);
  const validNow = Number.isFinite(now);
  const windowStart = now - ROLLING_24H_MS;
  const active = history.records
    .map((record) => Date.parse(record.effectiveAt))
    .filter((at) => !validNow || !Number.isFinite(at) || (at >= windowStart && at <= now));
  const allowed = active.length < limit;
  const expirationsNeeded = Math.floor(active.length - limit) + 1;
  const expiringAt = allowed || !validNow || expirationsNeeded < 1
    ? undefined
    : active.filter(Number.isFinite).sort((a, b) => a - b)[expirationsNeeded - 1];
  return {
    allowed, limit, used: active.length, remaining: Math.max(0, limit - active.length),
    windowStartedAt: validNow ? new Date(windowStart).toISOString() : nowIso,
    nextEligibleAt: expiringAt === undefined ? null : new Date(expiringAt + ROLLING_24H_MS + 1).toISOString(),
  };
}
