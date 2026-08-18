import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Activity,
  BarChart3,
  BriefcaseBusiness,
  CalendarDays,
  CircleAlert,
  LoaderCircle,
  Sparkles,
} from "lucide-react";
import type { CandidateCrmCompany } from "../../domain/candidate-crm/CandidateCrmSnapshot";
import type {
  CandidateCrmFunnelMode,
  CandidateCrmFunnelStageId,
  CandidateCrmFunnelStagePage,
  CandidateCrmFunnelStageQuery,
  CandidateCrmMarketArchetype,
  CandidateCrmMarketCapsuleAnalytics,
  CandidateCrmMarketPercentileBand,
  CandidateCrmMarketShare,
  CandidateCrmSituationAnalytics,
  CandidateCrmSituationPreset,
  CandidateCrmSituationQuery,
  CandidateCrmSituationTimeline,
  CandidateCrmSituationTimelineQuery,
} from "../../domain/candidate-crm/CandidateCrmSituationAnalytics";
import { ProductDialog, ProductDialogContent, ProductDialogTitle } from "../../../../interface/src/shared-ui/product-primitives/ProductDialog";
import type { FitContractRevision } from "../../domain/fit-contract/FitContract";
import { CandidateCrmFitDashboard } from "./CandidateCrmFitDashboard";
import { formatInteger, formatMarketShare, formatPercent } from "./candidateCrmMarketFormat";

type CandidateCrm2SituationProps = {
  analytics: CandidateCrmSituationAnalytics | null;
  companies: CandidateCrmCompany[];
  error: string | null;
  loading: boolean;
  query: CandidateCrmSituationQuery;
  onOpenCompany: (companyId: string) => void;
  onQueryChange: (query: CandidateCrmSituationQuery) => void;
  onRetryAnalysis: () => void;
  onLoadFunnelStage: (query: CandidateCrmFunnelStageQuery) => Promise<CandidateCrmFunnelStagePage | null>;
  onLoadTimeline: (query: CandidateCrmSituationTimelineQuery) => Promise<CandidateCrmSituationTimeline | null>;
};

const STAGE_LABEL: Record<CandidateCrmFunnelStageId, string> = {
  taken_into_work: "Взяли в работу",
  eligible: "Подходят",
  applied: "Откликнулись",
  seen: "Нас увидели",
  replied: "Нам ответили",
  interest: "Есть интерес",
  negotiations: "Переговоры",
  offer: "Предложение",
};

const STAGE_NOTE: Record<CandidateCrmFunnelStageId, string> = {
  taken_into_work: "После фильтров",
  eligible: "Подходит по настройкам или отклик уже был",
  applied: "Отклик подтверждён",
  seen: "Просмотр или контакт",
  replied: "Входящее сообщение",
  interest: "Повторный просмотр или чат без отказа",
  negotiations: "Собеседование подтверждено",
  offer: "Предложение подтверждено",
};

const FUNNEL_STAGE_ORDER = Object.freeze<CandidateCrmFunnelStageId[]>([
  "taken_into_work",
  "eligible",
  "applied",
  "seen",
  "replied",
  "interest",
  "negotiations",
  "offer",
]);

const PRESETS: Array<{ value: CandidateCrmSituationPreset; label: string }> = [
  { value: "7d", label: "7 дней" },
  { value: "30d", label: "30 дней" },
  { value: "90d", label: "90 дней" },
  { value: "all", label: "Всё время" },
];

const MARKET_LABELS: Record<string, string> = {
  OPEN: "Условия ясны",
  VAGUE: "Условия размыты",
  HYPE: "Много обещаний",
  UNKNOWN: "Не сказано",
  REMOTE: "Удалённо",
  HYBRID: "Часть дней в офисе",
  ONSITE: "В офисе",
  FIELD: "С разъездами",
  CHOICE: "Можно выбрать",
  UNSTATED: "Не сказано",
  TIME: "За время",
  ROLE: "За роль",
  STANDBY: "За готовность",
  UNITS: "За объём",
  WINS: "За результат",
  STATED: "Оклад назван",
  ZERO: "Без оклада",
  SILENT: "Оклад не назван",
  remote: "Не удалённо",
  base_pay: "Мало гарантировано",
  no_pure_commission: "Только процент",
  halal: "Не подходит по сфере",
  leverage: "Опыт слабо помогает",
  role_feasible: "Чужая профессия",
  workload: "Тяжёлая нагрузка",
};
const MARKET_STRING_LABELS: Record<string, string> = {
  BOSS: "Зависит от руководителя",
  TEAM: "Зависит от команды",
  CROWD: "Много участников",
  TRAP: "Есть риск",
  FUTURE: "Доход позже",
};
const MARKET_ODDS_LABELS = {
  HIGH: "Высокий",
  MID: "Средний",
  LOW: "Низкий",
  UNKNOWN: "Неясно",
} as const;
const MARKET_BONUS_LABELS: Record<string, string> = {
  OPEN: "ясные условия",
  REMOTE: "удалённо",
  CHOICE: "есть выбор",
  STRONG_FLOOR: "хороший оклад",
  GOOD_ROUTE: "подходит",
  LEVERAGE: "опыт помогает",
};
const MARKET_DIAGNOSTIC_LABELS: Record<string, string> = {
  pay_block_missing: "Не найден разбор денег",
  pay_block_malformed: "Разбор денег повреждён",
  pay_block_invalid: "В разборе денег неверное значение",
  facts_block_missing: "Не найдены факты о работе",
  facts_block_malformed: "Факты о работе повреждены",
  facts_block_invalid: "В фактах о работе неверное значение",
  fit_detail_block_missing: "Не найдена проверка соответствия",
  fit_detail_block_malformed: "Проверка соответствия повреждена",
  fit_detail_block_invalid: "В проверке соответствия неверное значение",
  stage1_blocks_out_of_order: "Части ответа пришли не по порядку",
  pay_ev_not_in_vacancy_text: "Цитата о деньгах не найдена в вакансии",
  facts_ev_not_in_vacancy_text: "Цитата о работе не найдена в вакансии",
  route_checks_conflict: "Итог не совпал с проверками",
};

export function CandidateCrm2Situation({ analytics, companies, error, loading, query, onOpenCompany, onQueryChange, onRetryAnalysis, onLoadFunnelStage, onLoadTimeline }: CandidateCrm2SituationProps) {
  const fitContractHistory = useFitContractHistory(Boolean(analytics?.fitContractTimeline?.segments.length));
  if (loading && !analytics) return <SituationSkeleton />;
  if (!analytics) return <SituationUnavailable error={error} />;

  const hasHistory = analytics.coverage.runtimeSessionCount > 0 || analytics.coverage.crmCollectionCount > 0;
  return (
    <section className="crm2-situation" aria-labelledby="crm2-situation-title" aria-busy={loading || undefined}>
      <header className="crm2-situation-toolbar">
        <h2 id="crm2-situation-title">Как идёт поиск</h2>
        <div className="crm2-situation-freshness" role="status">
          <span data-fresh={analytics.coverage.lastArchivedAt ? "true" : undefined} />
          <span>{analytics.coverage.lastArchivedAt ? `История обновлена ${formatRelative(analytics.coverage.lastArchivedAt)}` : "История пока пуста"}</span>
        </div>
      </header>

      {loading ? <div className="crm2-situation-refreshing" role="status"><LoaderCircle className="spin" size={16} />Обновляем. Пока показаны старые данные.</div> : null}
      {error ? <div className="crm2-situation-warning" role="alert"><CircleAlert size={16} />{error}. Показаны старые данные.</div> : null}
      {!hasHistory ? <SituationFirstRun /> : null}

      <MarketBrief analytics={analytics} onRetry={onRetryAnalysis} />
      <FunnelSection analytics={analytics} query={query} onQueryChange={onQueryChange} onLoadFunnelStage={onLoadFunnelStage} onOpenCompany={onOpenCompany} />
      <TimelineSection analytics={analytics} query={query} onLoadTimeline={onLoadTimeline} />
      <MarketCapsulesSection analytics={analytics} contractHistory={fitContractHistory} />
      <FitContractTimelineSection analytics={analytics} contractHistory={fitContractHistory} />
      <SalarySection analytics={analytics} query={query} onQueryChange={onQueryChange} />
      <PortfolioSection analytics={analytics} companies={companies} query={query} onOpenCompany={onOpenCompany} onQueryChange={onQueryChange} />
    </section>
  );
}

function MarketBrief({ analytics, onRetry }: { analytics: CandidateCrmSituationAnalytics; onRetry: () => void }) {
  const brief = analytics.marketBrief;
  const working = brief.state === "queued" || brief.state === "generating";
  const status = brief.state === "ready" ? "DeepSeek"
    : brief.state === "stale" ? "Предыдущая сводка"
    : brief.state === "failed" ? "Ошибка DeepSeek"
      : working ? "Обновляем…"
        : brief.source === "deterministic" ? "Посчитано на компьютере" : "Нет данных";
  return (
    <section className="crm2-market-brief" data-state={brief.state} aria-labelledby="crm2-market-brief-title">
      <div className="crm2-market-brief-mark" aria-hidden="true">{working ? <LoaderCircle className="spin" size={24} /> : <Sparkles size={24} />}</div>
      <div className="crm2-market-brief-copy">
        <p>{status}</p>
        <h3 id="crm2-market-brief-title">{brief.headline}</h3>
        <ul>{brief.bullets.map((bullet, index) => <li key={`${index}:${bullet}`}>{bullet}</li>)}</ul>
        {brief.state === "failed" ? <button className="crm2-market-brief-retry" type="button" onClick={onRetry}>Повторить анализ</button> : null}
      </div>
      <details className="crm2-coverage-disclosure">
        <summary>Какие данные учтены</summary>
        <div>
          <p>{analytics.coverage.runtimeSessionCount} запусков автооткликов · {analytics.coverage.crmCollectionCount} обновлений</p>
          {brief.includedSessionCount ? <p>Учтено {brief.includedSessionCount}, подробно — {brief.detailedSessionCount}{brief.excludedSessionCount ? `, пропущено — ${brief.excludedSessionCount}` : ""}</p> : null}
          <p>Автоотклики с {analytics.coverage.runtimeStartedAt ? formatDate(analytics.coverage.runtimeStartedAt) : "—"} · история с {analytics.coverage.crmFactStartedAt ? formatDate(analytics.coverage.crmFactStartedAt) : "—"}</p>
          <ul>{analytics.coverage.limitations.map((limitation, index) => <li key={`${index}:${limitation}`}>{limitation}</li>)}</ul>
        </div>
      </details>
    </section>
  );
}

function FunnelSection({ analytics, query, onQueryChange, onLoadFunnelStage, onOpenCompany }: {
  analytics: CandidateCrmSituationAnalytics;
  query: CandidateCrmSituationQuery;
  onQueryChange: (query: CandidateCrmSituationQuery) => void;
  onLoadFunnelStage: (query: CandidateCrmFunnelStageQuery) => Promise<CandidateCrmFunnelStagePage | null>;
  onOpenCompany: (companyId: string) => void;
}) {
  const [stageDialog, setStageDialog] = useState<CandidateCrmFunnelStageId | null>(null);
  const [customVisible, setCustomVisible] = useState(query.range.kind === "custom");
  const [customFrom, setCustomFrom] = useState(() => query.range.kind === "custom" ? formatDateInput(query.range.from) : "");
  const [customTo, setCustomTo] = useState(() => query.range.kind === "custom" ? formatDateInput(query.range.to, true) : "");
  const [customError, setCustomError] = useState<string | null>(null);
  const [expandedDetails, setExpandedDetails] = useState<ReadonlySet<CandidateCrmFunnelStageId>>(() => new Set());
  const stagesById = new Map(analytics.funnel.stages.map((stage) => [stage.stage, stage]));
  const stages = FUNNEL_STAGE_ORDER.map((stageId) => stagesById.get(stageId)).filter((stage) => stage !== undefined);
  const explicitEligible = analytics.funnel.routeDistribution.good + analytics.funnel.routeDistribution.meh;
  const inferredEligible = Math.max(0, (stagesById.get("eligible")?.count ?? 0) - explicitEligible);
  const mode: CandidateCrmFunnelMode = "cohort";
  const hasExpandedDetails = expandedDetails.size > 0;
  const toggleDetails = (stage: CandidateCrmFunnelStageId) => {
    setExpandedDetails((current) => {
      const next = new Set(current);
      if (next.has(stage)) next.delete(stage);
      else next.add(stage);
      return next;
    });
  };

  useEffect(() => {
    if (query.range.kind !== "custom") return;
    setCustomVisible(true);
    setCustomFrom(formatDateInput(query.range.from));
    setCustomTo(formatDateInput(query.range.to, true));
  }, [query.range]);

  const selectRange = (value: CandidateCrmSituationPreset | "custom") => {
    if (value === "custom") {
      setCustomVisible(true);
      setCustomError(null);
      return;
    }
    setCustomVisible(false);
    setCustomError(null);
    onQueryChange({ ...query, range: { kind: "preset", preset: value }, funnelMode: "cohort", companyOffset: 0 });
  };

  const applyCustomRange = () => {
    if (!customFrom || !customTo) return;
    const fromDate = new Date(`${customFrom}T00:00:00`);
    const inclusiveTo = new Date(`${customTo}T00:00:00`);
    if (!Number.isFinite(fromDate.getTime()) || !Number.isFinite(inclusiveTo.getTime()) || inclusiveTo.getTime() < fromDate.getTime()) {
      setCustomError("Дата «По» должна быть не раньше даты «С».");
      return;
    }
    inclusiveTo.setDate(inclusiveTo.getDate() + 1);
    setCustomError(null);
    onQueryChange({ ...query, range: { kind: "custom", from: fromDate.toISOString(), to: inclusiveTo.toISOString() }, funnelMode: "cohort", companyOffset: 0 });
  };

  return (
    <section className="crm2-analytic-section crm2-funnel-section" aria-labelledby="crm2-funnel-title">
      <header className="crm2-funnel-header">
        <SectionHeading
          icon={<BriefcaseBusiness />}
          title="Путь откликов"
          subtitle={formatRange(analytics.range.from, analytics.range.to)}
          id="crm2-funnel-title"
        />
        <label className="crm2-funnel-period">
          <span>Период</span>
          <select
            value={query.range.kind === "preset" ? query.range.preset : "custom"}
            onChange={(event) => selectRange(event.target.value as CandidateCrmSituationPreset | "custom")}
          >
            {PRESETS.map((preset) => <option key={preset.value} value={preset.value}>{preset.label}</option>)}
            <option value="custom">Свой период</option>
          </select>
        </label>
      </header>
      {customVisible ? (
        <div id="crm2-funnel-custom-range" className="crm2-custom-range crm2-funnel-custom-range">
          <label>С<input type="date" value={customFrom} max={customTo || undefined} aria-describedby={customError ? "crm2-funnel-custom-range-error" : undefined} aria-invalid={Boolean(customError)} onChange={(event) => { setCustomFrom(event.target.value); setCustomError(null); }} /></label>
          <label>По<input type="date" value={customTo} min={customFrom || undefined} aria-describedby={customError ? "crm2-funnel-custom-range-error" : undefined} aria-invalid={Boolean(customError)} onChange={(event) => { setCustomTo(event.target.value); setCustomError(null); }} /></label>
          <button type="button" disabled={!customFrom || !customTo} onClick={applyCustomRange}>Применить</button>
          {customError ? <p id="crm2-funnel-custom-range-error" className="crm2-custom-range-error" role="alert">{customError}</p> : null}
        </div>
      ) : null}
      <figure className="crm2-funnel-figure" aria-labelledby="crm2-funnel-caption">
        <div className="crm2-funnel-scroll">
          <div className="crm2-funnel-zones" aria-hidden="true">
            <span>Наши действия</span>
            <span>Ответ работодателей</span>
          </div>
          <ol className="crm2-funnel-bars">
            {stages.map((stage, index) => (
              <li
                key={stage.stage}
                data-has-details={stage.stage === "eligible" || stage.stage === "seen" || stage.stage === "replied" || undefined}
                data-market-boundary={index === 3 || undefined}
              >
                <button
                  type="button"
                  className="crm2-funnel-stage"
                  title={`Показать вакансии на этапе «${STAGE_LABEL[stage.stage]}»`}
                  onClick={() => setStageDialog(stage.stage)}
                >
                  <span className="crm2-funnel-stage-number">{String(index + 1).padStart(2, "0")}</span>
                  <b>{STAGE_LABEL[stage.stage]}</b>
                  <strong>{formatInteger(stage.count)}</strong>
                  <small>{STAGE_NOTE[stage.stage]}</small>
                  <span className="crm2-funnel-conversion">{index === 0 ? "Всего" : `${formatPercent(stage.conversionFromPrevious)} от предыдущего`}</span>
                  {stage.changeVsPreviousPeriod === null ? null : (
                    <span className="crm2-funnel-comparison" data-direction={deltaDirection(stage.changeVsPreviousPeriod)}>
                      {formatDelta(stage.changeVsPreviousPeriod)} к прошлому периоду
                    </span>
                  )}
                  {stage.unknownCount > 0 ? <span className="crm2-funnel-unknown">Не распределено: {formatInteger(stage.unknownCount)}</span> : null}
                </button>
                {stage.stage === "eligible" || stage.stage === "seen" || stage.stage === "replied" ? (
                  <button
                    type="button"
                    className="crm2-funnel-detail-toggle"
                    aria-controls={`crm2-funnel-detail-${stage.stage}`}
                    aria-expanded={expandedDetails.has(stage.stage)}
                    onClick={() => toggleDetails(stage.stage)}
                  >
                    {expandedDetails.has(stage.stage) ? "Свернуть" : "Подробнее"}
                  </button>
                ) : null}
              </li>
            ))}
          </ol>
          {hasExpandedDetails ? (
            <div className="crm2-funnel-details">
              {expandedDetails.has("eligible") ? (
                <section id="crm2-funnel-detail-eligible" data-stage="eligible">
                  <header><b>Результаты оценки</b></header>
                  <FunnelRouteDonut distribution={analytics.funnel.routeDistribution} />
                  <dl className="crm2-funnel-detail-list">
                    <div><dt>Подходят по настройкам</dt><dd>{formatInteger(explicitEligible)}</dd></div>
                    <div><dt>Отклик уже был</dt><dd>{formatInteger(inferredEligible)}</dd></div>
                  </dl>
                </section>
              ) : null}
              {expandedDetails.has("seen") ? (
                <section id="crm2-funnel-detail-seen" data-stage="seen">
                  <header><b>Просмотры резюме</b></header>
                  <FunnelResumeDetails resumes={analytics.resumePerformance} />
                </section>
              ) : null}
              {expandedDetails.has("replied") ? (
                <section id="crm2-funnel-detail-replied" data-stage="replied">
                  <header><b>Сообщения</b></header>
                  <FunnelMessageDetails distribution={analytics.funnel.messageDistribution} />
                </section>
              ) : null}
            </div>
          ) : null}
          <div className="crm2-funnel-outcomes">
            <span>Закрытые</span>
            <dl>
              <div><dt>Отказ</dt><dd>{formatInteger(analytics.funnel.outcomes.rejected)}</dd></div>
              <div><dt>Отозвано</dt><dd>{formatInteger(analytics.funnel.outcomes.withdrawn)}</dd></div>
              <div><dt>Архив</dt><dd>{formatInteger(analytics.funnel.outcomes.archived)}</dd></div>
            </dl>
          </div>
        </div>
        <figcaption id="crm2-funnel-caption" className="sr-only">
          Вакансия учитывается один раз на этапе. Данные на {formatDate(analytics.funnel.asOf)}.
        </figcaption>
        <table className="sr-only">
          <caption>Воронка откликов</caption>
          <thead><tr><th>Этап</th><th>Количество</th><th>Доля от предыдущего этапа</th><th>Не распределено</th></tr></thead>
          <tbody>
            {stages.map((stage, index) => (
              <tr key={stage.stage}>
                <th scope="row">{STAGE_LABEL[stage.stage]}</th>
                <td>{stage.count}</td>
                <td>{index === 0 ? "Всего" : formatPercent(stage.conversionFromPrevious)}</td>
                <td>{stage.unknownCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </figure>
      <ProductDialog open={stageDialog !== null} onOpenChange={(open) => { if (!open) setStageDialog(null); }}>
        <ProductDialogContent className="crm2-stage-dialog">
          <ProductDialogTitle>{stageDialog ? `Этап «${STAGE_LABEL[stageDialog]}»` : ""}</ProductDialogTitle>
          {stageDialog ? (
            <FunnelStageList
              key={`${stageDialog}:${mode}:${analytics.range.from}:${analytics.range.to}`}
              stage={stageDialog}
              mode={mode}
              from={analytics.range.from}
              to={analytics.range.to}
              onLoadFunnelStage={onLoadFunnelStage}
              onOpenCompany={(companyId) => { setStageDialog(null); onOpenCompany(companyId); }}
            />
          ) : null}
        </ProductDialogContent>
      </ProductDialog>
    </section>
  );
}

function FunnelRouteDonut({ distribution }: { distribution: CandidateCrmSituationAnalytics["funnel"]["routeDistribution"] }) {
  const total = distribution.good + distribution.meh + distribution.bad + distribution.errors;
  const degrees = (count: number) => Math.round(count / (total || 1) * 360);
  const pie = `conic-gradient(var(--chart-good) 0 ${degrees(distribution.good)}deg,var(--chart-meh) 0 ${degrees(distribution.good + distribution.meh)}deg,var(--chart-bad) 0 ${degrees(distribution.good + distribution.meh + distribution.bad)}deg,var(--chart-error) 0 360deg)`;
  const rows = [
    ["good", "Подходят", distribution.good],
    ["meh", "Возможно", distribution.meh],
    ["bad", "Не подходят", distribution.bad],
    ["error", "Не оценены", distribution.errors],
  ] as const;
  return (
    <div className="route-chart-block crm2-funnel-route-breakdown">
      <div
        aria-label={`Результаты оценки: подходят ${distribution.good}, возможно ${distribution.meh}, не подходят ${distribution.bad}, не оценены ${distribution.errors}`}
        className="route-pie-chart"
        data-empty={!total || undefined}
        role="img"
        style={total ? { background: pie } : undefined}
      >
        <span aria-hidden="true" className="route-pie-label">
          <strong>{formatInteger(total)}</strong>
          <span>всего</span>
          <small>решений</small>
        </span>
      </div>
      <div className="route-legend" aria-hidden="true">
        {rows.map(([key, label, value]) => (
          <div className="dashboard-row" key={key}>
            <span><i className={`legend-dot ${key}`} />{label}</span>
            <strong>{formatInteger(value)}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

function FunnelResumeDetails({ resumes }: { resumes: CandidateCrmSituationAnalytics["resumePerformance"] }) {
  if (!resumes.length) return <p className="crm2-funnel-detail-empty">Просмотров по резюме пока нет.</p>;
  return (
    <dl className="crm2-funnel-detail-list">
      {resumes.map((resume) => <div key={resume.resumeKey}><dt>{resume.label}</dt><dd>{formatInteger(resume.views)}</dd></div>)}
    </dl>
  );
}

function FunnelMessageDetails({ distribution }: { distribution: CandidateCrmSituationAnalytics["funnel"]["messageDistribution"] }) {
  return (
    <dl className="crm2-funnel-detail-list">
      <div><dt><i data-kind="human" />От людей</dt><dd>{formatInteger(distribution.people)}</dd></div>
      <div><dt><i data-kind="bot" />От ботов</dt><dd>{formatInteger(distribution.bots)}</dd></div>
    </dl>
  );
}

const STAGE_ROW_DATE: Record<CandidateCrmFunnelStageId, (row: CandidateCrmFunnelStagePage["rows"][number]) => string | null> = {
  taken_into_work: (row) => row.evaluatedAt ?? row.appliedAt ?? row.collectedAt,
  eligible: (row) => row.evaluatedAt,
  applied: (row) => row.appliedAt,
  seen: (row) => row.seenAt ?? row.repliedAt ?? row.negotiationsAt ?? row.offerAt,
  replied: (row) => row.repliedAt ?? row.negotiationsAt ?? row.offerAt,
  interest: (row) => row.interestAt ?? row.negotiationsAt ?? row.offerAt,
  negotiations: (row) => row.negotiationsAt ?? row.offerAt,
  offer: (row) => row.offerAt,
};

function FunnelStageList({ stage, mode, from, to, onLoadFunnelStage, onOpenCompany }: {
  stage: CandidateCrmFunnelStageId;
  mode: CandidateCrmFunnelMode;
  from: string;
  to: string;
  onLoadFunnelStage: (query: CandidateCrmFunnelStageQuery) => Promise<CandidateCrmFunnelStagePage | null>;
  onOpenCompany: (companyId: string) => void;
}) {
  const [page, setPage] = useState<CandidateCrmFunnelStagePage | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setPage(null);
    setFailed(false);
    void onLoadFunnelStage({ from, to, stage, mode }).then((result) => {
      if (cancelled) return;
      if (result) setPage(result);
      else setFailed(true);
    });
    return () => { cancelled = true; };
  }, [from, to, stage, mode, onLoadFunnelStage]);

  if (failed) return <div className="crm2-stage-dialog-status" role="alert"><CircleAlert size={16} />Не удалось загрузить список.</div>;
  if (!page) return <div className="crm2-stage-dialog-status" role="status"><LoaderCircle className="spin" size={16} />Загружаем…</div>;
  if (!page.rows.length) return <div className="crm2-stage-dialog-status" role="status">На этом этапе в выбранном периоде вакансий нет.</div>;
  return (
    <div className="crm2-stage-list-wrap">
      <p className="crm2-stage-list-meta">{page.total} вакансий{page.rows.length < page.total ? ` · показано ${page.rows.length}` : ""}</p>
      <ol className="crm2-stage-list">
        {page.rows.map((row) => {
          const stageAt = STAGE_ROW_DATE[stage](row);
          return (
            <li key={row.vacancyKey}>
              <div className="crm2-stage-list-main">
                {row.companyId ? (
                  <button type="button" onClick={() => onOpenCompany(row.companyId!)} title="Открыть карточку компании">{row.vacancyTitle ?? "Вакансия"}</button>
                ) : (
                  <strong>{row.vacancyTitle ?? "Вакансия"}</strong>
                )}
                <small>{row.employerName ?? (row.origin === "autoapply" ? "Автоотклик" : "Компания не найдена")}</small>
              </div>
              <div className="crm2-stage-list-meta-cell">
                {row.route ? <span className="crm2-stage-route" data-route={row.route === "ROUTE_GOOD" ? "good" : row.route === "ROUTE_MEH" ? "meh" : "bad"}>{row.route === "ROUTE_GOOD" ? "Подходит" : row.route === "ROUTE_MEH" ? "Возможно" : "Не подходит"}</span> : null}
                <span className="crm2-stage-origin" data-origin={row.origin}>{row.origin === "provider_observed" ? "С HH.ru" : "Из браузера"}</span>
                <time>{stageAt ? formatDate(stageAt) : "дата неизвестна"}</time>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const TIMELINE_HOUR_MS = 60 * 60 * 1_000;
const TIMELINE_DAY_MS = 24 * TIMELINE_HOUR_MS;
const TIMELINE_HEIGHT = 326;
const TIMELINE_LEFT = 48;
const TIMELINE_RIGHT = 12;
const TIMELINE_TOP = 18;
const TIMELINE_BOTTOM = 48;
const TIMELINE_BUCKET_TARGET_PX = 39;
const TIMELINE_TICK_TARGET_PX = 69;
const TIMELINE_SERIES = [
  { key: "applications", label: "Отклики", kind: "application" },
  { key: "views", label: "Просмотры", kind: "view" },
  { key: "responses", label: "Ответы (не отказы)", kind: "response" },
  { key: "interests", label: "Интерес", kind: "interest" },
] as const;
const TIMELINE_BUCKETS = [
  TIMELINE_HOUR_MS,
  2 * TIMELINE_HOUR_MS,
  3 * TIMELINE_HOUR_MS,
  6 * TIMELINE_HOUR_MS,
  12 * TIMELINE_HOUR_MS,
  TIMELINE_DAY_MS,
  2 * TIMELINE_DAY_MS,
  7 * TIMELINE_DAY_MS,
  14 * TIMELINE_DAY_MS,
  30 * TIMELINE_DAY_MS,
  90 * TIMELINE_DAY_MS,
  180 * TIMELINE_DAY_MS,
  365 * TIMELINE_DAY_MS,
] as const;

type TimelineWindow = { start: number; end: number };
type TimelineSeriesCounts = { applications: number; views: number; responses: number; interests: number };
type TimelineSeriesKey = keyof TimelineSeriesCounts;
type TimelinePoint = TimelineSeriesCounts & { timestamp: number; approximateViews: number };
type TimelineDisplayBucket = TimelineSeriesCounts & { start: number; end: number; approximateViews: number };

function TimelineSection({ analytics, query, onLoadTimeline }: {
  analytics: CandidateCrmSituationAnalytics;
  query: CandidateCrmSituationQuery;
  onLoadTimeline: (input: CandidateCrmSituationTimelineQuery) => Promise<CandidateCrmSituationTimeline | null>;
}) {
  const [timeline, setTimeline] = useState<CandidateCrmSituationTimeline | null>(null);
  const [failed, setFailed] = useState(false);
  const rangeFrom = analytics.range.from;
  const rangeTo = analytics.range.to;

  useEffect(() => {
    let cancelled = false;
    let retryTimer: number | null = null;
    let misses = 0;
    setFailed(false);
    const load = async () => {
      const result = await onLoadTimeline({ from: rangeFrom, to: rangeTo, bucketMinutes: 60 });
      if (cancelled) return;
      if (result) {
        setTimeline(result);
        setFailed(false);
        if (result.from === rangeFrom && result.to === rangeTo) return;
      } else {
        misses += 1;
        if (misses >= 2) setFailed(true);
      }
      retryTimer = window.setTimeout(load, 2_000);
    };
    void load();
    return () => {
      cancelled = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [rangeFrom, rangeTo, onLoadTimeline]);

  const hasFacts = timeline ? timeline.buckets.length > 0 || timeline.sessions.length > 0 : false;
  return (
    <section className="crm2-analytic-section crm2-timeline-section" aria-labelledby="crm2-timeline-title">
      <SectionHeading
        icon={<Activity />}
        title="Лента активности"
        id="crm2-timeline-title"
      />
      {timeline ? hasFacts ? <TimelineChart timeline={timeline} timeZone={query.timeZone} /> : <MetricEmpty icon={<Activity />} text="Нет откликов и реакций." />
        : failed ? <MetricEmpty icon={<Activity />} text="Лента недоступна." />
          : <div className="crm2-timeline-loading" role="status"><LoaderCircle className="spin" size={16} />Загружаем историю…</div>}
    </section>
  );
}

function TimelineChart({ timeline, timeZone }: {
  timeline: CandidateCrmSituationTimeline;
  timeZone: string;
}) {
  const chartRef = useRef<HTMLDivElement>(null);
  const drag = useRef({ active: false, x: 0, view: { start: 0, end: 0 } });
  const [width, setWidth] = useState(960);
  const [visibleSeries, setVisibleSeries] = useState<Record<TimelineSeriesKey, boolean>>({
    applications: true,
    views: true,
    responses: true,
    interests: true,
  });
  const extent = useMemo<TimelineWindow>(() => ({ start: Date.parse(timeline.from), end: Date.parse(timeline.to) }), [timeline.from, timeline.to]);
  const [view, setView] = useState(extent);
  const activeView = constrainTimelineWindow(view, extent);
  const plotWidth = Math.max(240, width - TIMELINE_LEFT - TIMELINE_RIGHT);
  const plotHeight = TIMELINE_HEIGHT - TIMELINE_TOP - TIMELINE_BOTTOM;
  const points = useMemo<TimelinePoint[]>(() => timeline.buckets.map((bucket) => ({
    timestamp: Date.parse(bucket.bucketStart),
    applications: bucket.applications,
    views: bucket.resumeViews + bucket.approximateResumeViews,
    approximateViews: bucket.approximateResumeViews,
    responses: bucket.responses,
    interests: bucket.interests,
  })), [timeline.buckets]);
  const { buckets, bucketMs } = useMemo(
    () => aggregateTimelineBuckets(points, activeView, plotWidth, timeline.bucketMinutes * 60_000),
    [activeView, plotWidth, points, timeline.bucketMinutes],
  );
  const formatters = useMemo(() => timelineFormatters(timeZone), [timeZone]);

  useEffect(() => setView(extent), [extent]);
  useEffect(() => {
    const element = chartRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(320, entry!.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const element = chartRef.current;
    if (!element) return;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        setView((current) => panTimelineWindow(current, event.deltaX / plotWidth * (current.end - current.start), extent));
        return;
      }
      const rect = element.getBoundingClientRect();
      const anchor = clampTimeline((event.clientX - rect.left - TIMELINE_LEFT) / plotWidth, 0, 1);
      setView((current) => zoomTimelineWindow(current, Math.exp(event.deltaY * .0015), anchor, extent));
    };
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [extent, plotWidth]);

  const span = activeView.end - activeView.start;
  const x = (time: number) => TIMELINE_LEFT + (time - activeView.start) / span * plotWidth;
  const enabledSeries = TIMELINE_SERIES.filter((series) => visibleSeries[series.key]);
  const maximum = Math.max(1, ...buckets.flatMap((bucket) => enabledSeries.map((series) => bucket[series.key])));
  const ticks = makeTimelineTicks(activeView, plotWidth);
  const weekends = useMemo(() => timelineWeekendBands(activeView, formatters.zonedParts), [activeView, formatters.zonedParts]);
  const sessions = useMemo(() => timeline.sessions.map((session) => ({
    ...session,
    start: Date.parse(session.startedAt),
    end: session.endedAt ? Date.parse(session.endedAt) : extent.end,
  })).filter((session) => session.end > activeView.start && session.start < activeView.end), [activeView, extent.end, timeline.sessions]);
  const totals = buckets.reduce((sum, bucket) => ({
    applications: sum.applications + bucket.applications,
    views: sum.views + bucket.views,
    responses: sum.responses + bucket.responses,
    interests: sum.interests + bucket.interests,
  }), { applications: 0, views: 0, responses: 0, interests: 0 });
  const bucketGeometry = (bucket: TimelineDisplayBucket) => {
    const bucketX = Math.max(TIMELINE_LEFT, x(bucket.start));
    const bucketEnd = Math.min(TIMELINE_LEFT + plotWidth, x(bucket.end));
    const slotWidth = Math.max(1, bucketEnd - bucketX);
    const gap = slotWidth > 34 ? 2 : 1;
    const count = Math.max(1, enabledSeries.length);
    const barWidth = Math.max(1, Math.min(8, (slotWidth * .82 - gap * (count - 1)) / count));
    const groupWidth = barWidth * count + gap * (count - 1);
    return { barWidth, gap, groupX: bucketX + (slotWidth - groupWidth) / 2 };
  };

  return (
    <figure className="crm2-timeline">
      <figcaption className="crm2-timeline-legend">
        <fieldset>
          <legend className="sr-only">Показанные метрики</legend>
          {TIMELINE_SERIES.map((series) => (
            <label key={series.key} data-kind={series.kind}>
              <input
                type="checkbox"
                checked={visibleSeries[series.key]}
                onChange={(event) => setVisibleSeries((current) => ({ ...current, [series.key]: event.target.checked }))}
              />
              <i aria-hidden="true" data-kind={series.kind} />
              <span>{series.label}</span>
            </label>
          ))}
        </fieldset>
        <span><i data-kind="session" />Автоотклики</span>
      </figcaption>
      <div
        ref={chartRef}
        className="crm2-timeline-plot"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          drag.current = { active: true, x: event.clientX, view: activeView };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (!drag.current.active) return;
          const delta = event.clientX - drag.current.x;
          setView(panTimelineWindow(drag.current.view, -delta / plotWidth * (drag.current.view.end - drag.current.view.start), extent));
        }}
        onPointerUp={(event) => {
          drag.current.active = false;
          event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={() => { drag.current.active = false; }}
      >
        <svg
          viewBox={`0 0 ${width} ${TIMELINE_HEIGHT}`}
          width="100%"
          height={TIMELINE_HEIGHT}
          role="img"
          aria-labelledby="crm2-timeline-chart-title crm2-timeline-chart-desc"
        >
          <title id="crm2-timeline-chart-title">Хронология откликов и реакции рынка</title>
          <desc id="crm2-timeline-chart-desc">
            {`${totals.applications} откликов, ${totals.views} просмотров, ${totals.responses} ответов без отказов, ${totals.interests} проявлений интереса.`}
          </desc>
          <defs><clipPath id="crm2-timeline-clip"><rect x={TIMELINE_LEFT} y={TIMELINE_TOP} width={plotWidth} height={plotHeight} /></clipPath></defs>
          <g clipPath="url(#crm2-timeline-clip)">
            {weekends.map((weekend) => <rect key={weekend.start} className="crm2-tl-weekend" x={x(weekend.start)} y={TIMELINE_TOP} width={x(weekend.end) - x(weekend.start)} height={plotHeight} rx="12" />)}
            {[0, .25, .5, .75, 1].map((ratio) => {
              const y = TIMELINE_TOP + plotHeight * (1 - ratio);
              return <line key={ratio} className="crm2-tl-grid" x1={TIMELINE_LEFT} x2={TIMELINE_LEFT + plotWidth} y1={y} y2={y} />;
            })}
            {buckets.map((bucket) => {
              const { barWidth, gap, groupX } = bucketGeometry(bucket);
              const title = timelineBucketTitle(bucket, bucketMs, formatters);
              return (
                <g key={bucket.start}>
                  {enabledSeries.map((series, index) => {
                    const value = bucket[series.key];
                    if (!value) return null;
                    const height = value / maximum * plotHeight;
                    return <rect key={series.key} className="crm2-tl-segment" data-kind={series.kind} x={groupX + index * (barWidth + gap)} y={TIMELINE_TOP + plotHeight - height} width={barWidth} height={Math.max(1, height)} rx={barWidth / 2}><title>{title}</title></rect>;
                  })}
                </g>
              );
            })}
            {enabledSeries.map((series, index) => {
              const linePoints = buckets.map((bucket) => {
                const { barWidth, gap, groupX } = bucketGeometry(bucket);
                const lineX = groupX + index * (barWidth + gap) + barWidth / 2;
                const lineY = TIMELINE_TOP + plotHeight - bucket[series.key] / maximum * plotHeight;
                return `${lineX},${lineY}`;
              }).join(" ");
              return buckets.length > 1 ? <polyline key={series.key} className="crm2-tl-trend" data-kind={series.kind} points={linePoints} /> : null;
            })}
          </g>
          {[0, .25, .5, .75, 1].map((ratio) => <text key={ratio} className="crm2-tl-y-label" x={TIMELINE_LEFT - 8} y={TIMELINE_TOP + plotHeight * (1 - ratio) + 3} textAnchor="end">{Math.round(maximum * ratio)}</text>)}
          {ticks.map((tick) => <text key={tick} className="crm2-tl-x-label" x={x(tick)} y={TIMELINE_TOP + plotHeight + 24} textAnchor="middle">{formatTimelineTick(tick, span, formatters)}</text>)}
          {buckets.map((bucket) => {
            const matching = sessions.filter((session) => session.end > bucket.start && session.start < bucket.end);
            if (!matching.length) return null;
            const start = Math.max(TIMELINE_LEFT, x(bucket.start));
            const end = Math.min(TIMELINE_LEFT + plotWidth, x(bucket.end));
            return <rect key={bucket.start} className="crm2-tl-session-frame" x={start} y={TIMELINE_TOP + plotHeight + 4} width={Math.max(4, end - start - 2)} height="9" rx="4.5"><title>{matching.map((session) => `Автоотклики: ${formatters.dateTime.format(new Date(session.start))}–${formatters.dateTime.format(new Date(session.end))}`).join(" · ")}</title></rect>;
          })}
        </svg>
      </div>
    </figure>
  );
}

function aggregateTimelineBuckets(points: TimelinePoint[], view: TimelineWindow, plotWidth: number, sourceBucketMs: number): { buckets: TimelineDisplayBucket[]; bucketMs: number } {
  const target = (view.end - view.start) / Math.max(1, plotWidth / TIMELINE_BUCKET_TARGET_PX);
  const bucketMs = Math.max(sourceBucketMs, TIMELINE_BUCKETS.find((candidate) => candidate >= target) ?? TIMELINE_BUCKETS.at(-1)!);
  const first = Math.floor(view.start / bucketMs) * bucketMs;
  const buckets: TimelineDisplayBucket[] = [];
  for (let start = first; start < view.end; start += bucketMs) buckets.push({ start, end: start + bucketMs, applications: 0, views: 0, approximateViews: 0, responses: 0, interests: 0 });
  for (const point of points) {
    if (point.timestamp < view.start || point.timestamp >= view.end) continue;
    const bucket = buckets[Math.floor((point.timestamp - first) / bucketMs)];
    if (!bucket) continue;
    bucket.applications += point.applications;
    bucket.views += point.views;
    bucket.approximateViews += point.approximateViews;
    bucket.responses += point.responses;
    bucket.interests += point.interests;
  }
  return { buckets, bucketMs };
}

function zoomTimelineWindow(view: TimelineWindow, factor: number, anchor: number, extent: TimelineWindow): TimelineWindow {
  const span = Math.min(extent.end - extent.start, Math.max(6 * TIMELINE_HOUR_MS, (view.end - view.start) * factor));
  const clampedAnchor = clampTimeline(anchor, 0, 1);
  const anchorTime = view.start + (view.end - view.start) * clampedAnchor;
  return constrainTimelineWindow({ start: anchorTime - span * clampedAnchor, end: anchorTime + span * (1 - clampedAnchor) }, extent);
}

function panTimelineWindow(view: TimelineWindow, deltaMs: number, extent: TimelineWindow): TimelineWindow {
  return constrainTimelineWindow({ start: view.start + deltaMs, end: view.end + deltaMs }, extent);
}

function constrainTimelineWindow(view: TimelineWindow, extent: TimelineWindow): TimelineWindow {
  const span = view.end - view.start;
  if (span >= extent.end - extent.start) return extent;
  if (view.start < extent.start) return { start: extent.start, end: extent.start + span };
  if (view.end > extent.end) return { start: extent.end - span, end: extent.end };
  return view;
}

function makeTimelineTicks(view: TimelineWindow, plotWidth: number): number[] {
  const target = (view.end - view.start) / Math.max(3, plotWidth / TIMELINE_TICK_TARGET_PX);
  const step = TIMELINE_BUCKETS.find((candidate) => candidate >= target) ?? TIMELINE_BUCKETS.at(-1)!;
  const ticks: number[] = [];
  for (let time = Math.ceil(view.start / step) * step; time < view.end; time += step) ticks.push(time);
  return ticks;
}

function timelineFormatters(timeZone: string) {
  return {
    date: new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", timeZone }),
    dateTime: new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }),
    time: new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }),
    weekday: new Intl.DateTimeFormat("ru-RU", { weekday: "short", timeZone }),
    dateKey: new Intl.DateTimeFormat("en-US", { year: "numeric", month: "2-digit", day: "2-digit", timeZone }),
    zonedParts: new Intl.DateTimeFormat("en-US", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone }),
  };
}

function formatTimelineTick(timestamp: number, span: number, formatters: ReturnType<typeof timelineFormatters>): string {
  const date = new Date(timestamp);
  const weekday = titleCase(formatters.weekday.format(date).replace(".", ""));
  const day = formatters.date.format(date).replace(".", "");
  const time = formatters.time.format(date);
  return span <= 3 * TIMELINE_DAY_MS ? time === "00:00" ? `${day} · ${weekday} · ${time}` : time : `${day} · ${weekday}`;
}

function timelineBucketTitle(bucket: TimelineDisplayBucket, bucketMs: number, formatters: ReturnType<typeof timelineFormatters>): string {
  const start = new Date(bucket.start);
  const period = bucketMs >= TIMELINE_DAY_MS
    ? formatters.date.format(start)
    : `${formatters.date.format(start)}, ${formatters.time.format(start)}–${formatters.time.format(new Date(bucket.end))}`;
  const values = TIMELINE_SERIES.filter((series) => bucket[series.key]).map((series) => `${series.label}: ${bucket[series.key]}`);
  if (bucket.approximateViews) values.push(`просмотров без точного часа: ${bucket.approximateViews}`);
  return `${period}\n${values.join(" · ") || "Событий нет"}`;
}

function timelineWeekendBands(view: TimelineWindow, zonedParts: Intl.DateTimeFormat): Array<{ start: number; end: number }> {
  const dateKey = (timestamp: number) => {
    const parts = zonedParts.formatToParts(new Date(timestamp));
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
    return `${part("year")}-${part("month")}-${part("day")}`;
  };
  const bands: Array<{ start: number; end: number }> = [];
  let key = addTimelineDays(dateKey(view.start), -1);
  const maximumDays = Math.ceil((view.end - view.start) / TIMELINE_DAY_MS) + 4;
  for (let index = 0; index < maximumDays; index += 1) {
    const next = addTimelineDays(key, 1);
    const start = zonedDateStart(key, zonedParts);
    const end = zonedDateStart(next, zonedParts);
    const day = new Date(`${key}T12:00:00Z`).getUTCDay();
    if ((day === 0 || day === 6) && end > view.start && start < view.end) bands.push({ start, end });
    if (start > view.end) break;
    key = next;
  }
  return bands;
}

function zonedDateStart(dateKey: string, formatter: Intl.DateTimeFormat): number {
  const [year, month, day] = dateKey.split("-").map(Number);
  const target = Date.UTC(year!, month! - 1, day!);
  let guess = target;
  for (let index = 0; index < 3; index += 1) {
    const parts = formatter.formatToParts(new Date(guess));
    const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value ?? 0);
    const localAsUtc = Date.UTC(value("year"), value("month") - 1, value("day"), value("hour"), value("minute"), value("second"));
    guess += target - localAsUtc;
  }
  return guess;
}

function addTimelineDays(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year!, month! - 1, day! + days)).toISOString().slice(0, 10);
}

function titleCase(value: string): string {
  return value ? value[0]!.toUpperCase() + value.slice(1) : value;
}

function clampTimeline(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function SalarySection({ analytics, query, onQueryChange }: { analytics: CandidateCrmSituationAnalytics; query: CandidateCrmSituationQuery; onQueryChange: (query: CandidateCrmSituationQuery) => void }) {
  const maximum = Math.max(1, ...analytics.salary.bins.map((bin) => bin.count));
  return (
    <section className="crm2-analytic-section crm2-salary-section" aria-labelledby="crm2-salary-title">
      <SectionHeading icon={<BarChart3 />} title="Зарплаты рынка" id="crm2-salary-title" />
      <fieldset className="crm2-inline-toggle">
        <legend className="sr-only">Какие вакансии учитывать</legend>
        <button type="button" aria-pressed={query.salaryScope === "good"} onClick={() => onQueryChange({ ...query, salaryScope: "good" })}>Подходят</button>
        <button type="button" aria-pressed={query.salaryScope === "good_and_meh"} onClick={() => onQueryChange({ ...query, salaryScope: "good_and_meh" })}>Подходят и возможны</button>
      </fieldset>
      {analytics.salary.bins.length ? (
        <figure className="crm2-histogram" aria-label={`Распределение ${analytics.salary.knownCount} известных зарплат. Зарплата посередине ${formatMoney(analytics.salary.median)}.`}>
          <div className="crm2-histogram-bars">
            {analytics.salary.bins.map((bin) => <div key={`${bin.from}-${bin.to}`} role="img" aria-label={`От ${formatMoney(bin.from)} до ${formatMoney(bin.to)}: ${bin.count} вакансий`} title={`${formatMoney(bin.from)} - ${formatMoney(bin.to)}: ${bin.count}`}><strong>{bin.count}</strong><span aria-hidden="true"><i style={{ height: `${bin.count / maximum * 100}%` }} /></span><small>{compactMoney(bin.from)}-{compactMoney(bin.to)}</small></div>)}
          </div>
          <figcaption>Зарплата посередине <strong>{formatMoney(analytics.salary.median)}</strong></figcaption>
        </figure>
      ) : <MetricEmpty icon={<BarChart3 />} text="Нет распознанных зарплат." />}
      <dl className="crm2-salary-coverage">
        <div><dt>Известно</dt><dd>{analytics.salary.knownCount}</dd></div>
        <div><dt>Нет точной суммы</dt><dd>{analytics.salary.unknownCount}</dd></div>
        <div><dt>На руки / до налогов</dt><dd>{analytics.salary.coverage.netCount} / {analytics.salary.coverage.grossCount}</dd></div>
        <div><dt>Только «от» или «до»</dt><dd>{analytics.salary.coverage.openBoundCount}</dd></div>
      </dl>
    </section>
  );
}

function MarketCapsulesSection({ analytics, contractHistory }: { analytics: CandidateCrmSituationAnalytics; contractHistory: FitContractRevision[] }) {
  const market = analytics.marketCapsules;
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  if (!market) return null;
  const odds = ["HIGH", "MID", "LOW", "UNKNOWN"] as const;
  const routes = ["ROUTE_GOOD", "ROUTE_MEH", "ROUTE_BAD"] as const;
  return (
    <section className="crm2-analytic-section crm2-market-capsules" aria-labelledby="crm2-market-capsules-title">
      <SectionHeading icon={<Sparkles />} title="Что в вакансиях" subtitle="Какие сделки предлагает рынок и что из этого подходит вам" id="crm2-market-capsules-title" />
      {market.sampleSize ? (
        <div className="crm2-market-stack">
          <MarketHealthDetails health={market.health} />

          <MarketBlock title="Из чего состоит рынок" subtitle="Какие типовые сделки встречаются чаще" sampleSize={market.portfolio.eligibleCount}>
            {market.portfolio.groups.length ? (
              <>
                <div className="crm2-archetype-strip" role="img" aria-label={`Состав рынка по ${market.portfolio.eligibleCount} вакансиям`}>
                  {market.portfolio.groups.map((group, index) => (
                    <button
                      key={group.key}
                      type="button"
                      data-tail={group.kind === "tail" || undefined}
                      style={{ width: `${Math.max(2, (group.share.weightedShare ?? 0) * 100)}%` }}
                      title={`${group.name}: ${formatMarketShare(group.share)}`}
                      aria-label={`${group.name}: ${formatMarketShare(group.share)}`}
                      onClick={() => setExpandedKey(group.key)}
                    ><span>{index + 1}</span></button>
                  ))}
                </div>
                <div className="crm2-archetype-list">
                  {market.portfolio.groups.map((group, index) => {
                    const expanded = expandedKey === group.key;
                    const leadingFormat = group.formats[0];
                    const floor = group.floorBands.find((band) => band.sufficient);
                    const signal = group.strings[0];
                    return (
                      <article key={group.key} className="crm2-archetype" data-tail={group.kind === "tail" || undefined}>
                        <button type="button" aria-expanded={expanded} aria-controls={`crm2-archetype-${group.key}`} onClick={() => setExpandedKey(expanded ? null : group.key)}>
                          <span className="crm2-archetype-index">{index + 1}</span>
                          <span><strong>{group.name}</strong><small>{[
                            leadingFormat ? MARKET_LABELS[leadingFormat.value] ?? leadingFormat.value : null,
                            floor?.p50 !== null && floor?.p50 !== undefined ? `${formatCurrency(floor.p50, floor.currency)} по центру` : null,
                            signal ? MARKET_STRING_LABELS[signal.value] : null,
                          ].filter(Boolean).join(" · ") || "Подробностей пока мало"}</small></span>
                          <span className="crm2-archetype-share"><strong>{formatMarketShare(group.share)}</strong><small>{formatInteger(group.share.count)} шт.</small></span>
                        </button>
                        {expanded ? <ArchetypeDetails group={group} contractHistory={contractHistory} /> : null}
                      </article>
                    );
                  })}
                </div>
              </>
            ) : <p className="crm2-market-empty">Деньги в вакансиях пока не распознаны.</p>}
          </MarketBlock>

          <MarketBlock title="Прозрачность рынка" subtitle="Насколько честно вакансии объясняют деньги" sampleSize={market.health.payRecognized}>
            <div className="crm2-market-pair">
              <MarketGraph title="Гарантированная часть" subtitle="Назван ли оклад" sampleSize={market.health.payRecognized}>
                <MarketBars rows={market.transparency.guaranteedPart.map((row) => ({
                  key: row.value,
                  label: MARKET_LABELS[row.value] ?? row.value,
                  share: row.share,
                  tone: row.value === "STATED" ? "positive" : row.value === "SILENT" ? "muted" : "warning",
                }))} />
              </MarketGraph>
              <MarketGraph title="Схема оплаты" subtitle="Насколько ясно описаны условия" sampleSize={market.health.payRecognized}>
                <MarketBars rows={market.transparency.trust.map((row) => ({
                  key: row.value,
                  label: MARKET_LABELS[row.value] ?? row.value,
                  share: row.share,
                  tone: row.value === "OPEN" ? "positive" : row.value === "HYPE" ? "warning" : "default",
                }))} />
              </MarketGraph>
            </div>
          </MarketBlock>

          <MarketBlock title="Сколько гарантируют" subtitle="Где середина и разброс названных окладов" sampleSize={market.guaranteedFloor.bands.reduce((sum, band) => sum + band.sampleSize, 0)}>
            {market.guaranteedFloor.bands.length
              ? <div className="crm2-percentile-list">{market.guaranteedFloor.bands.map((band) => <PercentileBand key={band.currency} band={band} />)}</div>
              : <p className="crm2-market-empty">Положительный оклад пока не назван.</p>}
            <p className="crm2-market-footnote">Оклад не назван: {formatInteger(market.guaranteedFloor.silentCount)} · без оклада: {formatInteger(market.guaranteedFloor.zeroCount)}</p>
          </MarketBlock>

          <MarketBlock title="Что это значит для меня" subtitle="Каждое ваше требование — своей меркой, по всем разобранным вакансиям" sampleSize={market.health.fitDetailRecognized} personal>
            <CandidateCrmFitDashboard stats={market.personal.checkStats} />
            {/* Прошлые ревизии контракта на дашборд не попадают — там нельзя
                смешивать разные критерии, — но остаются здесь одной полосой. */}
            {market.personal.checkFailRates.some((row) => row.contractRev !== market.personal.checkStats[0]?.contractRev) ? (
              <MarketGraph title="Провалы по всем ревизиям требований" subtitle="Включая те, что вы уже поменяли" sampleSize={market.health.fitDetailRecognized}>
                <MarketBars rows={market.personal.checkFailRates.map((row) => ({
                  key: `${row.contractRev ?? "legacy"}:${row.check}`,
                  label: fitContractCheckLabel(contractHistory, row.contractRev, row.check),
                  share: row.share,
                  tone: "warning",
                }))} />
              </MarketGraph>
            ) : null}
            <MarketGraph title="Шанс и итог" subtitle="Как оценка шанса связана с решением" sampleSize={market.personal.oddsVsRoute.reduce((sum, cell) => sum + cell.count, 0)}>
              <div className="crm2-odds-table" role="table" aria-label="Шанс и итог оценки">
                <div role="row"><span role="columnheader" /><strong role="columnheader">Подходит</strong><strong role="columnheader">Возможно</strong><strong role="columnheader">Не подходит</strong></div>
                {odds.map((odd) => <div role="row" key={odd}><strong role="rowheader">{MARKET_ODDS_LABELS[odd]}</strong>{routes.map((route) => <span role="cell" key={route}>{formatInteger(market.personal.oddsVsRoute.find((cell) => cell.odds === odd && cell.route === route)?.count ?? 0)}</span>)}</div>)}
              </div>
            </MarketGraph>
            <MarketGraph title="Цели недели" subtitle="Вакансии без провалов с самыми сильными плюсами" sampleSize={market.personal.targets.length}>
              {market.personal.targets.length ? (
                <ol className="crm2-target-list">
                  {market.personal.targets.map((target) => (
                    <li key={target.lookupKey}>
                      <span>
                        {target.vacancyUrl ? <a href={target.vacancyUrl} target="_blank" rel="noreferrer">{target.vacancyTitle ?? "Вакансия"}</a> : <strong>{target.vacancyTitle ?? "Вакансия"}</strong>}
                        <small>{target.employerName ?? "Компания не указана"} · {target.floor === null || !target.currency ? "оклад не назван" : formatCurrency(target.floor, target.currency)} · {MARKET_LABELS[target.format] ?? target.format}</small>
                        <small>{target.archetypeName}</small>
                      </span>
                      <span className="crm2-target-score">{target.score}</span>
                      <span className="crm2-target-bonuses">{target.bonuses.map((bonus) => <i key={bonus}>{MARKET_BONUS_LABELS[bonus]}</i>)}</span>
                    </li>
                  ))}
                </ol>
              ) : <p className="crm2-market-empty">Подходящих целей пока нет.</p>}
            </MarketGraph>
          </MarketBlock>
        </div>
      ) : <MetricEmpty icon={<Sparkles />} text="Оценённых вакансий пока нет." />}
    </section>
  );
}

function MarketBlock({ title, subtitle, sampleSize, personal, children }: { title: string; subtitle: string; sampleSize: number; personal?: boolean; children: ReactNode }) {
  return (
    <section className="crm2-market-block" data-personal={personal || undefined}>
      <header><div><h4>{title}</h4><p>{subtitle}</p></div><span>n = {formatInteger(sampleSize)}</span></header>
      {children}
    </section>
  );
}

function MarketGraph({ title, subtitle, sampleSize, children }: { title: string; subtitle: string; sampleSize?: number; children: ReactNode }) {
  return <figure className="crm2-market-graph"><figcaption><span><strong>{title}</strong><small>{subtitle}</small></span>{sampleSize === undefined ? null : <i>n = {formatInteger(sampleSize)}</i>}</figcaption>{children}</figure>;
}

// Наверх выходит одна спокойная строка: сколько вакансий осталось без части данных.
// Счётчики распознавания и коды разбора — внутри, под подписью для поддержки.
function MarketHealthDetails({ health }: { health: CandidateCrmMarketCapsuleAnalytics["health"] }) {
  const total = health.totalEvaluated;
  const incomplete = Math.max(0, total - Math.min(health.payRecognized, health.factsRecognized, health.fitDetailRecognized));
  if (!incomplete) return null;
  return (
    <details className="crm2-market-health">
      <summary>Для части вакансий не хватило данных: {formatInteger(incomplete)} из {formatInteger(total)}</summary>
      <div>
        <h4>Подробности для поддержки</h4>
        <p>Оценено {formatInteger(total)} · деньги распознаны {formatInteger(health.payRecognized)} · факты {formatInteger(health.factsRecognized)} · соответствие {formatInteger(health.fitDetailRecognized)}</p>
        {health.diagnostics.length ? (
          <MarketBars rows={health.diagnostics.map(({ code, share }) => ({
            key: code,
            label: MARKET_DIAGNOSTIC_LABELS[code] ?? code,
            share,
            tone: "muted",
          }))} />
        ) : <p className="crm2-market-empty">Ошибок распознавания нет.</p>}
      </div>
    </details>
  );
}

function MarketBars({ rows }: { rows: Array<{ key: string; label: string; share: CandidateCrmMarketShare; tone: "positive" | "warning" | "muted" | "default" }> }) {
  return rows.length && rows.some((row) => row.share.denominator > 0) ? (
    <ol className="crm2-market-bars">
      {rows.map((row) => <li key={row.key} data-tone={row.tone}>
        <span>{row.label}</span>
        <i aria-hidden="true"><b style={{ width: `${Math.max(row.share.count ? 2 : 0, (row.share.weightedShare ?? 0) * 100)}%` }} /></i>
        <strong>{formatMarketShare(row.share)}</strong>
      </li>)}
    </ol>
  ) : <p className="crm2-market-empty">Нет данных.</p>;
}

function ArchetypeDetails({ group, contractHistory }: { group: CandidateCrmMarketArchetype; contractHistory: FitContractRevision[] }) {
  return (
    <div className="crm2-archetype-details" id={`crm2-archetype-${group.key}`}>
      <div className="crm2-market-pair">
        <MarketGraph title="Формат работы" subtitle="Только вакансии, где формат удалось прочитать" sampleSize={group.formats[0]?.share.denominator ?? 0}>
          <MarketBars rows={group.formats.map((row) => ({ key: row.value, label: MARKET_LABELS[row.value] ?? row.value, share: row.share, tone: row.value === "UNSTATED" ? "muted" : "positive" }))} />
        </MarketGraph>
        <MarketGraph title="Сигналы в тексте" subtitle="Сигналы пересекаются, сумма может превышать 100%" sampleSize={group.share.count}>
          <MarketBars rows={group.strings.map((row) => ({ key: row.value, label: MARKET_STRING_LABELS[row.value], share: row.share, tone: row.value === "TRAP" ? "warning" : "default" }))} />
        </MarketGraph>
      </div>
      <MarketGraph title="Гарантированный оклад" subtitle="Середина и разброс положительных сумм" sampleSize={group.floorBands.reduce((sum, band) => sum + band.sampleSize, 0)}>
        {group.floorBands.length ? <div className="crm2-percentile-list">{group.floorBands.map((band) => <PercentileBand key={band.currency} band={band} />)}</div> : <p className="crm2-market-empty">Названных окладов нет.</p>}
      </MarketGraph>
      <MarketGraph title="Что не проходит проверки" subtitle="Доля провалов внутри этого типа сделки" sampleSize={group.checkFailRates[0]?.share.denominator ?? 0}>
        <MarketBars rows={group.checkFailRates.map((row) => ({ key: `${row.contractRev ?? "legacy"}:${row.check}`, label: fitContractCheckLabel(contractHistory, row.contractRev, row.check), share: row.share, tone: "warning" }))} />
      </MarketGraph>
      <div className="crm2-market-gap">
        <p>{group.dreamToFloor.sufficient && group.dreamToFloor.value !== null
          ? `Обещают в ${formatDecimal(group.dreamToFloor.value)} раза больше гарантии`
          : `Рост дохода: мало данных (${group.dreamToFloor.sampleSize} из ${group.dreamToFloor.minimumSampleSize})`}</p>
        {group.advertisedGap.map(({ currency, metric }) => <p key={currency}>{metric.sufficient && metric.value !== null
          ? `Сумма в шапке выше гарантии на ${formatCurrency(metric.value, currency)}`
          : `Разрыв в шапке ${currency}: мало данных (${metric.sampleSize} из ${metric.minimumSampleSize})`}</p>)}
      </div>
    </div>
  );
}

function PercentileBand({ band }: { band: CandidateCrmMarketPercentileBand }) {
  if (!band.sufficient || band.p10 === null || band.p25 === null || band.p50 === null || band.p75 === null || band.p90 === null) {
    return <div className="crm2-percentile-band" data-insufficient="true"><strong>{band.currency}</strong><span>Мало данных: {band.sampleSize} из {band.minimumSampleSize}</span></div>;
  }
  const span = Math.max(1, band.p90 - band.p10);
  const innerLeft = (band.p25 - band.p10) / span * 100;
  const innerWidth = Math.max(1, (band.p75 - band.p25) / span * 100);
  const median = (band.p50 - band.p10) / span * 100;
  return (
    <div className="crm2-percentile-band">
      <header><strong>{band.currency}</strong><span>n = {band.sampleSize}</span></header>
      <div className="crm2-percentile-track" aria-label={`${band.currency}: от ${formatInteger(band.p10)} до ${formatInteger(band.p90)}, середина ${formatInteger(band.p50)}`}>
        <i style={{ left: `${innerLeft}%`, width: `${innerWidth}%` }} /><b style={{ left: `${median}%` }} />
      </div>
      <footer><span>{formatCurrency(band.p10, band.currency)}</span><strong>{formatCurrency(band.p50, band.currency)}</strong><span>{formatCurrency(band.p90, band.currency)}</span></footer>
    </div>
  );
}

function FitContractTimelineSection({ analytics, contractHistory }: { analytics: CandidateCrmSituationAnalytics; contractHistory: FitContractRevision[] }) {
  const timeline = analytics.fitContractTimeline;
  if (!timeline) return null;
  return (
    <section className="crm2-analytic-section crm2-fit-contract-timeline" aria-labelledby="crm2-fit-contract-title">
      <SectionHeading icon={<CalendarDays />} title="Как менялись требования" subtitle="Какие правила вы использовали и что получалось" id="crm2-fit-contract-title" />
      {timeline.segments.length ? (
        <>
          <div className="crm2-contract-axis" aria-label={`${timeline.segments.length} версий требований`}>
            {timeline.segments.map((segment) => <span key={segment.contractRev}>Версия {segment.contractRev}</span>)}
          </div>
          <div className="crm2-contract-segments">
            {timeline.segments.map((segment, index) => {
              const revision = contractHistory.find((candidate) => candidate.contractRev === segment.contractRev);
              const hardLabels = revision?.checks.filter((check) => check.kind === "HARD").map((check) => check.label)
                ?? segment.checks.filter((check) => check.kind === "HARD").map((check) => check.slug);
              return (
                <article key={segment.contractRev}>
                  <header>
                    <strong>Версия {segment.contractRev}</strong>
                    <span>{formatDate(segment.confirmedAt)} — {segment.endsAt ? formatDate(new Date(Date.parse(segment.endsAt) - 1).toISOString()) : "сейчас"}</span>
                  </header>
                  <p>{hardLabels.length ? `Обязательно: ${hardLabels.join(", ")}` : "Обязательных проверок нет."}</p>
                  {index ? <p className="crm2-contract-diff">
                    {segment.addedSlugs.length ? `Добавлено: ${segment.addedSlugs.join(", ")}.` : ""}
                    {segment.removedSlugs.length ? ` Убрано: ${segment.removedSlugs.join(", ")}.` : ""}
                    {!segment.addedSlugs.length && !segment.removedSlugs.length ? "Набор проверок не изменился." : ""}
                  </p> : null}
                  <dl>
                    <div><dt>Оценено</dt><dd>{formatInteger(segment.evaluatedCount)}</dd></div>
                    <div><dt>Подошли</dt><dd>{formatMarketShare(segment.good)}</dd></div>
                    <div><dt>Частый провал</dt><dd>{segment.mostFrequentFail ? `${fitContractCheckLabel(contractHistory, segment.contractRev, segment.mostFrequentFail.slug)} · ${segment.mostFrequentFail.count}` : "нет"}</dd></div>
                  </dl>
                </article>
              );
            })}
          </div>
        </>
      ) : <MetricEmpty icon={<CalendarDays />} text="Подтверждённых версий пока нет." />}
    </section>
  );
}

function useFitContractHistory(enabled: boolean): FitContractRevision[] {
  const [history, setHistory] = useState<FitContractRevision[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void window.nnDesktop.readFitContractHistory().then((result) => {
      if (current && result.ok) setHistory(result.value);
    });
    return () => { current = false; };
  }, [enabled]);
  return history;
}

function fitContractCheckLabel(history: FitContractRevision[], contractRev: number | null, slug: string): string {
  if (contractRev !== null) {
    const label = history.find((contract) => contract.contractRev === contractRev)?.checks.find((check) => check.slug === slug)?.label;
    if (label) return label;
  }
  return MARKET_LABELS[slug] ?? (slug.startsWith("custom_") ? "Своя проверка" : slug);
}

function PortfolioSection({ analytics, companies, query, onOpenCompany, onQueryChange }: { analytics: CandidateCrmSituationAnalytics; companies: CandidateCrmCompany[]; query: CandidateCrmSituationQuery; onOpenCompany: (companyId: string) => void; onQueryChange: (query: CandidateCrmSituationQuery) => void }) {
  const portfolioCopy = analytics.portfolio.assessment === "fragile" ? "Интерес зависит от одной компании."
    : analytics.portfolio.assessment === "concentrated" ? "Одна компания заметно лидирует."
      : analytics.portfolio.assessment === "diversified" ? "Интерес распределён между компаниями."
        : "Подтверждённого интереса нет.";
  const companyById = useMemo(() => new Map(companies.map((company) => [company.companyId, company])), [companies]);
  const companyByRow = (row: CandidateCrmSituationAnalytics["companyRanking"]["rows"][number]) => row.companyId ? companyById.get(row.companyId) ?? null : null;
  return (
    <section className="crm2-analytic-section crm2-portfolio-section" aria-labelledby="crm2-portfolio-title">
      <SectionHeading icon={<BriefcaseBusiness />} title="Компании с интересом" id="crm2-portfolio-title" />
      <div className="crm2-portfolio-summary">
        <div><strong>{analytics.portfolio.activeCompanyCount}</strong><span>активных компаний</span></div>
        <div><strong>{analytics.portfolio.remainingIfLeaderLeaves}</strong><span>кроме самой активной</span></div>
        <div><strong>{analytics.portfolio.effectiveCompanyCount ?? "нет"}</strong><span>примерно равных вариантов</span></div>
        <p>{portfolioCopy}</p>
        <span className="crm2-concentration-line" role="img" aria-label={`Доля самой активной компании ${formatPercent(analytics.portfolio.topCompanyShare)}`}><i style={{ width: `${(analytics.portfolio.topCompanyShare ?? 0) * 100}%` }} /></span>
        <small>Самая активная: {formatPercent(analytics.portfolio.topCompanyShare)}</small>
      </div>
      <div className="crm2-ranking-heading"><h4>Кто заинтересован</h4><span>{analytics.companyRanking.rows.length < analytics.companyRanking.total ? `${analytics.companyRanking.rows.length} из ${analytics.companyRanking.total}` : analytics.companyRanking.total}</span></div>
      {analytics.companyRanking.rows.length ? (
        <div className="crm2-ranking-scroll" role="region" aria-label="Рейтинг компаний" tabIndex={0}>
          <table className="crm2-ranking-table">
            <caption className="sr-only">Рейтинг компаний по просмотрам, сообщениям и достигнутому этапу</caption>
            <thead><tr><th scope="col">Место</th><th scope="col">Компания и причина</th><th scope="col">Этап</th><th scope="col">Просмотры</th><th scope="col">Люди / автоответы</th><th scope="col">В работе</th><th scope="col">Последняя активность</th></tr></thead>
            <tbody>{analytics.companyRanking.rows.map((row) => {
              const company = companyByRow(row);
              return <tr key={row.companyKey} data-band={row.scoreBand} data-active={row.isActive || undefined}>
                <td><strong>{row.rank}</strong></td>
                <th scope="row"><button type="button" disabled={!company} title={company ? "Открыть карточку компании" : "Карточка компании пока недоступна"} onClick={() => company && onOpenCompany(company.companyId)}>{row.label}</button><small>{row.reason}</small></th>
                <td><span>{stageName(row.currentStage, row.bestStage)}</span></td>
                <td>{row.views}</td>
                <td>{row.humanMessages} / {row.botMessages}</td>
                <td>{row.activeOpportunities}</td>
                <td>{row.lastSignalAt ? formatRelative(row.lastSignalAt) : "нет даты"}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      ) : <MetricEmpty icon={<BriefcaseBusiness />} text="Нет компаний с подтверждённым интересом." />}
      {analytics.companyRanking.rows.length < analytics.companyRanking.total && (query.companyLimit ?? 100) < 5_000 ? <button className="crm2-ranking-more" type="button" onClick={() => onQueryChange({ ...query, companyOffset: 0, companyLimit: Math.min(5_000, (query.companyLimit ?? 100) + 100) })}>Показать ещё компании</button> : null}
    </section>
  );
}

function SectionHeading({ icon, id, title, subtitle }: { icon: ReactNode; id: string; title: string; subtitle?: string }) {
  return <header className="crm2-section-heading"><span aria-hidden="true">{icon}</span><div><h3 id={id}>{title}</h3>{subtitle ? <p>{subtitle}</p> : null}</div></header>;
}

function MetricEmpty({ icon, text }: { icon: ReactNode; text: string }) { return <div className="crm2-metric-empty">{icon}<span>{text}</span></div>; }

function SituationSkeleton() { return <section className="crm2-situation crm2-situation-skeleton" aria-label="Загружаем историю"><span /><span /><span /><span /></section>; }
function SituationUnavailable({ error }: { error: string | null }) { return <section className="crm2-situation-unavailable" role={error ? "alert" : "status"}><CircleAlert size={24} /><h2>Данные недоступны</h2><p>{error ?? "История ещё не готова."}</p></section>; }
function SituationFirstRun() { return <div className="crm2-situation-first-run"><CalendarDays size={20} /><strong>История начнёт собираться с этого обновления.</strong></div>; }

function formatDelta(value: number | null): string { if (value === null) return "нет базы"; if (value === 0) return "без изменений"; return `${value > 0 ? "+" : ""}${Math.round(value * 100)}%`; }
function deltaDirection(value: number | null): "up" | "down" | "flat" { return value === null || value === 0 ? "flat" : value > 0 ? "up" : "down"; }
function formatCurrency(value: number, currency: string): string { return `${formatInteger(Math.round(value))}\u00a0${currency}`; }
function formatDecimal(value: number): string { return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(value); }
function formatMoney(value: number | null): string { return value === null ? "нет данных" : new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 }).format(value); }
function compactMoney(value: number): string { return value >= 1_000_000 ? `${(value / 1_000_000).toFixed(value % 1_000_000 ? 1 : 0)}м` : `${Math.round(value / 1_000)}к`; }
function formatDate(value: string): string { return new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", year: "numeric" }).format(new Date(value)); }
function formatDateInput(value: string, endExclusive = false): string { const date = new Date(Date.parse(value) - (endExclusive ? 1 : 0)); const year = date.getFullYear(); const month = String(date.getMonth() + 1).padStart(2, "0"); const day = String(date.getDate()).padStart(2, "0"); return `${year}-${month}-${day}`; }
function formatRange(from: string, to: string): string { return `${formatDate(from)} - ${formatDate(new Date(Date.parse(to) - 1).toISOString())}`; }
function formatRelative(value: string): string { const delta = Date.now() - Date.parse(value); if (!Number.isFinite(delta)) return "нет даты"; const minutes = Math.max(0, Math.round(delta / 60_000)); if (minutes < 1) return "только что"; if (minutes < 60) return `${minutes} мин назад`; const hours = Math.round(minutes / 60); if (hours < 24) return `${hours} ч назад`; return `${Math.round(hours / 24)} дн назад`; }
function stageName(current: string, best: string): string { if (["rejected", "archived", "withdrawn"].includes(current)) return current === "rejected" ? "Отказ" : current === "withdrawn" ? "Отозвано" : "Архив"; const stage = current === "unknown" ? best : current; return stage === "hired" ? "Взяли на работу" : stage === "offer" ? "Предложение" : stage === "interview" ? "Собеседование" : stage === "human_contact" ? "Ответ человека" : stage === "screening" ? "Первичный отбор" : stage === "viewed" ? "Просмотрели" : stage === "applied" ? "Отклик отправлен" : "Нет статуса"; }
