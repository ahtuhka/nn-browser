import type { DelayRangeSeconds } from "../../domain/settings/ResponsePacingPolicy";
import type { HhResponseSubmissionHistory } from "./HhResponseSubmissionHistory";

export type HhResponseDelayCheck = { allowed: boolean; delaySeconds: number; lastAttemptAt: string | null; nextEligibleAt: string | null };

export function computeHhResponseDelay(input: {
  history: HhResponseSubmissionHistory;
  nowIso: string;
  delayRangeSeconds?: DelayRangeSeconds;
  randomUnit?: number;
}): HhResponseDelayCheck {
  const range = normalizeRange(input.delayRangeSeconds ?? { min: 90, max: 90 });
  const lastAttemptAt = input.history.records.at(-1)?.effectiveAt ?? null;
  const sample = Math.min(0.999999, Math.max(0, input.randomUnit ?? stableUnit(lastAttemptAt ?? input.nowIso)));
  const delaySeconds = range.min + Math.floor(sample * (range.max - range.min + 1));
  if (!lastAttemptAt) return { allowed: true, delaySeconds, lastAttemptAt, nextEligibleAt: null };
  const next = Date.parse(lastAttemptAt) + delaySeconds * 1000;
  return { allowed: Date.parse(input.nowIso) >= next, delaySeconds, lastAttemptAt, nextEligibleAt: new Date(next).toISOString() };
}

function stableUnit(value: string): number {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) hash = Math.imul(hash ^ value.charCodeAt(index), 16_777_619);
  return (hash >>> 0) / 4_294_967_296;
}

function normalizeRange(range: DelayRangeSeconds): DelayRangeSeconds {
  const min = Math.max(0, Math.floor(Math.min(range.min, range.max)));
  const max = Math.max(min, Math.floor(Math.max(range.min, range.max)));
  return { min, max };
}
