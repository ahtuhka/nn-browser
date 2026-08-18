import { describe, expect, it } from "vitest";
import type { CandidateCrmAutopilotAgenda, CandidateCrmSnapshot } from "./CandidateCrmSnapshot";
import { ensureCandidateCrmSourceTruth, projectCandidateCrmSituationSummary } from "./projectCandidateCrmSituationSummary";

const EMPTY_AGENDA: CandidateCrmAutopilotAgenda = { current: null, next: [], needsHelp: [], completedToday: [], completedTodayTotal: 0, dismissedToday: [], dismissedTodayTotal: 0, paused: false, pausedReason: null, nextWakeAt: null };

describe("projectCandidateCrmSituationSummary", () => {
  it("prioritizes interviews and human replies without inventing actions", () => {
    const crm = snapshot({
      actions: [
        action("follow", "follow_up"),
        action("reply", "reply_to_human"),
        action("interview", "schedule_interview"),
      ],
    });
    const summary = projectCandidateCrmSituationSummary({ crm, agenda: EMPTY_AGENDA, autopilotActive: false, inputHash: `sha256:${"a".repeat(64)}`, generatedAt: "2026-07-13T08:00:00.000Z" });
    expect(summary.priorityActionIds).toEqual(["interview", "reply", "follow"]);
    expect(summary.source).toBe("deterministic");
    expect(summary.inputHash).toBe(`sha256:${"a".repeat(64)}`);
  });

  it("makes blocked autopilot work visible", () => {
    const summary = projectCandidateCrmSituationSummary({
      crm: snapshot(),
      agenda: { ...EMPTY_AGENDA, needsHelp: [workItem("failed")] },
      autopilotActive: false,
      inputHash: `sha256:${"b".repeat(64)}`,
      generatedAt: "2026-07-13T08:00:00.000Z",
    });
    expect(summary.headline).toContain("Нужно помочь NN");
    expect(summary.risks).toContain("Есть задачи с ответами, которые не завершились автоматически.");
  });

  it("does not ask the candidate to repeat an action already owned by autopilot", () => {
    const crm = snapshot({ actions: [action("reply", "reply_to_human")] });
    const agenda = { ...EMPTY_AGENDA, next: [{ ...workItem("queued", "op-reply"), evidenceRefs: ["e:reply"] }] };

    const summary = projectCandidateCrmSituationSummary({ crm, agenda, autopilotActive: true, inputHash: `sha256:${"d".repeat(64)}`, generatedAt: "2026-07-13T08:00:00.000Z" });

    expect(summary.priorityActionIds).toEqual([]);
    expect(summary.brief.join(" ")).not.toContain("Требуют действия");
    expect(summary.brief.join(" ")).toContain("NN продолжит 1 задачу с ответами работодателям");
  });

  it("keeps queued work visible to the candidate while autopilot is off", () => {
    const crm = snapshot({ actions: [action("reply", "reply_to_human")] });
    const agenda = { ...EMPTY_AGENDA, next: [workItem("queued", "op-reply")] };

    const summary = projectCandidateCrmSituationSummary({ crm, agenda, autopilotActive: false, inputHash: `sha256:${"e".repeat(64)}`, generatedAt: "2026-07-13T08:00:00.000Z" });

    expect(summary.priorityActionIds).toEqual(["reply"]);
    expect(summary.brief.join(" ")).toContain("Требуют действия");
  });

  it("never calls the picture risk-free while a human action is overdue", () => {
    const crm = snapshot({ actions: [{ ...action("reply", "reply_to_human"), deadline: "2026-07-12T08:00:00.000Z" }] });

    const summary = projectCandidateCrmSituationSummary({ crm, agenda: EMPTY_AGENDA, autopilotActive: false, inputHash: `sha256:${"f".repeat(64)}`, generatedAt: "2026-07-13T08:00:00.000Z" });

    expect(summary.risks).toContain("Есть просроченные действия: 1.");
  });

  it("never turns an incomplete HH read into an all-clear", () => {
    const summary = ensureCandidateCrmSourceTruth({
      source: "ai", generatedAt: "2026-07-13T08:00:00.000Z", inputHash: `sha256:${"c".repeat(64)}`,
      headline: "Поиск под контролем", brief: ["Срочных действий сейчас нет.", "Новых рисков не видно."], priorityActionIds: [], risks: [], evidenceRefs: [],
    }, "partial");

    expect(summary.headline).toBe("Проверено не всё");
    expect(summary.brief[0]).toContain("часть данных HH");
    expect(summary.brief.join(" ")).not.toMatch(/срочных действий|рисков не видно/iu);
    expect(summary.risks[0]).toContain("Проверено не всё");
  });

  it("describes bounded lifetime chat backfill as progress rather than an HH failure", () => {
    const now = "2026-07-13T08:00:00.000Z";
    const summary = ensureCandidateCrmSourceTruth({
      source: "deterministic", generatedAt: now, inputHash: `sha256:${"g".repeat(64)}`,
      headline: "Поиск под контролем", brief: ["Срочных действий по данным HH сейчас нет."], priorityActionIds: [], risks: [], evidenceRefs: [],
    }, "partial", [{
      accountSpaceId: "hh-1", surface: "chat", status: "partial", failureKind: null,
      attemptedAt: now, observedAt: now, attempts: 100, observedRows: 100, durableEntities: 100,
      diagnostics: ["candidate_crm_quiet_chat_backfill_backlog"], providerTotal: null, providerPageCount: null, facets: [],
    }]);

    expect(summary.headline).toBe("Догружаем историю HH");
    expect(summary.brief[0]).toContain("порциями догружает старую историю");
    expect(summary.risks).toEqual([]);
  });
});

function snapshot(overrides: Partial<CandidateCrmSnapshot> = {}): CandidateCrmSnapshot {
  return {
    schemaVersion: 1,
    generatedAt: "2026-07-13T08:00:00.000Z",
    sourceUpdatedAt: "2026-07-13T07:59:00.000Z",
    lastCollectionAt: "2026-07-13T07:59:00.000Z",
    sourceCompleteness: "complete",
    sourceErrors: [],
    lookbackDays: 14,
    freshness: "fresh",
    totals: { opportunities: 0, activeOpportunities: 0, companies: 0, conversations: 0, openActions: 0, unreadMessages: 0, evaluatedVacancies: 0 },
    opportunities: [], companies: [], conversations: [], actions: [], vacancyEvaluations: [],
    ...overrides,
  };
}

function action(actionId: string, kind: "follow_up" | "reply_to_human" | "schedule_interview") {
  return { actionId, opportunityId: `op-${actionId}`, kind, status: "open" as const, waitingParty: "candidate" as const, deadline: null, confidence: "deterministic" as const, evidenceRefs: [`e:${actionId}`] };
}

function workItem(state: "failed" | "queued", opportunityId = "op-1") {
  return {
    workItemId: "task-1", kind: "reply" as const, accountSpaceId: "hh-1", chatId: "chat-1", opportunityId,
    title: "Ответ рекрутеру", detail: "Нужно проверить", state, step: "Нужна проверка", detectedAt: "2026-07-13T07:00:00.000Z",
    updatedAt: "2026-07-13T07:30:00.000Z", phaseStartedAt: "2026-07-13T07:25:00.000Z", lastProgressAt: "2026-07-13T07:30:00.000Z",
    completedAt: null, attemptCount: 3, nextAttemptAt: null,
    sourceUrl: "https://hh.ru/chat/1", secondarySourceUrl: null, errorCode: "send_failed",
    evidenceRefs: ["message:1"], userAction: "retry" as const,
  };
}
