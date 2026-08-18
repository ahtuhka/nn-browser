import type { CandidateCrmMarketShare } from "../../domain/candidate-crm/CandidateCrmSituationAnalytics";

/*
  Общие форматтеры рыночных долей. Малая выборка не превращается в проценты:
  «40%» от пяти вакансий обещает точность, которой там нет, поэтому до порога
  доля показывается счётом — «2 из 5».
*/
export function formatInteger(value: number): string {
  return new Intl.NumberFormat("ru-RU").format(value);
}

export function formatPercent(value: number | null): string {
  return value === null ? "нет данных" : `${Math.round(value * 100)}%`;
}

export function formatMarketShare(share: CandidateCrmMarketShare): string {
  return share.presentation === "percent" ? formatPercent(share.weightedShare) : `${formatInteger(share.count)} из ${formatInteger(share.denominator)}`;
}
