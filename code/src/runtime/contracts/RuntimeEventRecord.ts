export type RuntimeEventRecord<TPayload = Record<string, unknown>> = {
  eventId: string;
  eventSeq?: number;
  sessionId: string;
  correlationId: string;
  type: string;
  occurredAt: string;
  payload: TPayload;
  evidenceRefs?: string[];
};
