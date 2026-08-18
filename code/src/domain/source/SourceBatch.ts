import type { SourceInput } from "./SourceInput";

export type SourceBatch = {
  sourceBatchId: string;
  sources: SourceInput[];
  createdAt: string;
};
