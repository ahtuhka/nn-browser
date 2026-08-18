import type { CandidateCrmMarketCheckStat, CandidateCrmMarketNumberBand, CandidateCrmMarketShare } from "../../domain/candidate-crm/CandidateCrmSituationAnalytics";
import { fitDashboardHeadline } from "../../domain/candidate-crm/fitDashboardHeadline";
import { formatInteger, formatMarketShare } from "./candidateCrmMarketFormat";

/*
  Персональный дашборд соответствия.

  Состав экрана не зашит: карточек ровно столько, сколько проверок человек
  подтвердил в контракте, и в том же порядке важности — обязательные впереди.
  Наполнение карточки выбирает тип измерения: у порога распределение чисел, у
  шкалы ступени, у категории области, у бинарной только доли вердиктов.
  Поэтому один человек видит «57% вакансий не учитывают пользу для общества»,
  а другой — «27% предполагают карьерный рост», и ни одна из этих строк не
  написана в коде.
*/
export function CandidateCrmFitDashboard({ stats }: { stats: CandidateCrmMarketCheckStat[] }) {
  if (!stats.length) {
    return <p className="crm2-market-empty">Вакансий, размеченных по текущим требованиям, ещё нет.</p>;
  }
  return (
    <ol className="crm2-fit-cards">
      {stats.map((stat) => <FitCheckCard key={`${stat.contractRev ?? "legacy"}:${stat.slug}`} stat={stat} />)}
    </ol>
  );
}

function FitCheckCard({ stat }: { stat: CandidateCrmMarketCheckStat }) {
  const headline = fitDashboardHeadline(stat);
  return (
    <li className="crm2-fit-card" data-tone={headline.tone}>
      <header>
        <p className="crm2-fit-headline"><strong>{formatMarketShare(headline.share)}</strong> вакансий {headline.text}</p>
        <span className="crm2-fit-kind">{stat.kind === "HARD" ? "обязательное" : "желательное"}</span>
      </header>
      <ShareTrack share={headline.share} tone={headline.tone} label={headline.text} />
      {headline.counterpart
        ? <p className="crm2-fit-counterpart">{formatMarketShare(headline.counterpart.share)} — {headline.counterpart.text}</p>
        : null}
      <FitCheckBody stat={stat} />
      <footer>
        <span>{stat.label}</span>
        <span>{formatInteger(stat.applicableCount)} вакансий{stat.silent.count ? ` · молчат про это ${formatMarketShare(stat.silent)}` : ""}</span>
      </footer>
    </li>
  );
}

function FitCheckBody({ stat }: { stat: CandidateCrmMarketCheckStat }) {
  if (stat.measurement === "threshold" && stat.numbers) return <NumberBand band={stat.numbers} />;
  if (stat.measurement === "scale" && stat.bands.length) {
    /* Ступени в объявленном контрактом порядке — от худшей к лучшей, а не по
       популярности: шкала читается слева направо, как её задумал компилятор. */
    return <ShareRows rows={stat.bands.map((row, index) => ({
      key: row.band,
      label: row.band,
      share: row.share,
      tone: index === 0 ? "warning" : index === stat.bands.length - 1 ? "positive" : "default",
    }))} />;
  }
  if (stat.measurement === "category" && stat.tags.length) {
    return <ShareRows rows={stat.tags.map((row) => ({ key: row.tag, label: row.tag, share: row.share, tone: "default" }))} />;
  }
  /* Бинарной и составной проверке нечего показать сверх вердиктов. Рисуем их
     только когда есть третье состояние: частичное совпадение или молчание
     вакансии — иначе столбики повторили бы заголовок. */
  return stat.partial.count > 0 || stat.silent.count > 0
    ? <ShareRows rows={[
        { key: "PASS", label: "подходит", share: stat.met, tone: "positive" },
        ...(stat.partial.count > 0 ? [{ key: "PARTIAL", label: "частично", share: stat.partial, tone: "default" as const }] : []),
        { key: "FAIL", label: "не подходит", share: stat.missed, tone: "warning" },
        ...(stat.silent.count > 0 ? [{ key: "UNKNOWN", label: "не сказано", share: stat.silent, tone: "muted" as const }] : []),
      ]} />
    : null;
}

function ShareTrack({ share, tone, label }: { share: CandidateCrmMarketShare; tone: "positive" | "warning" | "default"; label: string }) {
  return (
    <i className="crm2-fit-track" data-tone={tone} role="img" aria-label={`${formatMarketShare(share)} — ${label}`}>
      <b style={{ width: barWidth(share) }} />
    </i>
  );
}

/* Ненулевая доля никогда не рисуется пустой полосой: одна вакансия из тысячи
   всё равно должна быть видна. */
function barWidth(share: CandidateCrmMarketShare): string {
  return `${Math.round(Math.max(share.count ? 2 : 0, (share.weightedShare ?? 0) * 100) * 100) / 100}%`;
}

function ShareRows({ rows }: { rows: Array<{ key: string; label: string; share: CandidateCrmMarketShare; tone: "positive" | "warning" | "muted" | "default" }> }) {
  return (
    <ol className="crm2-market-bars">
      {rows.map((row) => (
        <li key={row.key} data-tone={row.tone}>
          <span>{row.label}</span>
          <i aria-hidden="true"><b style={{ width: barWidth(row.share) }} /></i>
          <strong>{formatMarketShare(row.share)}</strong>
        </li>
      ))}
    </ol>
  );
}

function NumberBand({ band }: { band: CandidateCrmMarketNumberBand }) {
  if (!band.sufficient || band.p10 === null || band.p25 === null || band.p50 === null || band.p75 === null || band.p90 === null) {
    return <p className="crm2-fit-numbers-empty">Чисел пока мало: {formatInteger(band.sampleSize)} из {formatInteger(band.minimumSampleSize)}</p>;
  }
  const span = Math.max(1, band.p90 - band.p10);
  const unit = band.unit ? ` ${band.unit}` : "";
  return (
    <div className="crm2-percentile-band">
      <div
        className="crm2-percentile-track"
        role="img"
        aria-label={`от ${formatInteger(band.p10)} до ${formatInteger(band.p90)}${unit}, середина ${formatInteger(band.p50)}${unit}`}
      >
        <i style={{ left: `${(band.p25 - band.p10) / span * 100}%`, width: `${Math.max(1, (band.p75 - band.p25) / span * 100)}%` }} />
        <b style={{ left: `${(band.p50 - band.p10) / span * 100}%` }} />
      </div>
      <footer>
        <span>{formatInteger(band.p10)}{unit}</span>
        <strong>{formatInteger(band.p50)}{unit}</strong>
        <span>{formatInteger(band.p90)}{unit}</span>
      </footer>
    </div>
  );
}
