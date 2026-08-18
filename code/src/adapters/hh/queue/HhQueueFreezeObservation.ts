import type { HhQueueCandidate } from "./HhQueueCandidate";

export type HhQueueFreezeObservation = {
  observationName: "hh_queue_freeze_candidates_observed";
  sourceBatchId: string | null;
  observedAt: string;
  candidateCount: number;
  candidates: readonly HhQueueCandidate[];
};

export function buildHhQueueFreezeObservation(input: {
  sourceBatchId: string | null;
  observedAt: string;
  candidates: readonly HhQueueCandidate[];
}): HhQueueFreezeObservation {
  return { observationName: "hh_queue_freeze_candidates_observed", ...input, candidateCount: input.candidates.length };
}
