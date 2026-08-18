import { describe, expect, it } from "vitest";
import type { CandidateCrmQuestionnaireTask, CandidateCrmReplyTask, CandidateCrmRequiredAction } from "./CandidateCrmSnapshot";
import { candidateCrmAutopilotOwnsAction, projectCandidateCrmAutopilotAgenda } from "./projectCandidateCrmAutopilotAgenda";

const NOW = "2026-07-13T12:00:00.000Z";

describe("Candidate CRM autopilot agenda", () => {
  it("separates current, queued, help and terminal work across replies and questionnaires", () => {
    const questionnaireTasks = [questionnaire("form-current", "filling"), questionnaire("form-help", "awaiting_user"), questionnaire("form-done", "submitted")];
    const replyTasks = [reply("reply-next", "detected"), reply("reply-failed", "failed"), reply("reply-sent", "sent")];

    const agenda = projectCandidateCrmAutopilotAgenda({ questionnaireTasks, replyTasks, currentTaskId: "form-current", now: NOW });

    expect(agenda.current).toMatchObject({ workItemId: "form-current", kind: "questionnaire", state: "running", step: "Заполняет поля" });
    expect(agenda.next.map((item) => item.workItemId)).toEqual(["reply-next"]);
    expect(agenda.needsHelp.map((item) => item.workItemId)).toEqual(["form-help", "reply-failed"]);
    expect(agenda.completedToday.map((item) => item.workItemId)).toEqual(["form-done", "reply-sent"]);
    expect(agenda.completedTodayTotal).toBe(2);
  });

  it("does not count terminal work as pending and retains retry timing", () => {
    const retry = reply("reply-retry", "retry_wait", { nextAttemptAt: "2026-07-13T12:05:00.000Z", attemptCount: 2 });
    const agenda = projectCandidateCrmAutopilotAgenda({ questionnaireTasks: [], replyTasks: [retry, reply("reply-disabled", "disabled")], currentTaskId: null, now: NOW });

    expect(agenda.current).toBeNull();
    expect(agenda.next).toMatchObject([{ workItemId: "reply-retry", state: "retry_wait", attemptCount: 2, nextAttemptAt: "2026-07-13T12:05:00.000Z" }]);
    expect(agenda.completedToday).toEqual([]);
    expect(agenda.dismissedToday).toMatchObject([{ workItemId: "reply-disabled", state: "dismissed" }]);
    expect(agenda.dismissedTodayTotal).toBe(1);
  });

  it("shows a dated recruiter promise as waiting work rather than a completed reply", () => {
    const waiting = reply("reply-waiting", "waiting_recruiter", { decisionReasonCode: "recruiter_will_follow_up", nextAttemptAt: "2026-07-20T23:59:59.999Z" });
    const agenda = projectCandidateCrmAutopilotAgenda({ questionnaireTasks: [], replyTasks: [waiting], currentTaskId: null, now: NOW });

    expect(agenda.next).toMatchObject([{ workItemId: "reply-waiting", state: "retry_wait", step: "Ждёт ответа рекрутера", nextAttemptAt: "2026-07-20T23:59:59.999Z" }]);
    expect(agenda.completedToday).toEqual([]);
    expect(agenda.nextWakeAt).toBe("2026-07-20T23:59:59.999Z");
  });

  it("never presents an interrupted submit as an active or queued mutation", () => {
    const agenda = projectCandidateCrmAutopilotAgenda({
      questionnaireTasks: [questionnaire("form-submit", "submitting")],
      replyTasks: [],
      currentTaskId: null,
      pausedReason: "restart_requires_resume",
      now: NOW,
    });

    expect(agenda.current).toBeNull();
    expect(agenda.next).toEqual([]);
    expect(agenda.needsHelp).toMatchObject([{ workItemId: "form-submit", state: "mutation_uncertain", userAction: "review_uncertain" }]);
    expect(agenda).toMatchObject({ paused: true, pausedReason: "restart_requires_resume" });
  });

  it("does not describe a persisted transient reply as running without a live task id", () => {
    const agenda = projectCandidateCrmAutopilotAgenda({ questionnaireTasks: [], replyTasks: [reply("reply-sending", "sending")], currentTaskId: null, now: NOW });

    expect(agenda.current).toBeNull();
    expect(agenda.next).toEqual([]);
    expect(agenda.needsHelp).toMatchObject([{ workItemId: "reply-sending", state: "mutation_uncertain", userAction: "review_uncertain" }]);
  });

  it("reports the complete daily count while bounding the rendered history window", () => {
    const replies = [
      ...Array.from({ length: 25 }, (_, index) => reply(`reply-sent-${index}`, "sent", { updatedAt: `2026-07-13T10:${String(index).padStart(2, "0")}:00.000Z`, evidenceRefs: [`message-${index}`] })),
      reply("reply-sent-yesterday", "sent", { updatedAt: "2026-07-12T10:00:00.000Z", evidenceRefs: ["message-yesterday"] }),
    ];

    const agenda = projectCandidateCrmAutopilotAgenda({ questionnaireTasks: [], replyTasks: replies, currentTaskId: null, now: NOW });

    expect(agenda.completedToday).toHaveLength(20);
    expect(agenda.completedTodayTotal).toBe(25);
    expect(candidateCrmAutopilotOwnsAction(agenda, action(["message-0"]), false)).toBe(true);
    expect(candidateCrmAutopilotOwnsAction(agenda, action(["message-yesterday"]), false)).toBe(true);
  });

  it("orders mixed queue states deterministically and symmetrically", () => {
    const agenda = projectCandidateCrmAutopilotAgenda({
      questionnaireTasks: [questionnaire("interrupted-form", "reading")],
      replyTasks: [
        reply("queued", "detected"),
        reply("paused", "blocked_by_questionnaire"),
        reply("reconciling", "reconciling"),
        reply("retry", "retry_wait"),
      ],
      currentTaskId: null,
      now: NOW,
    });

    expect(agenda.next.map((item) => item.workItemId)).toEqual(["interrupted-form", "queued", "paused", "retry"]);
    expect(agenda.next[0]).toMatchObject({ state: "reconciling", step: "Читает форму" });
    expect(agenda.needsHelp).toMatchObject([{ workItemId: "reconciling", state: "mutation_uncertain", userAction: "review_uncertain" }]);
  });

  it("shows the same coarse execution order as the replies-then-forms coordinator", () => {
    const agenda = projectCandidateCrmAutopilotAgenda({
      questionnaireTasks: [
        questionnaire("form-new", "detected", { detectedAt: "2026-07-13T09:03:00.000Z" }),
        questionnaire("form-old", "detected", { detectedAt: "2026-07-13T09:01:00.000Z" }),
      ],
      replyTasks: [
        reply("reply-new", "detected", { detectedAt: "2026-07-13T09:02:00.000Z" }),
        reply("reply-old", "detected", { detectedAt: "2026-07-13T09:00:00.000Z" }),
      ],
      currentTaskId: null,
      now: NOW,
    });

    expect(agenda.next.map((item) => item.workItemId)).toEqual(["reply-old", "reply-new", "form-old", "form-new"]);
  });

  it("distinguishes a missing DeepSeek account from a login required on the source form", () => {
    const deepSeek = projectCandidateCrmAutopilotAgenda({ questionnaireTasks: [questionnaire("deepseek", "failed", { lastErrorCode: "candidate_crm_autopilot_deepseek_missing" })], replyTasks: [], currentTaskId: null, now: NOW });
    const form = projectCandidateCrmAutopilotAgenda({ questionnaireTasks: [questionnaire("form-login", "failed", { lastErrorCode: "candidate_crm_google_forms_login_required" })], replyTasks: [], currentTaskId: null, now: NOW });

    expect(deepSeek.needsHelp[0]?.userAction).toBe("login_deepseek");
    expect(form.needsHelp[0]?.userAction).toBe("login");
  });

  it("turns a required file upload into one explicit manual handoff", () => {
    const agenda = projectCandidateCrmAutopilotAgenda({ questionnaireTasks: [questionnaire("file", "failed", { lastErrorCode: "candidate_crm_google_form_manual_file_upload_required" })], replyTasks: [], currentTaskId: null, now: NOW });

    expect(agenda.needsHelp[0]).toMatchObject({ userAction: "complete_form", step: "Ждёт загрузку файла", detail: "Осталось загрузить файл в открытую форму" });
    expect(agenda.next).toEqual([]);
  });

  it("turns preserved human input into an explicit continue handoff", () => {
    const form = projectCandidateCrmAutopilotAgenda({ questionnaireTasks: [questionnaire("manual-field", "failed", { lastErrorCode: "candidate_crm_google_form_manual_field_required" })], replyTasks: [], currentTaskId: null, now: NOW });
    const replyDraft = projectCandidateCrmAutopilotAgenda({ questionnaireTasks: [], replyTasks: [reply("manual-reply", "failed", { lastErrorCode: "candidate_crm_reply_manual_draft_present" })], currentTaskId: null, now: NOW });

    expect(form.needsHelp[0]).toMatchObject({ userAction: "complete_form", step: "Ждёт проверки поля" });
    expect(replyDraft.needsHelp[0]).toMatchObject({ userAction: "review_draft", step: "Ждёт вашего черновика" });
  });

  it("lets completed work own only the same evidenced action, never a newer recruiter turn", () => {
    const completed = projectCandidateCrmAutopilotAgenda({ questionnaireTasks: [], replyTasks: [reply("done", "sent", { evidenceRefs: ["message-old"] })], currentTaskId: null, now: NOW });
    const same = action(["message-old"]);
    const newer = action(["message-new"]);

    expect(candidateCrmAutopilotOwnsAction(completed, same, false)).toBe(true);
    expect(candidateCrmAutopilotOwnsAction(completed, newer, false)).toBe(false);

    const dismissed = projectCandidateCrmAutopilotAgenda({ questionnaireTasks: [], replyTasks: [reply("disabled", "disabled", { evidenceRefs: ["message-old"] })], currentTaskId: null, now: NOW });
    expect(candidateCrmAutopilotOwnsAction(dismissed, same, false)).toBe(false);
  });

  it("lets active work own only a compatible action backed by the same evidence", () => {
    const active = projectCandidateCrmAutopilotAgenda({
      questionnaireTasks: [],
      replyTasks: [reply("active", "answering", { evidenceRefs: ["message-old"] })],
      currentTaskId: "active",
      now: NOW,
    });

    expect(candidateCrmAutopilotOwnsAction(active, action(["message-old"]), true)).toBe(true);
    expect(candidateCrmAutopilotOwnsAction(active, action(["message-new"]), true)).toBe(false);
    expect(candidateCrmAutopilotOwnsAction(active, { ...action(["message-old"]), kind: "complete_questionnaire" }, true)).toBe(false);
    expect(candidateCrmAutopilotOwnsAction(active, action(["message-old"]), false)).toBe(false);
  });

  it("does not let settled sibling work hide an inactive pending action with the same evidence", () => {
    const agenda = projectCandidateCrmAutopilotAgenda({
      questionnaireTasks: [],
      replyTasks: [
        reply("completed", "sent", { evidenceRefs: ["message-old"] }),
        reply("pending", "detected", { evidenceRefs: ["message-old"] }),
      ],
      currentTaskId: null,
      now: NOW,
    });

    expect(candidateCrmAutopilotOwnsAction(agenda, action(["message-old"]), false)).toBe(false);
  });
});

function questionnaire(taskId: string, status: CandidateCrmQuestionnaireTask["status"], patch: Partial<CandidateCrmQuestionnaireTask> = {}): CandidateCrmQuestionnaireTask {
  return {
    taskId,
    accountSpaceId: "hh-1",
    chatId: "42",
    opportunityId: "hh-1:opportunity:42",
    sourceMessageId: `message-${taskId}`,
    formId: taskId,
    formUrl: `https://docs.google.com/forms/d/e/${taskId}/viewform`,
    formTitle: taskId,
    status,
    detectedAt: "2026-07-13T09:00:00.000Z",
    updatedAt: status === "awaiting_user" ? "2026-07-13T11:00:00.000Z" : "2026-07-13T10:00:00.000Z",
    phaseStartedAt: "2026-07-13T10:00:00.000Z",
    lastProgressAt: "2026-07-13T10:00:00.000Z",
    questionCount: 5,
    answeredCount: 3,
    clarifications: [],
    lastErrorCode: status === "failed" ? "failed" : null,
    submittedAt: status === "submitted" ? "2026-07-13T10:00:00.000Z" : null,
    attemptCount: 0,
    nextAttemptAt: null,
    controlEpoch: 1,
    conversationRevision: 0,
    opportunityRevision: 0,
    evidenceRefs: [`message-${taskId}`],
    ...patch,
    aiProvenance: patch.aiProvenance ?? null,
  };
}

function reply(taskId: string, status: CandidateCrmReplyTask["status"], patch: Partial<CandidateCrmReplyTask> = {}): CandidateCrmReplyTask {
  return {
    taskId,
    accountSpaceId: "hh-1",
    chatId: "42",
    opportunityId: "hh-1:opportunity:42",
    sourceMessageId: `message-${taskId}`,
    sourceActor: "recruiter",
    status,
    detectedAt: "2026-07-13T09:30:00.000Z",
    updatedAt: status === "failed" ? "2026-07-13T10:30:00.000Z" : "2026-07-13T10:00:00.000Z",
    answerText: status === "sent" ? "Ответ" : null,
    sentMessageId: status === "sent" ? `sent-${taskId}` : null,
    lastErrorCode: status === "failed" ? "failed" : null,
    attemptCount: 0,
    nextAttemptAt: null,
    phaseStartedAt: "2026-07-13T10:00:00.000Z",
    lastProgressAt: "2026-07-13T10:00:00.000Z",
    controlEpoch: 1,
    conversationRevision: 0,
    opportunityRevision: 0,
    evidenceRefs: [`message-${taskId}`],
    ...patch,
    aiProvenance: patch.aiProvenance ?? null,
    factRefs: patch.factRefs ?? [],
  };
}

function action(evidenceRefs: string[]): CandidateCrmRequiredAction {
  return {
    actionId: "action-1",
    opportunityId: "hh-1:opportunity:42",
    kind: "reply_to_human",
    status: "open",
    waitingParty: "candidate",
    deadline: null,
    confidence: "deterministic",
    evidenceRefs,
  };
}
