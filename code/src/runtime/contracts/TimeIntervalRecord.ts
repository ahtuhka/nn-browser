export type TimeIntervalRecord = {
  intervalId: string;
  startedAt: string;
  endedAt?: string;
  durationMs?: number;
  kind:
    | "session"
    | "durable_unit"
    | "ai_attempt"
    | "bridge_job"
    | "scheduled_wait"
    | "limit_wait"
    | "provider_wait";
  ownerId: string;
  notes?: string[];
};
