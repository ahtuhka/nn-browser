import type { HhChatIndexItem } from "../src/adapters/hh/candidate-crm/HhCandidateCrmObservation";
import type { CandidateCrmEntityInput } from "./candidateCrmStore";

export const CANDIDATE_CRM_CHAT_SYNC_SAFETY_MS = 86_400_000;

export type CandidateCrmChatSyncCheckpoint = {
  fullHistoryCompletedAt: string | null;
  lastSuccessfulCheckAt: string | null;
};

export type CandidateCrmChatVisitReason = "required" | "safety" | null;

export function candidateCrmChatSyncEntityKey(spaceId: string): string {
  return `${spaceId}:sync_checkpoint:chat_history`;
}

export function readCandidateCrmChatSyncCheckpoint(
  entities: readonly CandidateCrmEntityInput[],
  spaceId: string,
): CandidateCrmChatSyncCheckpoint {
  const payload = entities.find((entity) => entity.entityKey === candidateCrmChatSyncEntityKey(spaceId))?.payload;
  return {
    fullHistoryCompletedAt: timestamp(payload?.fullHistoryCompletedAt),
    lastSuccessfulCheckAt: timestamp(payload?.lastSuccessfulCheckAt),
  };
}

export function candidateCrmChatRefreshCutoff(checkpoint: CandidateCrmChatSyncCheckpoint): number {
  const lastCheck = checkpoint.lastSuccessfulCheckAt ?? checkpoint.fullHistoryCompletedAt;
  return lastCheck ? Date.parse(lastCheck) - CANDIDATE_CRM_CHAT_SYNC_SAFETY_MS : Number.NEGATIVE_INFINITY;
}

export function shouldVisitCandidateCrmChat(input: {
  chat: HhChatIndexItem;
  checkpoint: CandidateCrmChatSyncCheckpoint;
  previousLastMessageAt?: unknown;
  historyComplete: boolean;
}): boolean {
  return candidateCrmChatVisitReason(input) !== null;
}

export function candidateCrmChatVisitReason(input: {
  chat: HhChatIndexItem;
  checkpoint: CandidateCrmChatSyncCheckpoint;
  previousLastMessageAt?: unknown;
  historyComplete: boolean;
}): CandidateCrmChatVisitReason {
  if (!input.historyComplete) return "required";
  if (input.chat.unreadCount > 0) return "required";
  if (
    (typeof input.previousLastMessageAt === "string" || input.previousLastMessageAt === null)
    && input.previousLastMessageAt !== input.chat.lastMessageAt
  ) return "required";
  if (!input.checkpoint.fullHistoryCompletedAt) return null;
  if (!input.chat.lastMessageAt) return "safety";
  return Date.parse(input.chat.lastMessageAt) >= candidateCrmChatRefreshCutoff(input.checkpoint) ? "safety" : null;
}

export function candidateCrmChatSyncCheckpointEntity(input: {
  spaceId: string;
  observedAt: string;
  previous: CandidateCrmChatSyncCheckpoint;
  fullHistoryComplete: boolean;
}): CandidateCrmEntityInput {
  return {
    entityKey: candidateCrmChatSyncEntityKey(input.spaceId),
    entityType: "sync_checkpoint",
    accountSpaceId: input.spaceId,
    observedAt: input.observedAt,
    payload: {
      checkpointKind: "chat_history",
      fullHistoryCompletedAt: input.fullHistoryComplete
        ? input.previous.fullHistoryCompletedAt ?? input.observedAt
        : input.previous.fullHistoryCompletedAt,
      lastSuccessfulCheckAt: input.observedAt,
    },
  };
}

function timestamp(value: unknown): string | null {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) return null;
  return new Date(value).toISOString();
}
