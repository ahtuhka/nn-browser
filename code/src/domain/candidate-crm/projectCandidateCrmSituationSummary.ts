import type {
  CandidateCrmAutopilotAgenda,
  CandidateCrmSituationSummary,
  CandidateCrmSnapshot,
} from "./CandidateCrmSnapshot";
import { candidateCrmAutopilotOwnsAction } from "./projectCandidateCrmAutopilotAgenda";
import { sortCandidateCrmActions } from "./projectCandidateCrm";

export function projectCandidateCrmSituationSummary(input: {
  crm: CandidateCrmSnapshot;
  agenda: CandidateCrmAutopilotAgenda;
  autopilotActive: boolean;
  inputHash: string;
  generatedAt?: string;
}): CandidateCrmSituationSummary {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const { crm, agenda } = input;
  const humanActions = crm.actions.filter((action) => !candidateCrmAutopilotOwnsAction(agenda, action, input.autopilotActive));
  const priorityActions = sortCandidateCrmActions(humanActions, generatedAt).slice(0, 5);
  const pendingAutopilot = input.autopilotActive ? (agenda.current ? 1 : 0) + agenda.next.length : 0;
  const brief: string[] = [];
  if (agenda.current) brief.push(`NN сейчас: ${agenda.current.step.toLocaleLowerCase("ru-RU")}.`);
  if (agenda.needsHelp.length) brief.push(`Нужна ваша помощь: ${pluralize(agenda.needsHelp.length, "задача", "задачи", "задач")}.`);
  if (priorityActions.length) brief.push(`Требуют действия: ${pluralize(humanActions.length, "возможность", "возможности", "возможностей")}.`);
  if (crm.totals.unreadMessages) brief.push(`Непрочитано: ${pluralize(crm.totals.unreadMessages, "сообщение", "сообщения", "сообщений")}.`);
  if (!brief.length && pendingAutopilot) brief.push(`NN продолжит ${pluralize(pendingAutopilot, "задачу", "задачи", "задач")} с ответами работодателям.`);
  if (!brief.length) brief.push(crm.freshness === "empty" ? "После первого обновления здесь появится картина поиска." : "Срочных действий по данным HH сейчас нет.");

  const risks: string[] = [];
  const overdueActionCount = humanActions.filter((action) => action.deadline && Number.isFinite(Date.parse(action.deadline)) && Date.parse(action.deadline) < Date.parse(generatedAt)).length;
  if (overdueActionCount) risks.push(`Есть просроченные действия: ${overdueActionCount}.`);
  if (crm.freshness === "stale") risks.push("Данные HH устарели — перед важным действием обновите CRM.");
  if (crm.freshness === "empty") risks.push("Данные HH ещё не собраны.");
  if (agenda.needsHelp.some((item) => item.state === "failed")) risks.push("Есть задачи с ответами, которые не завершились автоматически.");
  if (agenda.needsHelp.some((item) => item.state === "needs_help")) risks.push("Не хватает данных, чтобы безопасно продолжить ответы.");

  return ensureCandidateCrmSourceTruth({
    source: "deterministic",
    generatedAt,
    inputHash: input.inputHash,
    headline: headline(crm, agenda, humanActions.length, input.autopilotActive),
    brief: brief.slice(0, 4),
    priorityActionIds: priorityActions.map((action) => action.actionId),
    risks,
    evidenceRefs: [...new Set(priorityActions.flatMap((action) => action.evidenceRefs))].slice(0, 20),
  }, crm.sourceCompleteness, crm.sourceOutcomes);
}

export function ensureCandidateCrmSourceTruth(
  summary: CandidateCrmSituationSummary,
  completeness: CandidateCrmSnapshot["sourceCompleteness"],
  sourceOutcomes: CandidateCrmSnapshot["sourceOutcomes"] = [],
): CandidateCrmSituationSummary {
  const incompleteOutcomes = sourceOutcomes.filter((outcome) => outcome.status === "partial" || outcome.status === "failed");
  const historyBackfillOnly = completeness === "partial" && incompleteOutcomes.length > 0 && incompleteOutcomes.every((outcome) => (
    outcome.surface === "chat"
    && outcome.failureKind === null
    && outcome.diagnostics.includes("candidate_crm_quiet_chat_backfill_backlog")
  ));
  if (historyBackfillOnly) {
    const caveat = "Текущие данные проверены; NN порциями догружает старую историю диалогов.";
    const brief = summary.brief.filter((line) => !/(?:срочн[а-яё]*\s+действ[а-яё]*\s+(?:сейчас\s+)?нет|(?:вс[её]|поиск)\s+под\s+контрол)/iu.test(line));
    return {
      ...summary,
      headline: summary.priorityActionIds.length ? summary.headline : "Догружаем историю HH",
      brief: [caveat, ...brief.filter((line) => line !== caveat)].slice(0, 4),
    };
  }
  const caveat = completeness === "partial"
    ? "Проверено не всё: часть данных HH не удалось обновить."
    : completeness === "failed"
      ? "Последняя проверка HH не завершилась — картина может быть неполной."
      : null;
  if (!caveat) return summary;
  const brief = summary.brief.filter((line) => !/(?:срочн[а-яё]*\s+действ[а-яё]*\s+(?:сейчас\s+)?нет|нов[а-яё]*\s+риск[а-яё]*\s+не\s+вид|(?:вс[её]|поиск)\s+под\s+контрол)/iu.test(line));
  return {
    ...summary,
    headline: summary.priorityActionIds.length ? summary.headline : completeness === "partial" ? "Проверено не всё" : "Не удалось проверить HH",
    brief: [caveat, ...brief.filter((line) => line !== caveat)].slice(0, 4),
    risks: [...new Set([caveat, ...summary.risks])].slice(0, 5),
  };
}

function headline(crm: CandidateCrmSnapshot, agenda: CandidateCrmAutopilotAgenda, humanActionCount: number, autopilotActive: boolean): string {
  if (agenda.needsHelp.length) return `Нужно помочь NN с ${pluralize(agenda.needsHelp.length, "задачей", "задачами", "задачами")}`;
  if (autopilotActive && agenda.current) return agenda.current.step;
  if (humanActionCount) return `От вас требуется ${pluralize(humanActionCount, "действие", "действия", "действий")}`;
  if (crm.freshness === "empty") return "Соберём картину вашего поиска";
  if (crm.freshness === "stale") return "Пора обновить данные HH";
  return "Поиск под контролем";
}

function pluralize(value: number, one: string, few: string, many: string): string {
  const remainder100 = Math.abs(value) % 100;
  const remainder10 = remainder100 % 10;
  const word = remainder100 >= 11 && remainder100 <= 14 ? many : remainder10 === 1 ? one : remainder10 >= 2 && remainder10 <= 4 ? few : many;
  return `${value} ${word}`;
}
