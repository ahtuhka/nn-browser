import type {
  CandidateCrmAutopilotAgenda,
  CandidateCrmAutopilotPauseReason,
  CandidateCrmAutopilotWorkItem,
  CandidateCrmQuestionnaireTask,
  CandidateCrmReplyTask,
  CandidateCrmRequiredAction,
} from "./CandidateCrmSnapshot";
import { CANDIDATE_CRM_FORM_SUBMIT_CONFIRMATION_ID } from "./classifyCandidateCrmAutopilotRisk";

const ACTIVE_QUESTIONNAIRE = new Set(["reading", "answering", "filling", "submitting"]);
const ACTIVE_REPLY = new Set(["answering", "sending"]);
const COMPLETED_REPLY = new Set(["sent", "satisfied", "not_needed"]);
const DISMISSED_REPLY = new Set(["superseded", "disabled", "dismissed_stale", "dismissed_by_user"]);
const QUEUE_STATE_RANK: Record<"reconciling" | "queued" | "paused" | "retry_wait", number> = { reconciling: 0, queued: 1, paused: 2, retry_wait: 3 };

export function projectCandidateCrmAutopilotAgenda(input: {
  questionnaireTasks: readonly CandidateCrmQuestionnaireTask[];
  replyTasks: readonly CandidateCrmReplyTask[];
  currentTaskId: string | null;
  pausedReason?: CandidateCrmAutopilotPauseReason;
  nextWakeAt?: string | null;
  now?: string;
}): CandidateCrmAutopilotAgenda {
  const now = input.now ?? new Date().toISOString();
  const items = [
    ...input.questionnaireTasks.map((task) => questionnaireItem(task, input.currentTaskId)),
    ...input.replyTasks.map((task) => replyItem(task, input.currentTaskId)),
  ];
  const current = items.find((item) => item.state === "running") ?? null;
  const needsHelp = items
    .filter((item) => item.state === "needs_help" || item.state === "mutation_uncertain" || item.state === "failed")
    .sort(byNewest);
  const next = items
    .filter((item) => item.state === "reconciling" || item.state === "queued" || item.state === "retry_wait" || item.state === "paused")
    .sort(byQueueOrder);
  const allCompletedToday = items
    .filter((item) => item.state === "completed" && isSameLocalDay(item.completedAt ?? item.updatedAt, now))
    .sort(byNewest);
  const completedToday = allCompletedToday.slice(0, 20);
  const allDismissedToday = items
    .filter((item) => item.state === "dismissed" && isSameLocalDay(item.completedAt ?? item.updatedAt, now))
    .sort(byNewest);
  const dismissedToday = allDismissedToday.slice(0, 20);
  const settledActionOwners = items.filter((item) => item.state === "completed").map((item) => ({ kind: item.kind, opportunityId: item.opportunityId, evidenceRefs: item.evidenceRefs }));
  const pausedReason = input.pausedReason ?? null;
  return { current, next, needsHelp, completedToday, completedTodayTotal: allCompletedToday.length, dismissedToday, dismissedTodayTotal: allDismissedToday.length, settledActionOwners, paused: pausedReason !== null, pausedReason, nextWakeAt: input.nextWakeAt ?? earliestWake(next) };
}

export function candidateCrmAutopilotOwnsAction(agenda: CandidateCrmAutopilotAgenda | undefined, action: CandidateCrmRequiredAction, autopilotActive: boolean): boolean {
  if (!agenda) return false;
  const active = [...(agenda.current ? [agenda.current] : []), ...agenda.next, ...agenda.needsHelp];
  if (active.some((item) => ownsAction(item, action))) return autopilotActive;
  const settled = agenda.settledActionOwners ?? agenda.completedToday;
  return settled.some((item) => ownsAction(item, action));
}

function ownsAction(item: Pick<CandidateCrmAutopilotWorkItem, "kind" | "opportunityId" | "evidenceRefs">, action: CandidateCrmRequiredAction): boolean {
  if (item.opportunityId !== action.opportunityId) return false;
  if (item.kind === "questionnaire" ? action.kind !== "complete_questionnaire" : action.kind !== "reply_to_human" && action.kind !== "reply_to_bot") return false;
  const evidence = new Set(action.evidenceRefs);
  return item.evidenceRefs.some((ref) => evidence.has(ref));
}

function questionnaireItem(task: CandidateCrmQuestionnaireTask, currentTaskId: string | null): CandidateCrmAutopilotWorkItem {
  const isCurrent = task.taskId === currentTaskId && ACTIVE_QUESTIONNAIRE.has(task.status);
  const state: CandidateCrmAutopilotWorkItem["state"] = isCurrent ? "running"
    : task.status === "submitted" ? "completed"
      : task.status === "disabled" || task.status === "dismissed_stale" || task.status === "dismissed_by_user" ? "dismissed"
        : task.status === "submission_uncertain" || task.status === "submitting" ? "mutation_uncertain"
      : task.status === "awaiting_user" ? "needs_help"
        : task.status === "failed" ? "failed"
          : task.status === "retry_wait" ? "retry_wait"
            : ACTIVE_QUESTIONNAIRE.has(task.status) ? "reconciling"
            : "queued";
  return {
    workItemId: task.taskId,
    kind: "questionnaire",
    accountSpaceId: task.accountSpaceId,
    chatId: task.chatId,
    opportunityId: task.opportunityId,
    title: task.formTitle?.trim() || "Анкета работодателя",
    detail: task.lastErrorCode?.includes("manual_file_upload_required") ? "Осталось загрузить файл в открытую форму" : task.lastErrorCode?.includes("manual_sensitive_data_required") ? "Анкета просит чувствительные данные — отправьте её вручную" : task.lastErrorCode?.includes("manual_external_action_required") ? "Анкета требует внешнего действия — проверьте его вручную" : task.lastErrorCode?.includes("manual_assessment_required") ? "Работодатель требует выполнить задание без ИИ" : task.questionCount > 0 ? `${task.answeredCount} из ${task.questionCount} ответов готовы` : "Нужно прочитать вопросы формы",
    state,
    step: questionnaireStep(task.status, task.lastErrorCode, task.clarifications),
    detectedAt: task.detectedAt,
    updatedAt: task.updatedAt,
    phaseStartedAt: task.phaseStartedAt,
    lastProgressAt: task.lastProgressAt,
    completedAt: task.submittedAt,
    attemptCount: task.attemptCount,
    nextAttemptAt: task.nextAttemptAt,
    sourceUrl: task.formUrl,
    secondarySourceUrl: `https://hh.ru/chat/${encodeURIComponent(task.chatId)}`,
    errorCode: task.lastErrorCode,
    evidenceRefs: task.evidenceRefs,
    userAction: task.status === "awaiting_user" ? "clarify" : task.status === "submission_uncertain" || (!isCurrent && task.status === "submitting") ? "review_uncertain" : failureUserAction(task.status, task.lastErrorCode),
  };
}

function replyItem(task: CandidateCrmReplyTask, currentTaskId: string | null): CandidateCrmAutopilotWorkItem {
  const isCurrent = task.taskId === currentTaskId && ACTIVE_REPLY.has(task.status);
  const state: CandidateCrmAutopilotWorkItem["state"] = isCurrent ? "running"
    : COMPLETED_REPLY.has(task.status) ? "completed"
      : DISMISSED_REPLY.has(task.status) ? "dismissed"
        : task.status === "awaiting_user" ? "needs_help"
          : task.status === "failed" ? "failed"
          : task.status === "retry_wait" || task.status === "waiting_recruiter" ? "retry_wait"
            : task.status === "sending" || task.status === "reconciling" ? "mutation_uncertain"
              : task.status === "blocked_by_questionnaire" ? "paused"
            : "queued";
  return {
    workItemId: task.taskId,
    kind: "reply",
    accountSpaceId: task.accountSpaceId,
    chatId: task.chatId,
    opportunityId: task.opportunityId,
    title: task.sourceActor === "recruiter" ? "Ответ рекрутеру" : "Ответ в автоматическом чате",
    detail: task.userQuestion?.trim() || task.answerText?.trim() || "Нужно подготовить ответ на последнее сообщение",
    state,
    step: replyStep(task.status, task.lastErrorCode),
    detectedAt: task.detectedAt,
    updatedAt: task.updatedAt,
    phaseStartedAt: task.phaseStartedAt,
    lastProgressAt: task.lastProgressAt,
    completedAt: COMPLETED_REPLY.has(task.status) || DISMISSED_REPLY.has(task.status) ? task.updatedAt : null,
    attemptCount: task.attemptCount,
    nextAttemptAt: task.nextAttemptAt,
    sourceUrl: `https://hh.ru/chat/${encodeURIComponent(task.chatId)}`,
    secondarySourceUrl: null,
    errorCode: task.lastErrorCode,
    evidenceRefs: task.evidenceRefs,
    userAction: task.status === "awaiting_user" ? "clarify" : task.status === "sending" || task.status === "reconciling" ? "review_uncertain" : failureUserAction(task.status, task.lastErrorCode),
  };
}

function questionnaireStep(status: CandidateCrmQuestionnaireTask["status"], errorCode: string | null, clarifications: CandidateCrmQuestionnaireTask["clarifications"]): string {
  if (status === "reading") return "Читает форму";
  if (status === "answering") return "Готовит ответы в DeepSeek";
  if (status === "awaiting_user" && clarifications.some((item) => item.questionId === CANDIDATE_CRM_FORM_SUBMIT_CONFIRMATION_ID)) return "Ждёт проверки ответов";
  if (status === "awaiting_user") return "Ждёт уточнение";
  if (status === "filling") return "Заполняет поля";
  if (status === "submitting") return "Подтверждает отправку";
  if (status === "submission_uncertain") return "Проверяет, ушла ли анкета";
  if (status === "submitted") return "Отправлено";
  if (status === "disabled") return "Отключено";
  if (status === "dismissed_stale") return "Больше не актуально";
  if (status === "dismissed_by_user") return "Вы решили не отправлять";
  if (status === "retry_wait") return "Ждёт повторную попытку";
  if (status === "failed" && errorCode?.includes("manual_file_upload_required")) return "Ждёт загрузку файла";
  if (status === "failed" && errorCode?.includes("manual_sensitive_data_required")) return "Ждёт ручную отправку";
  if (status === "failed" && errorCode?.includes("manual_external_action_required")) return "Ждёт ручной проверки";
  if (status === "failed" && errorCode?.includes("manual_assessment_required")) return "Ждёт самостоятельное выполнение";
  if (status === "failed" && errorCode?.includes("manual_field_required")) return "Ждёт проверки поля";
  if (status === "failed") return "Нужна проверка";
  return "В очереди";
}

function replyStep(status: CandidateCrmReplyTask["status"], errorCode: string | null): string {
  if (status === "answering") return "Готовит ответ в DeepSeek";
  if (status === "waiting_recruiter") return "Ждёт ответа рекрутера";
  if (status === "awaiting_user" && errorCode === "candidate_crm_reply_review_required") return "Ждёт проверки черновика";
  if (status === "awaiting_user") return "Ждёт вашего решения";
  if (status === "sending") return "Отправляет в HH";
  if (status === "reconciling") return "Проверяет, ушёл ли ответ";
  if (status === "blocked_by_questionnaire") return "Сначала заполняет анкету";
  if (status === "sent") return "Ответ отправлен";
  if (status === "satisfied") return "Вы уже ответили";
  if (status === "not_needed") return "Ответ не нужен";
  if (status === "superseded") return "Пришло более новое сообщение";
  if (status === "disabled") return "Отключено для диалога";
  if (status === "dismissed_stale") return "Больше не актуально";
  if (status === "dismissed_by_user") return "Закрыто вами";
  if (status === "retry_wait") return "Ждёт повторную попытку";
  if (status === "failed" && errorCode?.includes("manual_draft_present")) return "Ждёт вашего черновика";
  if (status === "failed") return "Нужна проверка";
  return "В очереди";
}

function byNewest(left: CandidateCrmAutopilotWorkItem, right: CandidateCrmAutopilotWorkItem): number {
  return milliseconds(right.updatedAt) - milliseconds(left.updatedAt) || left.workItemId.localeCompare(right.workItemId);
}

function byQueueOrder(left: CandidateCrmAutopilotWorkItem, right: CandidateCrmAutopilotWorkItem): number {
  if (left.state !== right.state) return QUEUE_STATE_RANK[left.state as keyof typeof QUEUE_STATE_RANK] - QUEUE_STATE_RANK[right.state as keyof typeof QUEUE_STATE_RANK];
  if (left.kind !== right.kind) return left.kind === "reply" ? -1 : 1;
  return milliseconds(left.detectedAt) - milliseconds(right.detectedAt) || left.workItemId.localeCompare(right.workItemId);
}

function failureUserAction(status: CandidateCrmQuestionnaireTask["status"] | CandidateCrmReplyTask["status"], errorCode: string | null): CandidateCrmAutopilotWorkItem["userAction"] {
  if (status === "failed" && errorCode?.includes("manual_draft_present")) return "review_draft";
  if (status === "failed" && (errorCode?.includes("manual_file_upload_required") || errorCode?.includes("manual_field_required") || errorCode?.includes("manual_sensitive_data_required") || errorCode?.includes("manual_external_action_required") || errorCode?.includes("manual_assessment_required"))) return "complete_form";
  if (status === "failed" && errorCode?.includes("deepseek_missing")) return "login_deepseek";
  if (status === "failed" && errorCode?.includes("login_required")) return "login";
  return status === "failed" || status === "retry_wait" ? "retry" : "none";
}

function isSameLocalDay(value: string, now: string): boolean {
  const left = new Date(value);
  const right = new Date(now);
  return Number.isFinite(left.getTime()) && Number.isFinite(right.getTime())
    && left.getFullYear() === right.getFullYear()
    && left.getMonth() === right.getMonth()
    && left.getDate() === right.getDate();
}

function milliseconds(value: string): number {
  const result = Date.parse(value);
  return Number.isFinite(result) ? result : 0;
}

function earliestWake(items: readonly CandidateCrmAutopilotWorkItem[]): string | null {
  return items.map((item) => item.nextAttemptAt).filter((value): value is string => Boolean(value)).sort()[0] ?? null;
}
