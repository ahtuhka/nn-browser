import type { HhQueueCandidate } from "./HhQueueCandidate";

export type HhQueueFreezeInput = {
  sourceBatchId: string | null;
  observedAt: string;
  candidates: readonly HhQueueCandidate[];
};
