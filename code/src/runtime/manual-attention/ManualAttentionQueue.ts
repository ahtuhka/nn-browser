import type { ManualAttentionEntry } from "./ManualAttentionEntry";

export type ManualAttentionQueue = {
  entries: ManualAttentionEntry[];
};

export function createManualAttentionQueue(): ManualAttentionQueue {
  return { entries: [] };
}

export function enqueueManualAttention(queue: ManualAttentionQueue, entry: ManualAttentionEntry): ManualAttentionQueue {
  if (queue.entries.some((current) => current.manualAttentionEntryId === entry.manualAttentionEntryId)) return queue;
  return { entries: [...queue.entries, entry] };
}

export function resolveManualAttentionEntry(
  queue: ManualAttentionQueue,
  manualAttentionEntryId: string,
  resolvedAt: string,
  resolution: NonNullable<ManualAttentionEntry["resolution"]>,
): ManualAttentionQueue {
  return {
    entries: queue.entries.map((entry) => entry.manualAttentionEntryId === manualAttentionEntryId
      ? { ...entry, resolvedAt, resolution }
      : entry),
  };
}

export function countOpenManualAttention(queue: ManualAttentionQueue): number {
  return queue.entries.filter((entry) => !entry.resolvedAt).length;
}
