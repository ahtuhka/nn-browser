import type { BridgeFrameMetadata } from "./BridgeJobEnvelope";
import type { AdapterCommandResult } from "./AdapterCommandResult";

export type BridgeJobStatus = "succeeded" | "failed" | "timed_out" | "cancelled";

export type BridgeJobResultRecord = {
  bridgeJobId: string;
  sessionId: string;
  correlationId: string;
  commandId: string;
  target?: "hh" | "deepseek" | "google_forms";
  status: BridgeJobStatus;
  startedAt: string;
  finishedAt: string;
  timeoutMs: number;
  attempt: number;
  frameMetadata?: BridgeFrameMetadata;
  evidenceRefs: string[];
  adapterCommandResult?: AdapterCommandResult<unknown>;
  diagnostics: Record<string, unknown>;
};
