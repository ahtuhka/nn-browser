export type BridgeExecutionWorld = "isolated" | "main";

export type BridgeFrameMetadata = {
  tabId: number;
  frameId?: number;
  executionWorld: BridgeExecutionWorld;
  url?: string;
};

export type BridgeCancellation = {
  cancellationKey?: string;
  cancelledAt?: string;
  cancellationReason?: string;
};

export type BridgeJobEnvelope<TPayload = unknown> = {
  bridgeJobId: string;
  sessionId: string;
  correlationId: string;
  controlEpoch?: number;
  commandId: string;
  tabId: number;
  frameId?: number;
  executionWorld: BridgeExecutionWorld;
  frameMetadata: BridgeFrameMetadata;
  timeoutMs: number;
  cancellation: BridgeCancellation;
  attempt: number;
  diagnostics: Record<string, unknown>;
  payload: TPayload;
  createdAt: string;
};
