import type { ResponsePacingPolicy } from "../../domain/settings/ResponsePacingPolicy";
import type { SchedulePolicy } from "../../domain/settings/SchedulePolicy";
import { checkHhResponseDailyLimit, type HhResponseRolling24hLimitCheck } from "./checkHhResponseDailyLimit";
import { checkHhResponseSessionLimit, type HhResponseSessionLimitCheck } from "./checkHhResponseSessionLimit";
import { computeHhResponseDelay, type HhResponseDelayCheck } from "./computeHhResponseDelay";
import type { HhResponseSubmissionHistory } from "./HhResponseSubmissionHistory";

export type HhScheduleWindowCheck = { allowed: boolean; localTime: string; nextEligibleAt: string | null };
export type HhPacingEvidence = {
  checkedAt: string;
  decision: "allow" | "park";
  reasonCode: "allowed" | "session_limit" | "rolling_24h_limit" | "schedule_wait" | "pacing_delay";
  nextEligibleAt: string | null;
  session: HhResponseSessionLimitCheck;
  rolling24h: HhResponseRolling24hLimitCheck;
  schedule: HhScheduleWindowCheck;
  delay: HhResponseDelayCheck;
  evidenceRefs: readonly string[];
};

export function buildHhPacingEvidence(input: {
  history: HhResponseSubmissionHistory;
  sessionId: string;
  checkedAt: string;
  sessionLimit?: number;
  rolling24hLimit?: number;
  schedulePolicy?: SchedulePolicy;
  responsePacingPolicy?: ResponsePacingPolicy;
  randomUnit?: number;
}): HhPacingEvidence {
  const session = checkHhResponseSessionLimit(input.history, input.sessionId, input.sessionLimit ?? 50);
  const rolling24h = checkHhResponseDailyLimit(input.history, input.checkedAt, input.rolling24hLimit ?? 50);
  const schedule = checkSchedule(input.checkedAt, input.schedulePolicy);
  const delay = computeHhResponseDelay({ history: input.history, nowIso: input.checkedAt, delayRangeSeconds: input.responsePacingPolicy?.delayRangeSeconds, randomUnit: input.randomUnit });
  const reasonCode = !session.allowed ? "session_limit" : !rolling24h.allowed ? "rolling_24h_limit" : !schedule.allowed ? "schedule_wait" : !delay.allowed ? "pacing_delay" : "allowed";
  const waits = [rolling24h.nextEligibleAt, schedule.nextEligibleAt, delay.nextEligibleAt].filter((value): value is string => Boolean(value));
  return {
    checkedAt: input.checkedAt, decision: reasonCode === "allowed" ? "allow" : "park", reasonCode,
    nextEligibleAt: reasonCode === "session_limit" ? null : waits.sort().at(-1) ?? null,
    session, rolling24h, schedule, delay,
    evidenceRefs: input.history.records.map((record) => record.responseLedgerRecordId),
  };
}

function checkSchedule(nowIso: string, policy?: SchedulePolicy): HhScheduleWindowCheck {
  if (!policy) return { allowed: true, localTime: timePart(nowIso, "UTC"), nextEligibleAt: null };
  const timezone = (policy.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone) || "UTC";
  const localTime = timePart(nowIso, timezone);
  const start = policy.windowStartLocalTime;
  const end = policy.windowEndLocalTime;
  const allowed = start === end || (start < end ? localTime >= start && localTime < end : localTime >= start || localTime < end);
  return { allowed, localTime, nextEligibleAt: allowed ? null : nextWindowStart(nowIso, start, timezone) };
}

function timePart(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

function nextWindowStart(nowIso: string, start: string, timezone: string): string {
  const now = new Date(nowIso);
  for (let minutes = 1; minutes <= 24 * 60; minutes += 1) {
    const candidate = new Date(now.getTime() + minutes * 60_000);
    if (timePart(candidate.toISOString(), timezone) === start) return candidate.toISOString();
  }
  return new Date(now.getTime() + 24 * 60 * 60_000).toISOString();
}
