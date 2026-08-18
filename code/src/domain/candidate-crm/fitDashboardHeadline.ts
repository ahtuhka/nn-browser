import type { CandidateCrmMarketCheckStat, CandidateCrmMarketShare } from "./CandidateCrmSituationAnalytics";

/*
  Заголовок карточки дашборда.

  Одна и та же статистика читается с двух сторон, и правильная сторона зависит
  от того, зачем человек завёл проверку. Обязательная (HARD) — это то, из-за
  чего вакансия отпадает: интересен провал, «57% не учитывают пользу для
  общества». Желательная (SOFT) — это то, что человек ищет: интересно
  попадание, «27% предполагают карьерный рост».

  Формулировку не сочиняет интерфейс и не спрашивает у модели на каждый показ:
  глагольная фраза написана компилятором один раз и заморожена в ревизии
  контракта. Отрицание получается приставкой «не», ради чего компилятору и
  задан жёсткий формат фразы — глагол в третьем лице множественного числа,
  согласованный со словом «вакансии».
*/
export type FitDashboardHeadline = {
  share: CandidateCrmMarketShare;
  /** Фраза без доли: «не учитывают пользу для общества». */
  text: string;
  tone: "positive" | "warning";
  /** Вторая сторона той же статистики — подписью под заголовком. */
  counterpart: { share: CandidateCrmMarketShare; text: string } | null;
};

type HeadlineStat = Pick<CandidateCrmMarketCheckStat, "kind" | "label" | "phrase" | "met" | "missed">;

export function fitDashboardHeadline(stat: HeadlineStat): FitDashboardHeadline {
  const met = { share: stat.met, text: metText(stat), tone: "positive" as const };
  const missed = { share: stat.missed, text: missedText(stat), tone: "warning" as const };
  /* Ноль по ведущей стороне — не заголовок: «0% не учитывают пользу» прячет
     ровно ту новость, ради которой проверка заведена. Переворачиваем. */
  const preferred = stat.kind === "HARD" ? missed : met;
  const other = preferred === missed ? met : missed;
  const leading = preferred.share.weightedShare === 0 && (other.share.weightedShare ?? 0) > 0 ? other : preferred;
  const trailing = leading === missed ? met : missed;
  return {
    share: leading.share,
    text: leading.text,
    tone: leading.tone,
    counterpart: trailing.share.count > 0 ? { share: trailing.share, text: trailing.text } : null,
  };
}

function metText(stat: HeadlineStat): string {
  return stat.phrase ?? `проходят проверку «${stat.label}»`;
}

function missedText(stat: HeadlineStat): string {
  return stat.phrase ? `не ${stat.phrase}` : `не проходят проверку «${stat.label}»`;
}
