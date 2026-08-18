import { describe, expect, it } from "vitest";
import type { HhChatIndexItem } from "../src/adapters/hh/candidate-crm/HhCandidateCrmObservation";
import {
  candidateCrmChatVisitReason,
  candidateCrmChatRefreshCutoff,
  candidateCrmChatSyncCheckpointEntity,
  readCandidateCrmChatSyncCheckpoint,
  shouldVisitCandidateCrmChat,
} from "./candidateCrmChatSync";

const NOW = "2026-07-24T12:00:00.000Z";

describe("Candidate CRM chat sync window", () => {
  it("visits every chat until one exhaustive history baseline is complete", () => {
    expect(shouldVisitCandidateCrmChat({
      chat: chat("1", "2020-01-01T00:00:00.000Z"),
      checkpoint: { fullHistoryCompletedAt: null, lastSuccessfulCheckAt: null },
      historyComplete: false,
    })).toBe(true);
  });

  it("does not reread a completed chat while the exhaustive baseline continues unless it changed", () => {
    const checkpoint = { fullHistoryCompletedAt: null, lastSuccessfulCheckAt: NOW };
    expect(shouldVisitCandidateCrmChat({
      chat: chat("1", "2020-01-01T00:00:00.000Z"),
      checkpoint,
      previousLastMessageAt: "2020-01-01T00:00:00.000Z",
      historyComplete: true,
    })).toBe(false);
    expect(shouldVisitCandidateCrmChat({
      chat: { ...chat("1", "2020-01-01T00:00:00.000Z"), unreadCount: 1 },
      checkpoint,
      previousLastMessageAt: "2020-01-01T00:00:00.000Z",
      historyComplete: true,
    })).toBe(true);
    expect(shouldVisitCandidateCrmChat({
      chat: chat("1", "2020-01-02T00:00:00.000Z"),
      checkpoint,
      previousLastMessageAt: "2020-01-01T00:00:00.000Z",
      historyComplete: true,
    })).toBe(true);
  });

  it("rechecks one safety day before the last successful scan and fails open on unknown dates", () => {
    const checkpoint = { fullHistoryCompletedAt: "2026-07-01T00:00:00.000Z", lastSuccessfulCheckAt: NOW };
    expect(new Date(candidateCrmChatRefreshCutoff(checkpoint)).toISOString()).toBe("2026-07-23T12:00:00.000Z");
    expect(candidateCrmChatVisitReason({ chat: chat("1", "2026-07-23T12:00:00.000Z"), checkpoint, historyComplete: true })).toBe("safety");
    expect(shouldVisitCandidateCrmChat({ chat: chat("1", "2026-07-23T12:00:00.000Z"), checkpoint, historyComplete: true })).toBe(true);
    expect(shouldVisitCandidateCrmChat({ chat: chat("2", "2026-07-23T11:59:59.999Z"), checkpoint, historyComplete: true })).toBe(false);
    expect(shouldVisitCandidateCrmChat({ chat: chat("3", null), checkpoint, historyComplete: true })).toBe(true);
  });

  it("does not trust unread as the only change signal", () => {
    const checkpoint = { fullHistoryCompletedAt: "2026-07-01T00:00:00.000Z", lastSuccessfulCheckAt: NOW };
    expect(candidateCrmChatVisitReason({
      chat: { ...chat("1", "2020-01-01T00:00:00.000Z"), unreadCount: 0 },
      checkpoint,
      previousLastMessageAt: "2019-12-31T00:00:00.000Z",
      historyComplete: true,
    })).toBe("required");
    expect(shouldVisitCandidateCrmChat({
      chat: { ...chat("1", "2020-01-01T00:00:00.000Z"), unreadCount: 0 },
      checkpoint,
      previousLastMessageAt: "2019-12-31T00:00:00.000Z",
      historyComplete: true,
    })).toBe(true);
  });

  it("treats the first known message date as a required change after a null index", () => {
    const checkpoint = { fullHistoryCompletedAt: "2026-07-01T00:00:00.000Z", lastSuccessfulCheckAt: NOW };
    expect(shouldVisitCandidateCrmChat({
      chat: chat("1", "2020-01-01T00:00:00.000Z"),
      checkpoint,
      previousLastMessageAt: null,
      historyComplete: true,
    })).toBe(true);
  });

  it("persists the full baseline and subsequent successful check independently", () => {
    const first = candidateCrmChatSyncCheckpointEntity({
      spaceId: "hh-1",
      observedAt: NOW,
      previous: { fullHistoryCompletedAt: null, lastSuccessfulCheckAt: null },
      fullHistoryComplete: true,
    });
    const checkpoint = readCandidateCrmChatSyncCheckpoint([first], "hh-1");
    expect(checkpoint).toEqual({ fullHistoryCompletedAt: NOW, lastSuccessfulCheckAt: NOW });

    const next = candidateCrmChatSyncCheckpointEntity({
      spaceId: "hh-1",
      observedAt: "2026-07-25T12:00:00.000Z",
      previous: checkpoint,
      fullHistoryComplete: true,
    });
    expect(next.payload).toMatchObject({
      fullHistoryCompletedAt: NOW,
      lastSuccessfulCheckAt: "2026-07-25T12:00:00.000Z",
    });
  });
});

function chat(chatId: string, lastMessageAt: string | null): HhChatIndexItem {
  return {
    chatId,
    conversationType: "NEGOTIATION",
    currentParticipantId: "7",
    title: `Chat ${chatId}`,
    subtitle: null,
    unreadCount: 0,
    lastMessageAt,
    lastMessageText: null,
    vacancyId: null,
    resumeId: null,
    negotiationTopicId: null,
    hasAutomationSignal: false,
  };
}
