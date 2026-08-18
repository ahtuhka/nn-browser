import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowLeft,
  Bot,
  BriefcaseBusiness,
  Building2,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Eye,
  Globe2,
  LayoutDashboard,
  ListTodo,
  Maximize2,
  LoaderCircle,
  MessageSquareText,
  Pencil,
  RefreshCw,
  Radar,
  Save,
  Settings2,
  Sparkles,
  Telescope,
  Trash2,
  UserPlus,
  UserRound,
  X,
} from "lucide-react";
import type {
  CandidateCrmActivityEvent,
  CandidateCrmActivityCursor,
  CandidateCrmBackendSnapshot,
  CandidateCrmCompany,
  CandidateCrmCompanyActivityPage,
  CandidateCrmCompanyInterest,
  CandidateCrmOpportunity,
  CandidateCrmVacancyEvaluation,
} from "../../domain/candidate-crm/CandidateCrmSnapshot";
import {
  DEFAULT_CANDIDATE_CRM_SITUATION_QUERY,
  type CandidateCrmFunnelStagePage,
  type CandidateCrmFunnelStageQuery,
  type CandidateCrmSituationAnalytics,
  type CandidateCrmSituationQuery,
  type CandidateCrmSituationTimeline,
  type CandidateCrmSituationTimelineQuery,
} from "../../domain/candidate-crm/CandidateCrmSituationAnalytics";
import { SettingsDialogContent } from "../../../../interface/external-surfaces/settings-dialog/SettingsDialogContent";
import { createDefaultSettingsDialogState, profileCompletion, type SettingsDialogState } from "../../../../interface/external-surfaces/settings-dialog/settingsDialogModel";
import { persistFixturePreviewSettings, readStoredSettingsSnapshot, subscribeStoredSettings } from "../../../../interface/src/adapters/fixture-preview/fixturePreviewUiStorage";
import { ProductDialog, ProductDialogContent, ProductDialogTitle } from "../../../../interface/src/shared-ui/product-primitives/ProductDialog";
import { ProductBadge, type ProductBadgeTone } from "../../../../interface/src/shared-ui/product-primitives/ProductBadge";
import { CandidateCrm2Situation } from "./CandidateCrm2Situation";
import { FitContractManager } from "../../../../interface/external-surfaces/start-modal-shared/FitContractManager";

type CandidateCrm2View = "self" | "situation" | "actions";
type RepresentativeMutation =
  | { action: "upsert"; representativeId?: string; name: string; role: string; contacts: string }
  | { action: "delete"; representativeId: string };

export type CandidateCrm2WorkspaceProps = {
  compact?: boolean;
  colorScheme: "dark" | "light";
  snapshot: CandidateCrmBackendSnapshot | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  onRefresh: () => void;
  onClose: () => void;
  onOpenFull?: () => void;
  onOpenSource: (spaceId: string, url: string) => void;
  companyPendingId: string | null;
  companyResearchPendingId: string | null;
  companyActivityById: Readonly<Record<string, CandidateCrmCompanyActivityPage>>;
  companyActivityLoadingIds: ReadonlySet<string>;
  onLoadCompanyActivity: (companyId: string, after?: CandidateCrmActivityCursor) => void;
  onRefreshCompany: (company: CandidateCrmCompany) => void;
  onSetCompanyWatch: (company: CandidateCrmCompany, enabled: boolean) => void;
  onResearchCompany: (company: CandidateCrmCompany) => void;
  onMutateRepresentative: (company: CandidateCrmCompany, mutation: RepresentativeMutation) => Promise<boolean>;
  onSetAutopilot: (enabled: boolean) => Promise<boolean>;
  onOpenAutopilot: () => void;
  settingsLocked: boolean;
  situation: CandidateCrmSituationAnalytics | null;
  situationError: string | null;
  situationLoading: boolean;
  onLoadSituation: (query: CandidateCrmSituationQuery) => void;
  onRetrySituation: (query: CandidateCrmSituationQuery) => void;
  onLoadFunnelStage: (query: CandidateCrmFunnelStageQuery) => Promise<CandidateCrmFunnelStagePage | null>;
  onLoadSituationTimeline: (query: CandidateCrmSituationTimelineQuery) => Promise<CandidateCrmSituationTimeline | null>;
};

const INTEREST_LABEL: Record<CandidateCrmCompanyInterest, string> = {
  live_interest: "Живой интерес",
  active_process: "Активная вакансия",
  observing: "Наблюдают",
  no_signal: "Без новой активности",
};

const INTEREST_TONE: Record<CandidateCrmCompanyInterest, ProductBadgeTone> = {
  live_interest: "success",
  active_process: "info",
  observing: "warning",
  no_signal: "neutral",
};

export function CandidateCrm2Workspace({ compact = false, colorScheme, snapshot, loading, refreshing, error, onRefresh, onClose, onOpenFull, onOpenSource, companyPendingId, companyResearchPendingId, companyActivityById, companyActivityLoadingIds, onLoadCompanyActivity, onRefreshCompany, onSetCompanyWatch, onResearchCompany, onMutateRepresentative, onSetAutopilot, onOpenAutopilot, settingsLocked, situation, situationError, situationLoading, onLoadSituation, onRetrySituation, onLoadFunnelStage, onLoadSituationTimeline }: CandidateCrm2WorkspaceProps) {
  const [view, setView] = useState<CandidateCrm2View>("situation");
  const mainRef = useRef<HTMLDivElement>(null);
  const companies = snapshot?.crm.companies ?? [];
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(null);
  const [situationCompanyId, setSituationCompanyId] = useState<string | null>(null);
  const [situationQuery, setSituationQuery] = useState<CandidateCrmSituationQuery>(() => ({
    ...DEFAULT_CANDIDATE_CRM_SITUATION_QUERY,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_CANDIDATE_CRM_SITUATION_QUERY.timeZone,
  }));
  const [settingsDraft, setSettingsDraft] = useState<SettingsDialogState>(() => readStoredSettingsSnapshot() ?? createDefaultSettingsDialogState());
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [autopilotPending, setAutopilotPending] = useState(false);
  const selectedCompany = companies.find((company) => company.companyId === selectedCompanyId) ?? null;
  const situationCompany = companies.find((company) => company.companyId === situationCompanyId) ?? null;
  const selectedCompanyActivity = selectedCompany ? companyActivityById[selectedCompany.companyId] : undefined;
  const situationCompanyActivity = situationCompany ? companyActivityById[situationCompany.companyId] : undefined;

  const opportunities = selectedCompany && snapshot
    ? snapshot.crm.opportunities.filter((opportunity) => sameCompany(selectedCompany, opportunity))
    : [];
  const evaluations = selectedCompany && snapshot
    ? snapshot.crm.vacancyEvaluations.filter((evaluation) => sameCompany(selectedCompany, evaluation))
    : [];
  const activityEvents = selectedCompanyActivity?.events ?? [];
  const situationCompanyOpportunities = situationCompany && snapshot
    ? snapshot.crm.opportunities.filter((opportunity) => sameCompany(situationCompany, opportunity))
    : [];
  const situationCompanyEvaluations = situationCompany && snapshot
    ? snapshot.crm.vacancyEvaluations.filter((evaluation) => sameCompany(situationCompany, evaluation))
    : [];
  const situationCompanyActivityEvents = situationCompanyActivity?.events ?? [];
  const crm = snapshot?.crm ?? null;
  const completion = profileCompletion(settingsDraft.candidateProfile);
  const autopilotActive = Boolean(snapshot?.autopilot.enabled && snapshot.autopilot.armed);
  const refreshActive = refreshing || snapshot?.collection.status === "running";

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0, left: 0 });
  }, [selectedCompanyId, view]);

  useEffect(() => {
    for (const companyId of new Set([selectedCompanyId, situationCompanyId].filter((value): value is string => Boolean(value)))) {
      if (!companyActivityById[companyId] && !companyActivityLoadingIds.has(companyId)) onLoadCompanyActivity(companyId);
    }
  }, [companyActivityById, companyActivityLoadingIds, onLoadCompanyActivity, selectedCompanyId, situationCompanyId]);

  useEffect(() => subscribeStoredSettings((settings) => {
    setSettingsDraft(settings ?? createDefaultSettingsDialogState());
    setSettingsDirty(false);
    setSettingsSaved(false);
  }), []);

  useEffect(() => {
    if (view === "situation" && (!situation || !situationMatchesQuery(situation, situationQuery))) onLoadSituation(situationQuery);
  }, [onLoadSituation, situation, situationQuery, view]);

  useEffect(() => {
    if (view !== "situation" || !situationError || !situation || situationMatchesQuery(situation, situationQuery)) return;
    setSituationQuery(queryForSituation(situation, situationQuery.timeZone));
  }, [situation, situationError, situationQuery, view]);

  const selectView = (next: CandidateCrm2View) => {
    setView(next);
    setSelectedCompanyId(null);
    setSituationCompanyId(null);
  };

  const saveSettings = () => {
    persistFixturePreviewSettings(settingsDraft);
    setSettingsDirty(false);
    setSettingsSaved(true);
    void window.nnDesktop.performBrowserAction({ type: "theme", source: settingsDraft.general.themeMode });
  };

  const toggleAutopilot = async () => {
    if (autopilotPending) return;
    setAutopilotPending(true);
    try { await onSetAutopilot(!autopilotActive); } finally { setAutopilotPending(false); }
  };

  return (
    <section id="candidate-crm2-content" className="candidate-crm2" data-compact={compact || undefined} tabIndex={-1} aria-labelledby="candidate-crm2-title">
      <header className="crm2-header">
        <div className="crm2-title-lockup">
          <span aria-hidden="true"><Sparkles size={20} /></span>
          <h1 id="candidate-crm2-title">{view === "self" ? "Я" : view === "situation" ? "Ситуация" : "Действия"}</h1>
        </div>
        <nav className="crm2-primary-nav" aria-label="Разделы поиска работы">
          <button type="button" aria-current={view === "self" ? "page" : undefined} onClick={() => selectView("self")}><UserRound size={16} />Я</button>
          <button type="button" aria-current={view === "situation" ? "page" : undefined} onClick={() => selectView("situation")}><LayoutDashboard size={16} />Ситуация</button>
          <button type="button" aria-current={view === "actions" ? "page" : undefined} onClick={() => selectView("actions")}><ListTodo size={16} />Действия{crm?.totals.openActions ? <span>{crm.totals.openActions}</span> : null}</button>
        </nav>
        <div className="crm2-header-status" aria-live="polite">
          <span data-state={snapshot?.crm.freshness ?? "empty"} />
          <div>
            <strong>{refreshActive ? "Обновляем данные" : `${crm?.totals.activeOpportunities ?? 0} активных вакансий`}</strong>
            <small>{snapshot ? `HH.ru · ${formatRelative(snapshot.crm.sourceUpdatedAt)}` : loading ? "Загружаем данные" : "Данные ещё не загружены"}</small>
          </div>
        </div>
        <div className="crm2-header-actions">
          <FitContractManager candidateProfile={settingsDraft.candidateProfile} disabled={settingsLocked} />
          {onOpenFull ? (
            <button type="button" onClick={onOpenFull} aria-label="Открыть на весь экран" title="Открыть на весь экран">
              <Maximize2 aria-hidden="true" size={16} />
              <span>На весь экран</span>
            </button>
          ) : null}
          <button type="button" onClick={onRefresh} disabled={refreshActive}>
            <RefreshCw aria-hidden="true" size={16} className={refreshActive ? "spin" : undefined} />
            <span>Обновить</span>
          </button>
          <button className="crm2-close" type="button" onClick={onClose} aria-label="Закрыть" title="Вернуться в браузер">
            <X aria-hidden="true" size={20} />
          </button>
        </div>
      </header>

      {error ? <div className="crm2-error" role="alert">{error}</div> : null}
      <CandidateCrmRefreshStatus snapshot={snapshot} />

      <div className="crm2-body" data-context-company={selectedCompany ? "true" : "false"}>
        <div ref={mainRef} className="crm2-main">
          {selectedCompany ? (
            <CompanyCard
              company={selectedCompany}
              opportunities={opportunities}
              evaluations={evaluations}
              activityEvents={activityEvents}
              activityTotal={selectedCompanyActivity?.total}
              activityLoading={companyActivityLoadingIds.has(selectedCompany.companyId)}
              activityNextCursor={selectedCompanyActivity?.nextCursor ?? null}
              onLoadMoreActivity={() => {
                if (selectedCompanyActivity?.nextCursor) onLoadCompanyActivity(selectedCompany.companyId, selectedCompanyActivity.nextCursor);
              }}
              onBack={() => setSelectedCompanyId(null)}
              onOpenSource={onOpenSource}
              pending={companyPendingId === selectedCompany.companyId}
              researchPending={companyResearchPendingId === selectedCompany.companyId}
              onRefreshCompany={onRefreshCompany}
              onSetCompanyWatch={onSetCompanyWatch}
              onResearchCompany={onResearchCompany}
              onMutateRepresentative={onMutateRepresentative}
            />
          ) : view === "self" ? (
            <section className="crm2-self" aria-labelledby="crm2-self-title">
              <header className="crm2-view-intro"><h2 id="crm2-self-title">Профиль и настройки</h2><strong>{completion.complete} из {completion.total} заполнено</strong></header>
              <div className="crm2-self-settings">
                <SettingsDialogContent
                  forcedTheme={colorScheme}
                  onChange={(next) => { setSettingsDraft(next); setSettingsDirty(true); setSettingsSaved(false); }}
                  scrollable
                  sessionLocked={settingsLocked}
                  value={settingsDraft}
                  visibleTabs={["profile", "filters", "work_mode", "general_settings"]}
                />
              </div>
              <footer className="crm2-settings-save"><span role="status">{settingsSaved ? "Сохранено" : settingsDirty ? "Не сохранено" : null}</span><button type="button" disabled={!settingsDirty} onClick={saveSettings}><Save size={16} />Сохранить</button></footer>
            </section>
          ) : view === "situation" ? (
            <CandidateCrm2Situation
              analytics={situation}
              companies={companies}
              error={situationError}
              loading={situationLoading}
              query={situationQuery}
              onOpenCompany={setSituationCompanyId}
              onQueryChange={setSituationQuery}
              onRetryAnalysis={() => onRetrySituation(situationQuery)}
              onLoadFunnelStage={onLoadFunnelStage}
              onLoadTimeline={onLoadSituationTimeline}
            />
          ) : (
            <ActionsView snapshot={snapshot} pending={autopilotPending} onToggleAutopilot={() => { void toggleAutopilot(); }} onOpenAutopilot={onOpenAutopilot} onOpenCompany={setSelectedCompanyId} onOpenSource={onOpenSource} />
          )}
        </div>
      </div>
      <ProductDialog open={Boolean(situationCompany)} onOpenChange={(open) => {
        if (!open && companyPendingId !== situationCompanyId) setSituationCompanyId(null);
      }}>
        <ProductDialogContent className="crm2-company-dialog">
          <ProductDialogTitle className="sr-only">Карточка компании {situationCompany?.employerName ?? ""}</ProductDialogTitle>
          {situationCompany ? (
            <CompanyCard
              company={situationCompany}
              opportunities={situationCompanyOpportunities}
              evaluations={situationCompanyEvaluations}
              activityEvents={situationCompanyActivityEvents}
              activityTotal={situationCompanyActivity?.total}
              activityLoading={companyActivityLoadingIds.has(situationCompany.companyId)}
              activityNextCursor={situationCompanyActivity?.nextCursor ?? null}
              onLoadMoreActivity={() => {
                if (situationCompanyActivity?.nextCursor) onLoadCompanyActivity(situationCompany.companyId, situationCompanyActivity.nextCursor);
              }}
              onOpenSource={onOpenSource}
              pending={companyPendingId === situationCompany.companyId}
              researchPending={companyResearchPendingId === situationCompany.companyId}
              onRefreshCompany={onRefreshCompany}
              onSetCompanyWatch={onSetCompanyWatch}
              onResearchCompany={onResearchCompany}
              onMutateRepresentative={onMutateRepresentative}
              headingId="crm2-dialog-company-name"
              embedded
            />
          ) : null}
        </ProductDialogContent>
      </ProductDialog>
    </section>
  );
}

function CandidateCrmRefreshStatus({ snapshot }: { snapshot: CandidateCrmBackendSnapshot | null }) {
  if (!snapshot) return null;
  const running = snapshot.collection.status === "running";
  const firstSync = snapshot.collection.initialChatSyncRequired === true;
  if (!running && !firstSync) return null;
  const progress = snapshot.collection.progress;
  if (!running) {
    return (
      <div className="crm2-refresh-progress" data-state="notice" role="status">
        <strong>Первое обновление прочитает все чаты HH.ru.</strong>
        <span>Если чатов много, это займёт несколько часов.</span>
      </div>
    );
  }
  const stageOrder = ["profile", "resumes", "resume_history", "negotiations", "chat_index", "chat_history", "enrichment", "committing"] as const;
  const stageIndex = progress ? stageOrder.indexOf(progress.stage as (typeof stageOrder)[number]) : -1;
  const steps = [
    { stage: 0, label: "Профиль" },
    { stage: 1, label: "Резюме и просмотры" },
    { stage: 3, label: "Отклики" },
    { stage: 4, label: `Список чатов${progress?.discoveredChats ? ` · ${progress.discoveredChats}` : ""}` },
    { stage: 5, label: `Диалоги${progress?.visitedChats ? ` · ${progress.visitedChats}/${progress.totalUnits || progress.discoveredChats || "?"}` : ""}` },
    { stage: 6, label: "Компании" },
  ];
  return (
    <div className="crm2-refresh-progress" data-state="running" role="status" aria-live="polite">
      <div>
        <strong>{firstSync ? "Первое обновление HH.ru" : "Обновление HH.ru"}</strong>
        <span>{progress?.stage === "chat_history"
          ? `Прочитано сообщений: ${progress.messagesRead ?? 0}${progress.currentItem ? ` · ${progress.currentItem}` : ""}`
          : progress?.currentItem ?? "Обновляем данные…"}</span>
      </div>
      <ol aria-label="Ход обновления">
        {steps.map((step) => {
          const active = stageIndex === step.stage || step.stage === 1 && stageIndex === 2;
          const done = step.stage === 1 ? stageIndex > 2 : stageIndex > step.stage;
          return <li key={step.label} data-state={active ? "active" : done ? "done" : "pending"}>{step.label}</li>;
        })}
      </ol>
    </div>
  );
}

function ActionsView({ snapshot, pending, onToggleAutopilot, onOpenAutopilot, onOpenCompany, onOpenSource }: {
  snapshot: CandidateCrmBackendSnapshot | null;
  pending: boolean;
  onToggleAutopilot: () => void;
  onOpenAutopilot: () => void;
  onOpenCompany: (companyId: string) => void;
  onOpenSource: (spaceId: string, url: string) => void;
}) {
  const crm = snapshot?.crm;
  const active = Boolean(snapshot?.autopilot.enabled && snapshot.autopilot.armed);
  const queueSize = (snapshot?.autopilot.agenda.current ? 1 : 0) + (snapshot?.autopilot.agenda.next.length ?? 0);
  return (
    <section className="crm2-actions" aria-labelledby="crm2-actions-title">
      <header className="crm2-view-intro"><h2 id="crm2-actions-title">{crm?.totals.openActions ? `${crm.totals.openActions} действий требуют внимания` : "Срочных действий нет"}</h2><strong>{snapshot?.autopilot.agenda.needsHelp.length ?? 0} ждут вас</strong></header>
      <section className="crm2-autopilot-control" data-active={active || undefined}>
        <span aria-hidden="true"><Bot size={24} /></span>
        <div><h3>Ответы работодателям</h3><span>{active ? `Включён · ${queueSize} в очереди · ${snapshot?.autopilot.agenda.needsHelp.length ?? 0} ждут вас` : "Выключен"}</span></div>
        <button type="button" disabled={pending} onClick={onToggleAutopilot}>{pending ? <LoaderCircle className="spin" size={16} /> : <Bot size={16} />}{active ? "Пауза" : "Включить"}</button>
        <button type="button" onClick={onOpenAutopilot}><Settings2 size={16} />Открыть полный план</button>
      </section>
      <section className="crm2-action-panel">
        <header><h3>Ваши действия</h3><span>{crm?.actions.length ?? 0}</span></header>
        <div className="crm2-action-list">
          {crm?.actions.map((action) => {
            const opportunity = crm.opportunities.find((candidate) => candidate.opportunityId === action.opportunityId);
            const company = opportunity ? crm.companies.find((candidate) => sameCompany(candidate, opportunity)) : null;
            if (!opportunity) return null;
            return <div key={action.actionId}>
              <button type="button" onClick={() => onOpenSource(opportunity.accountSpaceId, opportunitySourceUrl(opportunity))}><span>{actionLabel(action.kind)}</span><strong>{opportunity.vacancyTitle || "Вакансия без названия"}</strong><small>{action.deadline ? <ActionDeadlineBadge deadline={action.deadline} /> : "Без указанного срока"}</small><ExternalLink size={14} /></button>
              {company ? <button className="crm2-company-context" type="button" onClick={() => onOpenCompany(company.companyId)}><Building2 size={14} /><span>{company.employerName || "Компания"}</span></button> : null}
            </div>;
          })}
          {!crm?.actions.length ? <div className="crm2-inline-empty"><CheckCircle2 size={20} /><span>Открытых действий нет.</span></div> : null}
        </div>
      </section>
    </section>
  );
}

function CompanyCard({ company, opportunities, evaluations, activityEvents, activityTotal, activityLoading, activityNextCursor, onLoadMoreActivity, onBack, onOpenSource, pending, researchPending, onRefreshCompany, onSetCompanyWatch, onResearchCompany, onMutateRepresentative, headingId = "crm2-company-name", embedded = false }: {
  company: CandidateCrmCompany;
  opportunities: CandidateCrmOpportunity[];
  evaluations: CandidateCrmVacancyEvaluation[];
  activityEvents: CandidateCrmActivityEvent[];
  activityTotal?: number;
  activityLoading: boolean;
  activityNextCursor: CandidateCrmActivityCursor | null;
  onLoadMoreActivity: () => void;
  onBack?: () => void;
  onOpenSource: (spaceId: string, url: string) => void;
  pending: boolean;
  researchPending: boolean;
  onRefreshCompany: (company: CandidateCrmCompany) => void;
  onSetCompanyWatch: (company: CandidateCrmCompany, enabled: boolean) => void;
  onResearchCompany: (company: CandidateCrmCompany) => void;
  onMutateRepresentative: (company: CandidateCrmCompany, mutation: RepresentativeMutation) => Promise<boolean>;
  headingId?: string;
  embedded?: boolean;
}) {
  const description = meaningfulCompanyDescription(company.descriptionText);
  const researchRunning = researchPending || company.intelligence.level3.status === "running";
  return (
    <article className="crm2-company-card" aria-labelledby={headingId} data-embedded={embedded || undefined}>
      {onBack ? <button className="crm2-narrow-back" type="button" onClick={onBack}><ArrowLeft size={16} />Назад</button> : null}
      <div className="crm2-company-hero">
        <CompanyMonogram company={company} large />
        <div className="crm2-company-heading">
          <h2 id={headingId}>{company.employerName || "Компания без названия"}</h2>
          <p>
            <ProductBadge className="crm2-interest" data-interest={company.companyInterest} tone={INTEREST_TONE[company.companyInterest]}>{INTEREST_LABEL[company.companyInterest]}</ProductBadge>
            <span>{[company.address, company.industries, company.category].filter(Boolean).join(" · ") || (company.employerId ? "Компания на HH.ru" : "Компания из истории")}</span>
          </p>
        </div>
        <div className="crm2-company-links">
          {company.employerId ? (
            <button className="crm2-hero-research" type="button" disabled={pending || researchRunning} onClick={() => onResearchCompany(company)}>
              {researchRunning ? <LoaderCircle aria-hidden="true" size={16} className="spin" /> : <Telescope aria-hidden="true" size={16} />}
              {researchRunning ? "Исследуем…" : "Исследовать"}
            </button>
          ) : null}
          {company.employerUrl ? (
            <button type="button" onClick={() => onOpenSource(company.accountSpaceId, company.employerUrl!)}>
              <BriefcaseBusiness aria-hidden="true" size={16} />HH.ru<ExternalLink aria-hidden="true" size={14} />
            </button>
          ) : null}
          {company.siteUrl ? (
            <button type="button" onClick={() => onOpenSource(company.accountSpaceId, company.siteUrl!)}>
              <Globe2 aria-hidden="true" size={16} />Сайт<ExternalLink aria-hidden="true" size={14} />
            </button>
          ) : null}
        </div>
      </div>

      <dl className="crm2-metrics">
        <Metric icon={<BriefcaseBusiness />} value={company.activeOpportunityCount} label="Активные вакансии" />
        <Metric icon={<Sparkles />} value={company.openActionCount} label="Нужно сделать" accent={company.openActionCount > 0} />
        <Metric icon={<Eye />} value={company.resumeViews14d} label="Просмотры за 14 дней" />
        <Metric icon={<MessageSquareText />} value={company.humanRecruiterMessages} label="Сообщения от людей" />
      </dl>

      <div className="crm2-company-content">
        <div className="crm2-company-main">
          <section className="crm2-company-vacancies">
            <header>
              <h3>Вакансии</h3>
              <span>{opportunities.filter((opportunity) => !opportunity.isTerminal).length} активных · {evaluations.length} проверено</span>
            </header>
            <CompanyVacancies company={company} opportunities={opportunities} evaluations={evaluations} activityEvents={activityEvents} activityLoading={activityLoading} activityNextCursor={activityNextCursor} onLoadMoreActivity={onLoadMoreActivity} onOpenSource={onOpenSource} />
          </section>
          <InteractionTimeline events={activityEvents} total={activityTotal} loading={activityLoading} hasMore={Boolean(activityNextCursor)} onLoadMore={onLoadMoreActivity} title="Активность" emptyText="Активности пока нет." />
        </div>

        <aside className="crm2-company-rail">
          <section>
            <h3>Статус</h3>
            <p>{relationshipHeadline(company)}</p>
            <ul>
              <li><span>Последняя активность</span><strong>{formatRelative(company.lastActivityAt)}</strong></li>
              <li><span>Дни с просмотрами</span><strong>{company.distinctViewDays14d}</strong></li>
              <li><span>Автоматические сообщения</span><strong>{company.automationMessages}</strong></li>
            </ul>
          </section>
          <CompanyRepresentatives key={company.companyId} company={company} evaluations={evaluations} pending={pending} onMutate={onMutateRepresentative} />
          {company.rating || company.recommendation || company.vacancyCount ? (
            <section>
              <h3>На HH.ru</h3>
              <ul>
                {company.rating ? <li><span>Оценка</span><strong>{company.rating}</strong></li> : null}
                {company.recommendation ? <li><span>Рекомендуют</span><strong>{company.recommendation}</strong></li> : null}
                {company.reviewCount ? <li><span>Отзывы</span><strong>{company.reviewCount}</strong></li> : null}
                {company.vacancyCount ? <li><span>Вакансии</span><strong>{company.vacancyCount}</strong></li> : null}
              </ul>
            </section>
          ) : null}
          {description ? (
            <section className="crm2-company-about">
              <h3>О компании</h3>
              <p>{description}</p>
            </section>
          ) : null}
        </aside>
      </div>
      <CompanyIntelligencePanel
        company={company}
        pending={pending}
        researchPending={researchPending}
        onRefresh={() => onRefreshCompany(company)}
        onSetWatch={(enabled) => onSetCompanyWatch(company, enabled)}
        onResearch={() => onResearchCompany(company)}
        onOpenSource={(url) => onOpenSource(company.accountSpaceId, url)}
      />
    </article>
  );
}

type CompanyVacancyItem = {
  key: string;
  vacancyId: string;
  title: string;
  url: string;
  opportunity: CandidateCrmOpportunity | null;
  evaluation: CandidateCrmVacancyEvaluation | null;
  current: CandidateCrmCompany["intelligence"]["level2"]["vacancies"][number] | null;
};

function CompanyVacancies({ company, opportunities, evaluations, activityEvents, activityLoading, activityNextCursor, onLoadMoreActivity, onOpenSource }: {
  company: CandidateCrmCompany;
  opportunities: CandidateCrmOpportunity[];
  evaluations: CandidateCrmVacancyEvaluation[];
  activityEvents: CandidateCrmActivityEvent[];
  activityLoading: boolean;
  activityNextCursor: CandidateCrmActivityCursor | null;
  onLoadMoreActivity: () => void;
  onOpenSource: (spaceId: string, url: string) => void;
}) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const vacancies = companyVacancyItems(company, opportunities, evaluations);
  useEffect(() => setSelectedKey(null), [company.companyId]);
  if (!vacancies.length) return <div className="crm2-inline-empty"><BriefcaseBusiness aria-hidden="true" size={20} /><span>Вакансий пока нет.</span></div>;
  return (
    <div className="crm2-company-vacancy-list">
      {vacancies.map((vacancy) => {
        const selectedNow = vacancy.key === selectedKey;
        const status = vacancy.opportunity
          ? stageLabel(vacancy.opportunity.hiringStage)
          : vacancy.evaluation
            ? routeLabel(vacancy.evaluation.route)
            : "Открыта на HH.ru";
        const meta = vacancy.opportunity?.requiredAction.status === "open"
          ? actionLabel(vacancy.opportunity.requiredAction.kind)
          : vacancy.current?.address
            ?? vacancy.evaluation?.location
            ?? (vacancy.opportunity?.lastActivityAt ? `Последняя активность ${formatRelative(vacancy.opportunity.lastActivityAt)}` : "Сохранена");
        return (
          <div key={vacancy.key} data-selected={selectedNow || undefined}>
            <button type="button" aria-expanded={selectedNow} onClick={() => setSelectedKey(selectedNow ? null : vacancy.key)}>
              <span className="crm2-vacancy-state" data-stage={vacancy.opportunity?.hiringStage} data-route={vacancy.opportunity ? undefined : vacancy.evaluation?.route ?? undefined}>{status}</span>
              <strong>{vacancy.title}</strong>
              <small>{meta}</small>
              <span className="crm2-vacancy-toggle" aria-hidden="true"><ChevronDown size={16} /></span>
            </button>
            {selectedNow ? (
              <VacancyDetail
                company={company}
                vacancy={vacancy}
                events={activityEvents.filter((event) => event.vacancyId === vacancy.vacancyId
                  || event.opportunityId === vacancy.opportunity?.opportunityId
                  || Boolean(vacancy.opportunity && event.kind === "resume_view"))}
                activityLoading={activityLoading}
                activityNextCursor={activityNextCursor}
                onLoadMoreActivity={onLoadMoreActivity}
                onOpenSource={onOpenSource}
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function VacancyDetail({ company, vacancy, events, activityLoading, activityNextCursor, onLoadMoreActivity, onOpenSource }: {
  company: CandidateCrmCompany;
  vacancy: CompanyVacancyItem;
  events: CandidateCrmActivityEvent[];
  activityLoading: boolean;
  activityNextCursor: CandidateCrmActivityCursor | null;
  onLoadMoreActivity: () => void;
  onOpenSource: (spaceId: string, url: string) => void;
}) {
  const facts = [
    vacancy.evaluation?.salary,
    vacancy.evaluation?.schedule,
    vacancy.evaluation?.workFormat,
    vacancy.evaluation?.experience,
  ].filter((value): value is string => Boolean(value));
  return (
    <section className="crm2-vacancy-detail" aria-label={`Карточка вакансии ${vacancy.title}`}>
      <header>
        <h4>{vacancy.title}</h4>
        <div>
          {vacancy.opportunity?.chatId ? <button type="button" onClick={() => onOpenSource(company.accountSpaceId, `https://hh.ru/chat/${encodeURIComponent(vacancy.opportunity!.chatId!)}`)}><MessageSquareText size={14} />Открыть чат</button> : null}
          <button type="button" onClick={() => onOpenSource(company.accountSpaceId, vacancy.url)}>HH.ru<ExternalLink size={14} /></button>
        </div>
      </header>
      {facts.length ? <p className="crm2-vacancy-facts">{facts.join(" · ")}</p> : null}
      {vacancy.evaluation?.fitCapsule?.match ? <p className="crm2-vacancy-fit">{vacancy.evaluation.fitCapsule.match}</p> : null}
      <InteractionTimeline events={events} loading={activityLoading} hasMore={Boolean(activityNextCursor)} onLoadMore={onLoadMoreActivity} title="История вакансии" emptyText="Истории пока нет." compact />
    </section>
  );
}

function companyVacancyItems(company: CandidateCrmCompany, opportunities: CandidateCrmOpportunity[], evaluations: CandidateCrmVacancyEvaluation[]): CompanyVacancyItem[] {
  const items = new Map<string, CompanyVacancyItem>();
  const ensure = (vacancyId: string, title: string | null, url: string): CompanyVacancyItem => {
    const key = vacancyId || url;
    const existing = items.get(key);
    if (existing) return existing;
    const created = { key, vacancyId, title: title || "Вакансия без названия", url, opportunity: null, evaluation: null, current: null };
    items.set(key, created);
    return created;
  };
  for (const current of company.intelligence.level2.vacancies) {
    ensure(current.vacancyId, current.title, current.vacancyUrl).current = current;
  }
  for (const evaluation of evaluations) {
    const item = ensure(evaluation.vacancyId, evaluation.vacancyTitle, evaluation.vacancyUrl);
    if (!item.evaluation) item.evaluation = evaluation;
    if (!item.title || item.title.startsWith("Вакансия ")) item.title = evaluation.vacancyTitle || item.title;
  }
  for (const opportunity of opportunities) {
    if (!opportunity.vacancyId) continue;
    const item = ensure(opportunity.vacancyId, opportunity.vacancyTitle, `https://hh.ru/vacancy/${encodeURIComponent(opportunity.vacancyId)}`);
    item.opportunity = opportunity;
    if (opportunity.vacancyTitle) item.title = opportunity.vacancyTitle;
  }
  const rank = (item: CompanyVacancyItem) => item.opportunity ? item.opportunity.isTerminal ? 1 : 0 : item.evaluation ? 2 : 3;
  return [...items.values()].sort((left, right) => rank(left) - rank(right)
    || compareOptionalDate(right.opportunity?.lastActivityAt ?? right.evaluation?.evaluatedAt, left.opportunity?.lastActivityAt ?? left.evaluation?.evaluatedAt)
    || left.title.localeCompare(right.title, "ru"));
}

function InteractionTimeline({ events, title, emptyText, compact = false, total, loading = false, hasMore = false, onLoadMore }: {
  events: CandidateCrmActivityEvent[];
  title: string;
  emptyText: string;
  compact?: boolean;
  total?: number;
  loading?: boolean;
  hasMore?: boolean;
  onLoadMore?: () => void;
}) {
  const [limit, setLimit] = useState(40);
  const firstEventId = events[0]?.eventId;
  useEffect(() => setLimit(40), [firstEventId, events.length]);
  return (
    <section className="crm2-interaction-timeline" data-compact={compact || undefined}>
      <header><h3>{title}</h3><span>{total ?? events.length} событий</span></header>
      {!events.length ? <div className="crm2-inline-empty">{loading ? <LoaderCircle className="spin" aria-hidden="true" size={20} /> : <CalendarClock aria-hidden="true" size={20} />}<span>{loading ? "Загружаем историю…" : emptyText}</span></div> : (
        <>
          <ol>
            {events.slice(0, limit).map((event) => (
              <li key={event.eventId} data-kind={event.kind}>
                <span>{activityIcon(event.kind)}</span>
                <div>
                  <strong>{activityTitle(event)}</strong>
                  {activityDetail(event) ? <p>{activityDetail(event)}</p> : null}
                </div>
                <time dateTime={event.occurredAt}>{formatActivityDate(event)}</time>
              </li>
            ))}
          </ol>
          {events.length > limit
            ? <button className="crm2-timeline-more" type="button" onClick={() => setLimit((value) => value + 80)}>Показать ещё</button>
            : hasMore && onLoadMore
              ? <button className="crm2-timeline-more" type="button" disabled={loading} onClick={onLoadMore}>{loading ? "Читаем…" : "Показать ещё"}</button>
              : null}
        </>
      )}
    </section>
  );
}

function activityIcon(kind: CandidateCrmActivityEvent["kind"]): ReactNode {
  if (kind === "resume_view") return <Eye size={15} />;
  if (kind === "automation_message") return <Bot size={15} />;
  if (kind === "candidate_message" || kind === "recruiter_message" || kind === "system_message") return <MessageSquareText size={15} />;
  if (kind === "invitation") return <Sparkles size={15} />;
  return kind === "stage" ? <CheckCircle2 size={15} /> : <BriefcaseBusiness size={15} />;
}

function activityTitle(event: CandidateCrmActivityEvent): string {
  if (event.kind === "application") return "Отклик отправлен";
  if (event.kind === "invitation") return "Компания пригласила на вакансию";
  if (event.kind === "stage") return event.stage ? `Статус: ${stageLabel(event.stage)}` : "Статус вакансии изменился";
  if (event.kind === "resume_view") return event.count === 1 ? "Компания просмотрела резюме" : `Компания просмотрела резюме · ${event.count}`;
  if (event.kind === "candidate_message") return "Ваше сообщение";
  if (event.kind === "recruiter_message") return "Сообщение от компании";
  if (event.kind === "automation_message") return "Сообщение бота компании";
  return "Событие в чате";
}

function activityDetail(event: CandidateCrmActivityEvent): string | null {
  if (event.kind === "resume_view" && event.vacancyId === null) return "Неизвестно, какую вакансию смотрели.";
  return event.text;
}

function formatActivityDate(event: CandidateCrmActivityEvent): string {
  const timestamp = Date.parse(event.occurredAt);
  if (!Number.isFinite(timestamp)) return "время неизвестно";
  const date = new Date(timestamp);
  return event.kind === "resume_view"
    ? date.toLocaleDateString("ru-RU", { day: "numeric", month: "short", year: "numeric" })
    : date.toLocaleString("ru-RU", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function compareOptionalDate(left: string | null | undefined, right: string | null | undefined): number {
  return (left ? Date.parse(left) || 0 : 0) - (right ? Date.parse(right) || 0 : 0);
}

function CompanyRepresentatives({ company, evaluations, pending, onMutate }: {
  company: CandidateCrmCompany;
  evaluations: CandidateCrmVacancyEvaluation[];
  pending: boolean;
  onMutate: (company: CandidateCrmCompany, mutation: RepresentativeMutation) => Promise<boolean>;
}) {
  const editable = Boolean(company.employerId);
  const vacancyContacts = vacancyContactLines(evaluations);
  const aiContacts = aiContactLines(evaluations);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [draft, setDraft] = useState({ name: "", role: "", contacts: "" });
  const reset = () => { setEditingId(null); setFormOpen(false); setDraft({ name: "", role: "", contacts: "" }); };
  const edit = (representative: CandidateCrmCompany["representatives"][number]) => {
    setEditingId(representative.representativeId);
    setDraft({ name: representative.name, role: representative.role ?? "", contacts: representative.contacts ?? "" });
    setFormOpen(true);
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const saved = await onMutate(company, { action: "upsert", ...(editingId ? { representativeId: editingId } : {}), ...draft });
    if (saved) reset();
  };
  return (
    <section className="crm2-representatives">
      <h3>Контакты</h3>
      {company.representatives.length ? <ul>{company.representatives.map((representative) => <li key={representative.representativeId}><span><strong>{representative.name}</strong><small>{representative.role || "Должность не указана"}</small><small>{representative.contacts || "Контакты не указаны"}</small></span><span><button type="button" disabled={pending || !editable} aria-label={`Изменить ${representative.name}`} onClick={() => edit(representative)}><Pencil size={14} /></button><button type="button" disabled={pending || !editable} aria-label={`Удалить ${representative.name}`} onClick={() => { void onMutate(company, { action: "delete", representativeId: representative.representativeId }); }}><Trash2 size={14} /></button></span></li>)}</ul> : !vacancyContacts.length && !aiContacts.length ? <span>{editable ? "Контактов нет." : "Добавление недоступно для этой компании."}</span> : null}
      {vacancyContacts.length ? (
        <div className="crm2-harvested">
          <h4>Из вакансий</h4>
          <ul>{vacancyContacts.map((line) => <li key={line}>{line}</li>)}</ul>
        </div>
      ) : null}
      {aiContacts.length ? (
        <div className="crm2-harvested">
          <h4>Найдены автоматически</h4>
          <ul>{aiContacts.map((line) => <li key={line}>{line}</li>)}</ul>
        </div>
      ) : null}
      {!formOpen ? <button className="crm2-representative-add" type="button" disabled={pending || !editable} onClick={() => setFormOpen(true)}><UserPlus size={14} />Добавить человека</button> : (
        <form onSubmit={submit}>
          <label>Имя<input name="name" required maxLength={200} value={draft.name} onChange={(event) => setDraft((value) => ({ ...value, name: event.target.value }))} /></label>
          <label>Должность<input name="role" maxLength={300} value={draft.role} onChange={(event) => setDraft((value) => ({ ...value, role: event.target.value }))} /></label>
          <label>Контакты<input name="contacts" maxLength={2000} placeholder="Email, телефон, Telegram" value={draft.contacts} onChange={(event) => setDraft((value) => ({ ...value, contacts: event.target.value }))} /></label>
          <div><button type="button" disabled={pending} onClick={reset}>Отмена</button><button type="submit" disabled={pending || !draft.name.trim()}>{pending ? <LoaderCircle className="spin" size={14} /> : <Save size={14} />}{editingId ? "Сохранить" : "Добавить"}</button></div>
        </form>
      )}
    </section>
  );
}

function CompanyIntelligencePanel({ company, pending, researchPending, onRefresh, onSetWatch, onResearch, onOpenSource }: {
  company: CandidateCrmCompany;
  pending: boolean;
  researchPending: boolean;
  onRefresh: () => void;
  onSetWatch: (enabled: boolean) => void;
  onResearch: () => void;
  onOpenSource: (url: string) => void;
}) {
  const intelligence = company.intelligence;
  const report = intelligence.level3.report;
  const researchRunning = researchPending || intelligence.level3.status === "running";
  return (
    <section className="crm2-intelligence" aria-labelledby="crm2-intelligence-title">
      <header>
        <div><Radar aria-hidden="true" size={20} /><span><h3 id="crm2-intelligence-title">Исследование</h3></span></div>
        <strong>{intelligence.currentLevel} из 3</strong>
      </header>
      <ol>
        <li data-state="ready">
          <span className="crm2-intelligence-number">1</span>
          <div><h4>В браузере</h4><span>{company.evaluatedVacancyCount} оценено · {company.resumeViews14d} просмотров</span></div>
          <CheckCircle2 aria-label="Этап готов" size={16} />
        </li>
        <li data-state={intelligence.level2.status}>
          <span className="crm2-intelligence-number">2</span>
          <div>
            <h4>С HH.ru</h4>
            <span>{level2Title(company)}. {level2Description(company)}</span>
            {intelligence.level2.lastSnapshotAt ? <label className="crm2-watch-toggle"><input type="checkbox" checked={intelligence.level2.autoWatch} disabled={pending} onChange={(event) => onSetWatch(event.target.checked)} /><span>Проверять изменения раз в сутки</span></label> : null}
          </div>
          {company.employerId && (intelligence.level2.eligible || intelligence.level2.status === "ready" || intelligence.level2.status === "failed") ? <button type="button" disabled={pending} onClick={onRefresh}><RefreshCw className={pending ? "spin" : undefined} size={14} />{intelligence.level2.status === "failed" ? "Повторить" : intelligence.level2.status === "ready" ? "Обновить" : "Собрать"}</button> : <CalendarClock aria-label="Ждём активности компании" size={16} />}
        </li>
        <li data-state={researchRunning ? "running" : intelligence.level3.status}>
          <span className="crm2-intelligence-number">3</span>
          <div><h4>Поиск в интернете</h4><span>{researchRunning ? "Идёт" : intelligence.level3.status === "ready" ? "Готов" : "Не начат"}</span></div>
          {company.employerId ? <button type="button" className="crm2-research-button" disabled={pending || researchRunning} onClick={onResearch}><Telescope size={16} />{researchRunning ? "Исследуем…" : intelligence.level3.status === "ready" ? "Обновить исследование" : "Исследовать"}</button> : null}
        </li>
      </ol>
      {report ? (
        <details className="crm2-research-report">
          <summary><Sparkles size={16} />{report.headline}<span>{formatRelative(report.generatedAt)}</span></summary>
          <div>
            <section><h4>Сводка</h4><ul>{report.summary.map((item, index) => <li key={`${index}:${item}`}>{item}</li>)}</ul></section>
            <section><h4>Плюсы</h4><ul>{report.strengths.map((item, index) => <li key={`${index}:${item}`}>{item}</li>)}</ul></section>
            <section><h4>Что проверить</h4><ul>{report.risks.map((item, index) => <li key={`${index}:${item}`}>{item}</li>)}</ul></section>
            <section><h4>Вопросы на собеседовании</h4><ul>{report.interviewQuestions.map((item, index) => <li key={`${index}:${item}`}>{item}</li>)}</ul></section>
            {report.sources.length ? <section className="crm2-research-sources"><h4>Источники</h4>{report.sources.map((source) => <button type="button" key={source.url} onClick={() => onOpenSource(source.url)}>{source.title}<ExternalLink size={14} /></button>)}</section> : null}
          </div>
        </details>
      ) : null}
    </section>
  );
}

function Metric({ icon, value, label, accent = false }: { icon: ReactNode; value: number; label: string; accent?: boolean }) {
  return <div data-accent={accent || undefined}><dd>{value}</dd><dt>{icon}<span>{label}</span></dt></div>;
}

function ActionDeadlineBadge({ deadline }: { deadline: string }) {
  const deadlineMs = Date.parse(deadline);
  if (!Number.isFinite(deadlineMs)) return <ProductBadge tone="neutral">Срок не распознан</ProductBadge>;
  const now = new Date();
  const date = new Date(deadlineMs);
  const sameDay = now.getFullYear() === date.getFullYear() && now.getMonth() === date.getMonth() && now.getDate() === date.getDate();
  const overdue = deadlineMs < now.getTime();
  const label = overdue ? "Просрочено" : sameDay ? `Сегодня до ${date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}` : date.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
  return <ProductBadge tone={overdue ? "danger" : sameDay ? "warning" : "neutral"} title={`Срок: ${date.toLocaleString("ru-RU")}`}><CalendarClock aria-hidden="true" size={14} />{label}</ProductBadge>;
}

function CompanyMonogram({ company, large = false }: { company: CandidateCrmCompany; large?: boolean }) {
  const [failedLogoUrl, setFailedLogoUrl] = useState<string | null>(null);
  const letters = (company.employerName || "?").split(/\s+/u).slice(0, 2).map((part) => part[0]).join("").toLocaleUpperCase("ru");
  const logoUrl = company.logoUrl && company.logoUrl !== failedLogoUrl ? company.logoUrl : null;
  return <span className="crm2-company-monogram" data-large={large || undefined} aria-hidden="true">{letters}{logoUrl ? <img src={logoUrl} alt="" onError={() => setFailedLogoUrl(logoUrl)} /> : null}</span>;
}

function sameCompany(company: CandidateCrmCompany, item: CandidateCrmOpportunity | CandidateCrmVacancyEvaluation): boolean {
  if (company.employerId && item.employerId) return company.employerId === item.employerId;
  return normalizeCompany(company.employerName) === normalizeCompany(item.employerName);
}

function situationMatchesQuery(analytics: CandidateCrmSituationAnalytics, query: CandidateCrmSituationQuery): boolean {
  if (analytics.salary.scope !== query.salaryScope || analytics.range.kind !== query.range.kind
    || analytics.funnel.mode !== (query.funnelMode ?? "cohort")
    || analytics.companyRanking.offset !== (query.companyOffset ?? 0)
    || analytics.companyRanking.limit !== (query.companyLimit ?? 100)) return false;
  if (query.range.kind === "preset") return analytics.range.preset === query.range.preset;
  return Date.parse(analytics.range.from) === Date.parse(query.range.from) && Date.parse(analytics.range.to) === Date.parse(query.range.to);
}

function queryForSituation(analytics: CandidateCrmSituationAnalytics, timeZone: string): CandidateCrmSituationQuery {
  return {
    range: analytics.range.kind === "preset" && analytics.range.preset
      ? { kind: "preset", preset: analytics.range.preset }
      : { kind: "custom", from: analytics.range.from, to: analytics.range.to },
    salaryScope: analytics.salary.scope,
    timeZone,
    companyOffset: analytics.companyRanking.offset,
    companyLimit: analytics.companyRanking.limit,
    funnelMode: analytics.funnel.mode,
  };
}

function opportunitySourceUrl(opportunity: CandidateCrmOpportunity): string {
  if (opportunity.chatId) return `https://hh.ru/chat/${encodeURIComponent(opportunity.chatId)}`;
  if (opportunity.vacancyId) return `https://hh.ru/vacancy/${encodeURIComponent(opportunity.vacancyId)}`;
  return "https://hh.ru/applicant/negotiations";
}

function normalizeCompany(value: string | null): string {
  return (value ?? "").replace(/[«»"'.,]/gu, "").replace(/\s+/gu, " ").trim().toLocaleLowerCase("ru");
}

function vacancyContactLines(evaluations: CandidateCrmVacancyEvaluation[]): string[] {
  const lines = new Set<string>();
  for (const evaluation of evaluations) {
    for (const contact of evaluation.employerContacts) {
      const line = [contact.name, contact.email, ...contact.phones].filter(Boolean).join(" · ");
      if (line) lines.add(line);
    }
  }
  return [...lines];
}

function aiContactLines(evaluations: CandidateCrmVacancyEvaluation[]): string[] {
  const lines = new Set<string>();
  for (const evaluation of evaluations) {
    const value = evaluation.directCompanyRepresentativeContacts?.trim();
    if (value && value.toLocaleLowerCase("ru") !== "нет") lines.add(value);
  }
  return [...lines];
}

function meaningfulCompanyDescription(value: string | null): string | null {
  if (!value?.trim()) return null;
  const metadataLabels = ["Город", "Сферы деятельности", "Тип регистрации"].filter((label) => value.includes(label));
  return metadataLabels.length >= 2 ? null : value;
}

function formatRelative(value: string | null): string {
  if (!value) return "активности нет";
  const elapsed = Date.now() - Date.parse(value);
  if (!Number.isFinite(elapsed)) return "время неизвестно";
  const minutes = Math.max(0, Math.round(elapsed / 60_000));
  if (minutes < 2) return "только что";
  if (minutes < 60) return `${minutes} мин. назад`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ч. назад`;
  const days = Math.round(hours / 24);
  return `${days} дн. назад`;
}

function formatFuture(value: string): string {
  const remaining = Date.parse(value) - Date.now();
  if (!Number.isFinite(remaining) || remaining <= 0) return "при следующем обновлении";
  const hours = Math.max(1, Math.round(remaining / 3_600_000));
  return hours < 24 ? `примерно через ${hours} ч.` : `примерно через ${Math.round(hours / 24)} дн.`;
}

function relationshipHeadline(company: CandidateCrmCompany): string {
  if (company.companyInterest === "live_interest") return "Компания ждёт вашего действия";
  if (company.companyInterest === "active_process") return "Контакт развивается";
  if (company.companyInterest === "observing") return "Компания проявляет интерес";
  return "Новой активности нет";
}

function level2Title(company: CandidateCrmCompany): string {
  const level = company.intelligence.level2;
  if (level.status === "ready") return `Собрано · ${level.vacancies.length} вакансий`;
  if (level.status === "pending") return "Собираем";
  if (level.status === "failed") return "Ошибка обновления";
  return "Пока не собирали";
}

function level2Description(company: CandidateCrmCompany): string {
  const level = company.intelligence.level2;
  const triggers = [
    level.triggerReasons.includes("resume_views_over_two") ? "резюме просмотрено больше двух раз" : "",
    level.triggerReasons.includes("non_rejection_company_message") ? "получено сообщение без отказа" : "",
  ].filter(Boolean);
  if (level.status === "ready") return `${level.lastSnapshotAt ? `Обновлено ${formatRelative(level.lastSnapshotAt)}` : "Сохранено"}${triggers.length ? ` · ${triggers.join(", ")}` : ""}`;
  if (level.status === "failed") return `${level.lastSnapshotAt ? `Данные: ${formatRelative(level.lastSnapshotAt)} · ` : ""}повтор ${level.retryAt ? formatFuture(level.retryAt) : "через сутки"}`;
  return triggers.length ? triggers.join(" и ") : "Ждём интереса компании";
}

function stageLabel(stage: CandidateCrmOpportunity["hiringStage"]): string {
  return ({ applied: "Отклик", viewed: "Просмотрено", human_contact: "Диалог", screening: "Отбор", interview: "Собеседование", offer: "Предложение", hired: "Взяли на работу", rejected: "Отказ", archived: "Архив", withdrawn: "Отозвано", unknown: "Уточняется" })[stage];
}

function routeLabel(route: CandidateCrmVacancyEvaluation["route"]): string {
  return route === "ROUTE_GOOD" ? "Подходит" : route === "ROUTE_MEH" ? "Возможно" : route === "ROUTE_BAD" ? "Не подходит" : "Без оценки";
}

function actionLabel(kind: CandidateCrmOpportunity["requiredAction"]["kind"]): string {
  return ({
    none: "Действий нет",
    reply_to_human: "Нужно ответить рекрутеру",
    reply_to_bot: "Нужно ответить боту",
    complete_questionnaire: "Нужно заполнить анкету",
    complete_test: "Нужно пройти тест",
    schedule_interview: "Назначить собеседование",
    attend_interview: "Пройти собеседование",
    provide_documents: "Передать документы",
    review_offer: "Проверить предложение",
    follow_up: "Напомнить о себе",
    unknown: "Нужно проверить",
  })[kind];
}
