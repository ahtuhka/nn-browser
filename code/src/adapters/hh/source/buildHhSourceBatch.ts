import type { SourceBatch } from "../../../domain/source/SourceBatch";
import type { SourceInput } from "../../../domain/source/SourceInput";
import type { HhSourceInputObservation } from "./HhSourceInputObservation";
import type { HhSourceInputDraft } from "./normalizeHhSourceInput";
import { normalizeHhSourceInput } from "./normalizeHhSourceInput";

export type HhSourceBatchBuildResult = {
  sourceBatch: SourceBatch;
  observations: HhSourceInputObservation[];
  diagnostics: string[];
};

export function buildHhSourceBatch(input: {
  sourceBatchId: string;
  drafts: HhSourceInputDraft[];
  createdAt: string;
}): HhSourceBatchBuildResult {
  const observations = input.drafts.map((draft, index) => normalizeHhSourceInput(draft, index));
  const sourceKeys = new Set<string>();
  const sources = observations.map((observation) => markDuplicateSource(observation.sourceInput, sourceKeys));
  const sourceBatch: SourceBatch = {
    sourceBatchId: input.sourceBatchId,
    sources,
    createdAt: input.createdAt,
  };
  return {
    sourceBatch,
    observations: observations.map((observation, index) => ({ ...observation, sourceInput: sources[index] })),
    diagnostics: observations.flatMap((observation) => observation.diagnostics),
  };
}

function markDuplicateSource(source: SourceInput, sourceKeys: Set<string>): SourceInput {
  const key = `${source.type}:${source.url}`;
  if (sourceKeys.has(key)) {
    return { ...source, enabled: false, validationState: "duplicate" };
  }
  sourceKeys.add(key);
  return source;
}
