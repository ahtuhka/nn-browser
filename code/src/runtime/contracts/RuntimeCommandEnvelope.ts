import type { RunMode } from "../../domain/product/runModes";
import type { SessionSnapshot } from "../../domain/session/SessionSnapshot";
import type { SourceBatch } from "../../domain/source/SourceBatch";
import type { RuntimeCommandId } from "../commands/runtimeCommandIds";
import type { DeepSeekSpaceRuntimeStatus } from "../deepseek-space-pool/DeepSeekSpacePool";

export type { RuntimeCommandId };

export type RuntimeCommandEnvelope<TPayload = unknown> = {
  commandId: RuntimeCommandId;
  commandInstanceId: string;
  sessionId: string;
  issuedAt: string;
  payload: TPayload;
};

export type StartOrResumePayload = {
  mode?: RunMode;
  externalAiConsentAccepted?: boolean;
  candidateProfileContextAccepted?: boolean;
  finalSelectedSettingsPreviewAccepted?: boolean;
  routeResponsePolicy?: "respond_good_only" | "respond_good_and_meh";
  sessionSnapshot?: SessionSnapshot;
  sourceBatch?: SourceBatch;
  deepSeekSpaceStatuses?: Readonly<Record<string, DeepSeekSpaceRuntimeStatus>>;
  snapshot?: unknown;
};
