export type RuntimeResultEnvelope<TPayload = unknown> = {
  commandInstanceId: string;
  sessionId: string;
  ok: true;
  payload: TPayload;
};
