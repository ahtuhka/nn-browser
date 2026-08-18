import type { HhResponseSubmissionHistory } from "./HhResponseSubmissionHistory";

export type HhResponseSessionLimitCheck = { allowed: boolean; limit: number; used: number; remaining: number };

export function checkHhResponseSessionLimit(history: HhResponseSubmissionHistory, sessionId: string, limit: number): HhResponseSessionLimitCheck {
  const used = history.records.filter((record) => record.sessionId === sessionId).length;
  return { allowed: used < limit, limit, used, remaining: Math.max(0, limit - used) };
}
