export type RuntimeErrorEnvelope = {
  commandInstanceId: string;
  sessionId: string;
  ok: false;
  errorCode: string;
  message: string;
  recoverable: boolean;
};
