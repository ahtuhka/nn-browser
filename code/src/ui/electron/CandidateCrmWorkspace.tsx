import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArchiveRestore,
  Bot,
  BriefcaseBusiness,
  Building2,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  CircleDot,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  Globe2,
  History,
  Inbox,
  LayoutDashboard,
  ListTodo,
  LoaderCircle,
  Mail,
  MessageCircle,
  Pause,
  Phone,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  UserRound,
  X,
} from "lucide-react";
import type {
  CandidateCrmActionKind,
  CandidateCrmActionReceiptView,
  CandidateCrmAutopilotRunEvent,
  CandidateCrmAutopilotWorkItem,
  CandidateCrmBackendSnapshot,
  CandidateCrmCompany,
  CandidateCrmCompanyEvaluationCursor,
  CandidateCrmCompanyInterest,
  CandidateCrmConversationDetail,
  CandidateCrmConversationMode,
  CandidateCrmConversationProjection,
  CandidateCrmHiringStage,
  CandidateCrmOpportunity,
  CandidateCrmQuestionnaireClarification,
  CandidateCrmQuestionnaireStatus,
  CandidateCrmQuestionnaireManualHandoff,
  CandidateCrmQuestionnaireTask,
  CandidateCrmReplyResolutionAction,
  CandidateCrmReplyTask,
  CandidateCrmVacancyEvaluation,
  CandidateCrmVacancyEvaluationCursor,
  CandidateCrmWaitingParty,
} from "../../domain/candidate-crm/CandidateCrmSnapshot";
import { sortCandidateCrmActions } from "../../domain/candidate-crm/projectCandidateCrm";
import { candidateCrmAutopilotOwnsAction } from "../../domain/candidate-crm/projectCandidateCrmAutopilotAgenda";
import type { AccountSpace, CandidateCrmAutopilotMode, CandidateCrmExportKind, CandidateCrmReplyResolutionInput } from "../../desktop/contracts";
import { CANDIDATE_CRM_FORM_SUBMIT_CONFIRMATION_ID } from "../../domain/candidate-crm/classifyCandidateCrmAutopilotRisk";
import { ProductBadge, type ProductBadgeTone } from "../../../../interface/src/shared-ui/product-primitives";

type CandidateCrmView = "today" | "inbox" | "processes" | "companies" | "vacancies" | "autopilot";
type InboxFilter = "all" | "needs_reply" | "unread" | "human" | "automation";
type VacancyHistoryFilter = "all" | "apply" | "good" | "meh" | "bad" | "contacts";

const MESSAGE_WINDOW_SIZE = 100;

export type CandidateCrmWorkspaceProps = {
  initialView?: CandidateCrmView;
  snapshot: CandidateCrmBackendSnapshot | null;
  spaces: readonly AccountSpace[];
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  onRefresh: () => void;
  onRefreshSummary: () => void;
  onClose: () => void;
  onOpenSource: (spaceId: string, url: string, webContentsId?: number) => void;
  onOpenDeepSeek: () => void;
  onSetAutopilot: (enabled: boolean) => Promise<boolean>;
  onSetAutopilotMode: (mode: CandidateCrmAutopilotMode) => Promise<boolean>;
  onSetConversationAutopilot: (conversationId: string, enabled: boolean) => Promise<boolean>;
  onSetOpportunityAutopilot: (opportunityId: string, enabled: boolean) => Promise<boolean>;
  onAnswerQuestionnaire: (taskId: string, answers: Record<string, string>) => Promise<boolean>;
  onDismissQuestionnaire: (taskId: string) => Promise<boolean>;
  onRetryQuestionnaire: (taskId: string) => Promise<boolean>;
  onResolveReply: (input: CandidateCrmReplyResolutionInput) => Promise<boolean>;
};

const VIEW_LABELS: Record<CandidateCrmView, string> = {
  today: "Сегодня",
  inbox: "Входящие",
  processes: "Процессы",
  companies: "Компании",
  vacancies: "История",
  autopilot: "Ответы работодателям",
};

const STAGE_LABELS: Record<CandidateCrmHiringStage, string> = {
  applied: "Отклик отправлен",
  viewed: "Отклик просмотрен",
  screening: "Скрининг",
  human_contact: "Контакт с человеком",
  interview: "Интервью",
  offer: "Оффер",
  hired: "Найм",
  rejected: "Отказ",
  archived: "Архив",
  withdrawn: "Отклик отозван",
  unknown: "Этап уточняется",
};

const ACTION_LABELS: Record<CandidateCrmActionKind, string> = {
  reply_to_human: "Ответить рекрутеру",
  reply_to_bot: "Ответить в автоматическом чате",
  complete_questionnaire: "Заполнить анкету",
  complete_test: "Пройти тест",
  schedule_interview: "Согласовать интервью",
  attend_interview: "Пройти интервью",
  provide_documents: "Предоставить документы",
  review_offer: "Рассмотреть оффер",
  follow_up: "Напомнить о себе",
  none: "Действий не требуется",
  unknown: "Проверить вручную",
};

const INTEREST_LABELS: Record<CandidateCrmCompanyInterest, string> = {
  live_interest: "Живой интерес",
  active_process: "Активный процесс",
  observing: "Наблюдают",
  no_signal: "Без новых сигналов",
};

export function CandidateCrmWorkspace({ initialView = "today", snapshot, spaces, loading, refreshing, error, onRefresh, onRefreshSummary, onClose, onOpenSource, onOpenDeepSeek, onSetAutopilot, onSetAutopilotMode, onSetConversationAutopilot, onSetOpportunityAutopilot, onAnswerQuestionnaire, onDismissQuestionnaire, onRetryQuestionnaire, onResolveReply }: CandidateCrmWorkspaceProps) {
  const [view, setView] = useState<CandidateCrmView>(initialView);
  const [query, setQuery] = useState("");
  const [inboxFilter, setInboxFilter] = useState<InboxFilter>("all");
  const [selectedOpportunityId, setSelectedOpportunityId] = useState<string | null>(null);
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(null);
  const [companyRows, setCompanyRows] = useState<readonly CandidateCrmCompany[]>(() => snapshot?.crm.companies ?? []);
  const [companyCursor, setCompanyCursor] = useState<CandidateCrmCompanyEvaluationCursor | null>(() => snapshot?.crm.companyEvaluationNextCursor ?? null);
  const [companyLoading, setCompanyLoading] = useState(false);
  const [companyPageError, setCompanyPageError] = useState<string | null>(null);
  const companyRequestRef = useRef(0);
  const [selectedEvaluationId, setSelectedEvaluationId] = useState<string | null>(null);
  const [vacancyHistoryFilter, setVacancyHistoryFilter] = useState<VacancyHistoryFilter>("all");
  const [vacancyHistoryRows, setVacancyHistoryRows] = useState<readonly CandidateCrmVacancyEvaluation[]>(() => snapshot?.crm.vacancyEvaluations ?? []);
  const [vacancyHistoryCursor, setVacancyHistoryCursor] = useState<CandidateCrmVacancyEvaluationCursor | null>(() => snapshot?.crm.vacancyEvaluationNextCursor ?? null);
  const [vacancyHistoryLoading, setVacancyHistoryLoading] = useState(false);
  const [vacancyHistoryError, setVacancyHistoryError] = useState<string | null>(null);
  const vacancyHistoryRevisionRef = useRef<string | null>(null);
  const vacancyHistoryRequestRef = useRef(0);
  const [conversationDetail, setConversationDetail] = useState<CandidateCrmConversationDetail | null>(null);
  const [conversationLoading, setConversationLoading] = useState(false);
  const [conversationError, setConversationError] = useState<string | null>(null);
  const [conversationReloadKey, setConversationReloadKey] = useState(0);
  const [exporting, setExporting] = useState<CandidateCrmExportKind | null>(null);
  const [exportStatus, setExportStatus] = useState<{ tone: "ok" | "error"; message: string } | null>(null);
  const exportMenuRef = useRef<HTMLDetailsElement>(null);
  const crm = snapshot?.crm ?? null;
  const opportunities = useMemo(() => crm?.opportunities ?? [], [crm?.opportunities]);
  const conversations = useMemo(() => crm?.conversations ?? [], [crm?.conversations]);
  const companies = companyRows;
  const snapshotVacancyEvaluations = useMemo(() => crm?.vacancyEvaluations ?? [], [crm?.vacancyEvaluations]);
  const snapshotVacancyEvaluationCursor = crm?.vacancyEvaluationNextCursor ?? null;
  const snapshotRevision = crm?.sourceUpdatedAt ?? null;
  const vacancyEvaluations = vacancyHistoryRows;
  const accountLabels = useMemo(() => new Map(spaces.map((space) => [space.id, space.label])), [spaces]);
  const opportunityById = useMemo(() => new Map(opportunities.map((opportunity) => [opportunity.opportunityId, opportunity])), [opportunities]);
  const nnSentMessageIds = useMemo(() => new Set((snapshot?.autopilot.replyTasks ?? []).flatMap((task) => task.status === "sent" && task.sentMessageId ? [task.sentMessageId] : [])), [snapshot?.autopilot.replyTasks]);
  const humanActionCount = (crm?.actions.filter((action) => !candidateCrmAutopilotOwnsAction(snapshot?.autopilot.agenda, action, Boolean(snapshot?.autopilot.enabled && snapshot.autopilot.armed))).length ?? 0) + (snapshot?.autopilot.agenda.needsHelp.length ?? 0);

  useEffect(() => {
    setView(initialView);
    setQuery("");
  }, [initialView]);

  useEffect(() => {
    if (vacancyHistoryRevisionRef.current === snapshotRevision) return;
    vacancyHistoryRevisionRef.current = snapshotRevision;
    vacancyHistoryRequestRef.current += 1;
    setVacancyHistoryRows(snapshotVacancyEvaluations);
    setVacancyHistoryCursor(snapshotVacancyEvaluationCursor);
    setVacancyHistoryLoading(false);
    setVacancyHistoryError(null);
  }, [snapshotRevision, snapshotVacancyEvaluationCursor, snapshotVacancyEvaluations]);

  useEffect(() => {
    companyRequestRef.current += 1;
    setCompanyRows(crm?.companies ?? []);
    setCompanyCursor(crm?.companyEvaluationNextCursor ?? null);
    setCompanyLoading(false);
    setCompanyPageError(null);
  }, [crm?.companies, crm?.companyEvaluationNextCursor, snapshotRevision]);

  const selectView = (next: CandidateCrmView) => {
    setView(next);
    setQuery("");
  };

  useEffect(() => {
    if (!crm || selectedOpportunityId && opportunityById.has(selectedOpportunityId)) return;
    const firstAction = crm.actions[0]?.opportunityId;
    setSelectedOpportunityId(firstAction ?? crm.opportunities.find((opportunity) => !opportunity.isTerminal)?.opportunityId ?? crm.opportunities[0]?.opportunityId ?? null);
  }, [crm, opportunityById, selectedOpportunityId]);

  useEffect(() => {
    if (!crm || selectedConversationId && conversations.some((conversation) => conversation.conversationId === selectedConversationId)) return;
    const actionable = conversations.find((conversation) => opportunityById.get(conversation.opportunityId)?.waitingParty === "candidate");
    setSelectedConversationId(actionable?.conversationId ?? conversations[0]?.conversationId ?? null);
  }, [conversations, crm, opportunityById, selectedConversationId]);

  useEffect(() => {
    if (!crm || selectedCompanyId && companies.some((company) => company.companyId === selectedCompanyId)) return;
    setSelectedCompanyId(companies[0]?.companyId ?? null);
  }, [companies, crm, selectedCompanyId]);

  useEffect(() => {
    if (!crm || selectedEvaluationId && vacancyEvaluations.some((evaluation) => evaluation.evaluationId === selectedEvaluationId)) return;
    setSelectedEvaluationId(vacancyEvaluations[0]?.evaluationId ?? null);
  }, [crm, selectedEvaluationId, vacancyEvaluations]);

  useEffect(() => {
    if (view !== "inbox") return;
    if (!selectedConversationId) {
      setConversationDetail(null);
      setConversationError(null);
      return;
    }
    let alive = true;
    setConversationLoading(true);
    setConversationError(null);
    void window.nnDesktop.getCandidateCrmConversation(selectedConversationId)
      .then((result) => {
        if (!alive) return;
        if (result.ok) setConversationDetail(result.value);
        else {
          setConversationDetail(null);
          setConversationError("История этого диалога пока недоступна. Обновите CRM или откройте чат на hh.ru.");
        }
      })
      .catch(() => {
        if (!alive) return;
        setConversationDetail(null);
        setConversationError("Не удалось прочитать историю диалога.");
      })
      .finally(() => { if (alive) setConversationLoading(false); });
    return () => { alive = false; };
  }, [conversationReloadKey, selectedConversationId, snapshot?.crm.sourceUpdatedAt, view]);

  const normalizedQuery = query.trim().toLocaleLowerCase("ru-RU");
  const filteredOpportunities = normalizedQuery ? opportunities.filter((opportunity) => searchText(opportunity).includes(normalizedQuery)) : opportunities;
  const selectedOpportunity = selectedOpportunityId ? opportunityById.get(selectedOpportunityId) ?? null : null;
  const selectedConversation = selectedConversationId ? conversations.find((conversation) => conversation.conversationId === selectedConversationId) ?? null : null;
  const selectedConversationOpportunity = selectedConversation ? opportunityById.get(selectedConversation.opportunityId) ?? null : null;
  const selectedCompany = selectedCompanyId ? companies.find((company) => company.companyId === selectedCompanyId) ?? null : null;
  const selectedEvaluation = selectedEvaluationId ? vacancyEvaluations.find((evaluation) => evaluation.evaluationId === selectedEvaluationId) ?? null : null;

  const loadMoreVacancyHistory = async () => {
    if (!vacancyHistoryCursor || vacancyHistoryLoading) return;
    const requestId = vacancyHistoryRequestRef.current + 1;
    vacancyHistoryRequestRef.current = requestId;
    setVacancyHistoryLoading(true);
    setVacancyHistoryError(null);
    try {
      const result = await window.nnDesktop.getCandidateCrmVacancyEvaluationPage({ after: vacancyHistoryCursor, limit: 250 });
      if (vacancyHistoryRequestRef.current !== requestId) return;
      if (!result.ok) {
        setVacancyHistoryError("Не удалось загрузить следующую часть истории. Уже загруженные записи не потеряны.");
        return;
      }
      setVacancyHistoryRows((current) => mergeVacancyEvaluationPages(current, result.value.evaluations));
      setVacancyHistoryCursor(result.value.nextCursor);
    } catch {
      if (vacancyHistoryRequestRef.current === requestId) setVacancyHistoryError("Не удалось загрузить следующую часть истории. Проверьте состояние CRM и повторите.");
    } finally {
      if (vacancyHistoryRequestRef.current === requestId) setVacancyHistoryLoading(false);
    }
  };

  const loadMoreCompanies = async () => {
    if (!companyCursor || companyLoading) return;
    const requestId = companyRequestRef.current + 1;
    companyRequestRef.current = requestId;
    setCompanyLoading(true);
    setCompanyPageError(null);
    try {
      const result = await window.nnDesktop.getCandidateCrmCompanyEvaluationPage({ after: companyCursor, limit: 250 });
      if (companyRequestRef.current !== requestId) return;
      if (!result.ok) {
        setCompanyPageError("Не удалось загрузить следующую часть компаний. Уже загруженные карточки не потеряны.");
        return;
      }
      setCompanyRows((current) => mergeCompanyEvaluationPages(current, result.value.companies));
      setCompanyCursor(result.value.nextCursor);
    } catch {
      if (companyRequestRef.current === requestId) setCompanyPageError("Не удалось загрузить следующую часть компаний. Повторите попытку.");
    } finally {
      if (companyRequestRef.current === requestId) setCompanyLoading(false);
    }
  };

  const exportCandidateCrm = async (kind: CandidateCrmExportKind) => {
    if (exporting) return;
    setExporting(kind);
    setExportStatus(null);
    try {
      const result = await window.nnDesktop.exportCandidateCrm(kind);
      if (!result.ok) setExportStatus({ tone: "error", message: result.error.message });
      else if (!result.value.canceled) {
        setExportStatus({ tone: "ok", message: kind === "personal_archive" ? "Текущие данные CRM сохранены." : "Обезличенный пакет диагностики сохранён." });
        exportMenuRef.current?.removeAttribute("open");
      }
    } catch {
      setExportStatus({ tone: "error", message: "Не удалось сохранить файл. Данные CRM не изменены." });
    } finally {
      setExporting(null);
    }
  };

  return (
    <section id="candidate-crm-content" className="candidate-crm" tabIndex={-1} aria-labelledby="candidate-crm-page-title" data-view={view}>
      <nav className="crm-nav" aria-label="Разделы Candidate CRM">
        <div className="crm-nav-brand">
          <span aria-hidden="true"><Sparkles size={16} /></span>
          <div className="crm-nav-copy"><strong>Candidate CRM</strong><small>Центр трудоустройства</small></div>
        </div>
        <CrmNavButton active={view === "today"} icon={<LayoutDashboard />} label="Сегодня" count={humanActionCount} onClick={() => selectView("today")} />
        <CrmNavButton active={view === "inbox"} icon={<Inbox />} label="Входящие" count={crm?.totals.unreadMessages} onClick={() => selectView("inbox")} />
        <CrmNavButton active={view === "processes"} icon={<ListTodo />} label="Процессы" onClick={() => selectView("processes")} />
        <CrmNavButton active={view === "companies"} icon={<Building2 />} label="Компании" onClick={() => selectView("companies")} />
        <CrmNavButton active={view === "vacancies"} icon={<History />} label="История" count={crm?.totals.evaluatedVacancies} onClick={() => selectView("vacancies")} />
        <CrmNavButton active={view === "autopilot"} icon={<Bot />} label="Мои ответы" count={snapshot?.autopilot.agenda.needsHelp.length} onClick={() => selectView("autopilot")} />
        <div className="crm-nav-spacer" />
        <div className="crm-nav-source">
          <CircleDot aria-hidden="true" size={14} />
          <span className="crm-nav-copy">Сейчас: hh.ru</span>
        </div>
      </nav>

      <div className="crm-workspace">
        <header className="crm-header">
          <div>
            <p className="crm-eyebrow">Candidate CRM · {VIEW_LABELS[view]}</p>
            <h1 id="candidate-crm-page-title">{viewTitle(view)}</h1>
            <p>{viewDescription(view)}</p>
          </div>
          <div className="crm-header-actions">
            <FreshnessStatus snapshot={snapshot} />
            <details ref={exportMenuRef} className="crm-export-menu">
              <summary className="crm-button crm-button-secondary" aria-label="Экспортировать данные Candidate CRM"><Download aria-hidden="true" size={16} /><span>Данные</span></summary>
              <div className="crm-export-popover">
                <header><strong>Ваши данные</strong><span>Сохранение не запускает HH или DeepSeek.</span></header>
                <button type="button" disabled={Boolean(exporting)} onClick={() => void exportCandidateCrm("personal_archive")}><span><strong>Текущие данные CRM</strong><small>Профиль, вакансии, чаты, анкеты и квитанции в JSON</small></span>{exporting === "personal_archive" ? <LoaderCircle className="spin" aria-hidden="true" /> : <Download aria-hidden="true" />}</button>
                <button type="button" disabled={Boolean(exporting)} onClick={() => void exportCandidateCrm("support_bundle")}><span><strong>Пакет для поддержки</strong><small>Только состояния, счётчики и коды ошибок — без текстов и личных данных</small></span>{exporting === "support_bundle" ? <LoaderCircle className="spin" aria-hidden="true" /> : <ShieldCheck aria-hidden="true" />}</button>
                <p>Первый файл содержит чувствительные данные. Храните его как документы соискателя.</p>
              </div>
            </details>
            <button className="crm-button crm-button-secondary" type="button" aria-label={refreshing ? "CRM обновляется" : "Обновить данные CRM"} title={refreshing ? "CRM обновляется" : "Обновить данные CRM"} disabled={refreshing} onClick={onRefresh}>
              {refreshing ? <LoaderCircle className="spin" aria-hidden="true" size={16} /> : <RefreshCw aria-hidden="true" size={16} />}
              <span>{refreshing ? "Собираем данные…" : "Обновить"}</span>
            </button>
            <button className="crm-icon-button" type="button" aria-label="Закрыть Candidate CRM" title="Вернуться в браузер" onClick={onClose}><X aria-hidden="true" size={20} /></button>
          </div>
        </header>

        {exportStatus ? <div className="crm-export-status" data-tone={exportStatus.tone} role={exportStatus.tone === "error" ? "alert" : "status"}>{exportStatus.message}<button type="button" aria-label="Закрыть сообщение об экспорте" onClick={() => setExportStatus(null)}><X aria-hidden="true" size={14} /></button></div> : null}

        {error ? <div className="crm-error" role="alert"><AlertCircle aria-hidden="true" size={16} /><span>{error}</span><button type="button" onClick={onRefresh}>Повторить</button></div> : null}
        {crm?.sourceErrors.length ? <SourceCollectionWarning errors={crm.sourceErrors} completeness={crm.sourceCompleteness} accountLabels={accountLabels} refreshing={refreshing} onRefresh={onRefresh} /> : null}
        {loading && !crm ? <CrmLoading /> : null}
        {crm ? (
          <div className="crm-view-host">
            {view === "today" ? (
              <TodayView
                snapshot={snapshot!}
                selectedOpportunity={selectedOpportunity}
                onOpenSource={onOpenSource}
                accountLabels={accountLabels}
                onRefresh={onRefresh}
                onRefreshSummary={onRefreshSummary}
                onOpenAutopilot={() => selectView("autopilot")}
                onSetOpportunityAutopilot={onSetOpportunityAutopilot}
              />
            ) : null}
            {view === "inbox" ? (
              <InboxView
                conversations={conversations}
                opportunityById={opportunityById}
                selectedConversationId={selectedConversationId}
                selectedConversation={selectedConversation}
                selectedOpportunity={selectedConversationOpportunity}
                detail={conversationDetail}
                detailLoading={conversationLoading}
                detailError={conversationError}
                onRetryDetail={() => setConversationReloadKey((value) => value + 1)}
                filter={inboxFilter}
                query={query}
                onFilter={setInboxFilter}
                onQuery={setQuery}
                onSelect={(conversation) => {
                  setSelectedConversationId(conversation.conversationId);
                  setSelectedOpportunityId(conversation.opportunityId);
                }}
                onOpenSource={onOpenSource}
                onSetConversationAutopilot={onSetConversationAutopilot}
                onSetOpportunityAutopilot={onSetOpportunityAutopilot}
                globalAutopilotActive={Boolean(snapshot?.autopilot.enabled && snapshot.autopilot.armed)}
                accountLabels={accountLabels}
                nnSentMessageIds={nnSentMessageIds}
              />
            ) : null}
            {view === "processes" ? (
              <ProcessesView
                opportunities={filteredOpportunities}
                selectedOpportunityId={selectedOpportunityId}
                selectedOpportunity={selectedOpportunity}
                query={query}
                onQuery={setQuery}
                onSelect={setSelectedOpportunityId}
                onOpenSource={onOpenSource}
                onSetOpportunityAutopilot={onSetOpportunityAutopilot}
                globalAutopilotActive={Boolean(snapshot?.autopilot.enabled && snapshot.autopilot.armed)}
                accountLabels={accountLabels}
              />
            ) : null}
            {view === "companies" ? (
              <CompaniesView
                companies={companies}
                evaluationCompanyTotal={crm.companyEvaluationTotal ?? companies.filter((company) => company.evaluatedVacancyCount > 0).length}
                opportunities={opportunities}
                vacancyEvaluations={vacancyEvaluations}
                selected={selectedCompany}
                query={query}
                onQuery={setQuery}
                onSelect={setSelectedCompanyId}
                onOpenSource={onOpenSource}
                hasMore={companyCursor !== null}
                loadingMore={companyLoading}
                pageError={companyPageError}
                onLoadMore={() => { void loadMoreCompanies(); }}
              />
            ) : null}
            {view === "vacancies" ? (
              <VacancyHistoryView
                evaluations={vacancyEvaluations}
                total={crm.totals.evaluatedVacancies}
                companies={companies}
                selected={selectedEvaluation}
                filter={vacancyHistoryFilter}
                query={query}
                accountLabels={accountLabels}
                onFilter={setVacancyHistoryFilter}
                onQuery={setQuery}
                onSelect={setSelectedEvaluationId}
                onOpenSource={onOpenSource}
                hasMore={vacancyHistoryCursor !== null}
                loadingMore={vacancyHistoryLoading}
                pageError={vacancyHistoryError}
                onLoadMore={() => { void loadMoreVacancyHistory(); }}
              />
            ) : null}
            {view === "autopilot" && snapshot ? (
              <AutopilotView
                snapshot={snapshot.autopilot}
                accountLabels={accountLabels}
                onSetEnabled={onSetAutopilot}
                onSetMode={onSetAutopilotMode}
                onAnswer={onAnswerQuestionnaire}
                onDismiss={onDismissQuestionnaire}
                onRetry={onRetryQuestionnaire}
                onResolveReply={onResolveReply}
                onOpenSource={onOpenSource}
                onOpenDeepSeek={onOpenDeepSeek}
              />
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function AutopilotView({ snapshot, accountLabels, onSetEnabled, onSetMode, onAnswer, onDismiss, onRetry, onResolveReply, onOpenSource, onOpenDeepSeek }: {
  snapshot: CandidateCrmBackendSnapshot["autopilot"];
  accountLabels: ReadonlyMap<string, string>;
  onSetEnabled: (enabled: boolean) => Promise<boolean>;
  onSetMode: (mode: CandidateCrmAutopilotMode) => Promise<boolean>;
  onAnswer: (taskId: string, answers: Record<string, string>) => Promise<boolean>;
  onDismiss: (taskId: string) => Promise<boolean>;
  onRetry: (taskId: string) => Promise<boolean>;
  onResolveReply: (input: CandidateCrmReplyResolutionInput) => Promise<boolean>;
  onOpenSource: (spaceId: string, url: string, webContentsId?: number) => void;
  onOpenDeepSeek: () => void;
}) {
  const [togglePending, setTogglePending] = useState(false);
  const [modePending, setModePending] = useState<CandidateCrmAutopilotMode | null>(null);
  const [tab, setTab] = useState<"work" | "help" | "history">("work");
  const work = [...(snapshot.agenda.current ? [snapshot.agenda.current] : []), ...snapshot.agenda.next];
  const effective = snapshot.enabled && snapshot.armed;
  const savedWork = work.length;
  const completed = snapshot.agenda.completedTodayTotal;
  const dismissed = snapshot.agenda.dismissedTodayTotal;
  const historyTotal = completed + dismissed;
  const receipts = snapshot.actionReceipts ?? [];
  const historyCount = receipts.length + snapshot.runEvents.length || historyTotal;
  const historyItems = [...snapshot.agenda.completedToday, ...snapshot.agenda.dismissedToday]
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt) || left.workItemId.localeCompare(right.workItemId))
    .slice(0, 20);
  const planTotal = savedWork + snapshot.agenda.needsHelp.length + completed;
  const forecast = autopilotForecast(snapshot);
  const status = autopilotStatusSummary(snapshot);
  useEffect(() => {
    if (tab === "work" && !work.length && snapshot.agenda.needsHelp.length) setTab("help");
    if (tab === "help" && !snapshot.agenda.needsHelp.length && work.length) setTab("work");
  }, [snapshot.agenda.needsHelp.length, tab, work.length]);
  const toggle = async () => {
    if (togglePending) return;
    setTogglePending(true);
    try {
      await onSetEnabled(!effective);
    } finally {
      setTogglePending(false);
    }
  };
  const selectMode = async (mode: CandidateCrmAutopilotMode) => {
    if (modePending || mode === snapshot.mode) return;
    setModePending(mode);
    try {
      await onSetMode(mode);
    } finally {
      setModePending(null);
    }
  };
  const modeDescription = snapshot.mode === "review"
    ? "NN готовит ответы и анкеты, а отправляет только после вашего точного разрешения."
    : snapshot.mode === "automatic"
      ? "NN самостоятельно выполняет только узко распознанную рутину; важные решения всегда возвращает вам."
      : "NN продолжает читать HH по расписанию, но не готовит и не отправляет ответы или анкеты.";
  return (
    <div className="crm-autopilot">
      <section className="crm-autopilot-control" aria-labelledby="crm-autopilot-title">
        <div className="crm-autopilot-mark" aria-hidden="true"><Bot /></div>
        <div className="crm-autopilot-copy">
          <p>Анкеты и переписки</p>
          <h2 id="crm-autopilot-title">Ответы работодателям</h2>
          <span>{modeDescription}</span>
          <div className="crm-autopilot-modes" role="group" aria-label="Режим ответов работодателям">
            <button type="button" aria-pressed={snapshot.mode === "off"} disabled={modePending !== null} onClick={() => void selectMode("off")}>Выключен</button>
            <button type="button" aria-pressed={snapshot.mode === "review"} disabled={modePending !== null} onClick={() => void selectMode("review")}>С проверкой</button>
            <button type="button" aria-pressed={snapshot.mode === "automatic"} disabled={modePending !== null} onClick={() => void selectMode("automatic")}>Автоматически</button>
          </div>
        </div>
        <button className="crm-autopilot-switch" type="button" disabled={togglePending || modePending !== null} data-state={effective ? "active" : snapshot.enabled ? "resume_required" : "paused"} onClick={() => void toggle()}>
          {effective ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
          <strong>{togglePending ? "Сохраняем…" : effective ? "Поставить на паузу" : snapshot.enabled ? "Продолжить ответы" : "Включить ответы"}</strong>
        </button>
      </section>
      <section className="crm-autopilot-now" data-state={status.state} aria-label="Текущее состояние ответов работодателям">
        <div className="crm-autopilot-now-icon" aria-hidden="true">{status.state === "help" ? <AlertCircle /> : status.state === "working" ? <LoaderCircle className="spin" /> : status.state === "watching" ? <Eye /> : <Bot />}</div>
        <div className="crm-autopilot-now-copy"><p>{status.eyebrow}</p><h3>{status.title}</h3><span>{status.detail}</span></div>
        <div className="crm-autopilot-forecast">
          <strong>{forecast.value}</strong>
          <span>{forecast.label}</span>
        </div>
        {snapshot.agenda.current ? <AutopilotPhaseRail snapshot={snapshot} item={snapshot.agenda.current} /> : null}
        <div className="crm-autopilot-plan-progress">
          <progress max={Math.max(1, planTotal)} value={completed} aria-label={`Готово сегодня: ${completed} из ${planTotal}`} />
          <span>Готово сегодня: {completed}{planTotal ? ` из ${planTotal}` : ""}</span>
          {snapshot.agenda.nextWakeAt && !snapshot.running ? <span>Проверит HH в {formatClock(snapshot.agenda.nextWakeAt)}</span> : null}
        </div>
      </section>
      <section className="crm-autopilot-summary" aria-label="Состояние ответов работодателям">
        <div><strong>{savedWork}</strong><span>{effective ? "в работе" : "сохранено до продолжения"}</span></div>
        <div><strong>{snapshot.agenda.needsHelp.length}</strong><span>нужна помощь</span></div>
        <div><strong>{completed}</strong><span>готово сегодня</span></div>
        <div><strong>{snapshot.running ? "Сейчас" : snapshot.nextWakeAt ? relativeTime(snapshot.nextWakeAt) : "—"}</strong><span>{snapshot.running ? "обрабатывает" : "следующая проверка"}</span></div>
      </section>
      <section className="crm-section crm-autopilot-queue" aria-labelledby="crm-autopilot-queue-title">
        <SectionHeading eyebrow="План" title={effective ? "Работа с ответами" : "Сохранённый план ответов"} meta={`${savedWork + snapshot.agenda.needsHelp.length} ${plural(savedWork + snapshot.agenda.needsHelp.length, "задача", "задачи", "задач")}`} />
        <div className="crm-autopilot-tabs" role="group" aria-label="Фильтр задач по состоянию">
          <button type="button" aria-pressed={tab === "work"} onClick={() => setTab("work")}>{effective ? "В работе" : "Сохранено"} <span>{savedWork}</span></button>
          <button type="button" aria-pressed={tab === "help"} onClick={() => setTab("help")}>Нужна помощь <span>{snapshot.agenda.needsHelp.length}</span></button>
          <button type="button" aria-pressed={tab === "history"} onClick={() => setTab("history")}>История <span>{historyCount}</span></button>
        </div>
        {tab === "work" ? (
          work.length ? <div className="crm-autopilot-list">{work.map((item) => { const task = item.kind === "questionnaire" ? snapshot.tasks.find((candidate) => candidate.taskId === item.workItemId) : null; const replyTask = item.kind === "reply" ? snapshot.replyTasks.find((candidate) => candidate.taskId === item.workItemId) : undefined; return <AutopilotWorkRow key={item.workItemId} item={item} formTabId={task?.formTabId} manualHandoff={task?.manualHandoff} replyTask={replyTask} accountLabel={accountLabels.get(item.accountSpaceId)} current={snapshot.agenda.current?.workItemId === item.workItemId} onOpenSource={onOpenSource} onOpenDeepSeek={onOpenDeepSeek} onRetry={onRetry} onResolveReply={onResolveReply} />; })}</div>
            : <CrmInlineEmpty icon={<CheckCircle2 />} title={effective ? "Очередь пуста" : "Ответы не запущены"} description={effective ? "Новые сообщения и анкеты попадут сюда после проверки HH." : "Сохранённые задачи не будут выполняться, пока вы не продолжите ответы."} />
        ) : null}
        {tab === "help" ? (
          snapshot.agenda.needsHelp.length ? <div className="crm-autopilot-list">{snapshot.agenda.needsHelp.map((item) => {
            const questionnaire = snapshot.tasks.find((task) => task.taskId === item.workItemId);
            const replyTask = snapshot.replyTasks.find((task) => task.taskId === item.workItemId);
            return questionnaire?.status === "awaiting_user" ? <QuestionnaireTaskRow key={item.workItemId} task={questionnaire} active={false} accountLabel={accountLabels.get(item.accountSpaceId)} onAnswer={onAnswer} onDismiss={onDismiss} onRetry={onRetry} onOpenSource={onOpenSource} />
              : <AutopilotWorkRow key={item.workItemId} item={item} formTabId={questionnaire?.formTabId} manualHandoff={questionnaire?.manualHandoff} replyTask={replyTask} accountLabel={accountLabels.get(item.accountSpaceId)} current={false} onOpenSource={onOpenSource} onOpenDeepSeek={onOpenDeepSeek} onRetry={onRetry} onResolveReply={onResolveReply} />;
          })}</div> : <CrmInlineEmpty icon={<CheckCircle2 />} title="Помощь не требуется" description="NN продолжает только те шаги, для которых достаточно подтверждённых данных." />
        ) : null}
        {tab === "history" ? (
          historyItems.length || receipts.length || snapshot.runEvents.length ? <div className="crm-autopilot-history">
            <section aria-labelledby="crm-autopilot-completed-title">
              <div className="crm-autopilot-history-heading"><div><h3 id="crm-autopilot-completed-title">Завершено сегодня</h3><p>Ответы, анкеты и осознанно закрытые задачи.</p></div><span>{historyTotal}</span></div>
              {historyItems.length ? <div className="crm-autopilot-list">{historyItems.map((item) => <AutopilotWorkRow key={item.workItemId} item={item} replyTask={snapshot.replyTasks.find((task) => task.taskId === item.workItemId)} accountLabel={accountLabels.get(item.accountSpaceId)} current={false} onOpenSource={onOpenSource} onOpenDeepSeek={onOpenDeepSeek} onRetry={onRetry} onResolveReply={onResolveReply} />)}</div> : <CrmInlineEmpty icon={<FileCheck2 />} title="Сегодня ещё ничего не завершено" description="Завершённые задачи появятся здесь." />}
              {historyTotal > historyItems.length ? <p className="crm-autopilot-history-note">Показаны последние {historyItems.length} из {historyTotal} закрытых сегодня задач.</p> : null}
            </section>
            <section className="crm-action-receipts" aria-labelledby="crm-action-receipts-title">
              <div className="crm-autopilot-history-heading"><div><h3 id="crm-action-receipts-title">Исходы внешних действий</h3><p>Последние {receipts.length} квитанций. «Подтверждено» означает, что NN получил доказательство от HH или Google Forms.</p></div><span>{receipts.length}</span></div>
              {receipts.length ? <ol>{receipts.map((receipt) => <ActionReceiptRow key={receipt.receiptId} receipt={receipt} accountLabels={accountLabels} />)}</ol> : <CrmInlineEmpty icon={<ShieldCheck />} title="Внешних действий пока нет" description="После ответа или отправки анкеты здесь появится точный подтверждённый исход." />}
            </section>
            <section className="crm-run-events" aria-labelledby="crm-run-events-title">
              <div className="crm-autopilot-history-heading"><div><h3 id="crm-run-events-title">Технический журнал</h3><p>Последние {snapshot.runEvents.length} команд и этапов. Завершение команды само по себе не доказывает внешнюю отправку.</p></div><span>{snapshot.runEvents.length}</span></div>
              {snapshot.runEvents.length ? <ol>{snapshot.runEvents.map((event) => <AutopilotRunEventRow key={event.eventId} event={event} accountLabels={accountLabels} />)}</ol> : <CrmInlineEmpty icon={<History />} title="Журнал пока пуст" description="Новые операции NN появятся после следующего запуска ответов." />}
            </section>
          </div> : <CrmInlineEmpty icon={<FileCheck2 />} title="История пока пуста" description="Завершённые задачи и фактические операции NN появятся здесь." />
        ) : null}
      </section>
    </div>
  );
}

function AutopilotRunEventRow({ event, accountLabels }: { event: CandidateCrmAutopilotRunEvent; accountLabels: ReadonlyMap<string, string> }) {
  const failed = event.event === "operation_failed" || event.event === "needs_help" || event.event === "mutation_uncertain";
  const confirmed = event.event === "completed" || event.event === "mutation_confirmed";
  const duration = runEventDuration(event);
  const accountLabel = accountLabels.get(event.providerSpaceId ?? event.accountSpaceId)
    ?? (event.provider === "deepseek" ? "Аккаунт DeepSeek" : event.provider === "google_forms" ? "Профиль формы" : event.provider === "hh" ? "Аккаунт HH" : "Ответы работодателям");
  return (
    <li className="crm-run-event" data-state={failed ? "failed" : confirmed ? "done" : "info"}>
      <span className="crm-run-event-icon" aria-hidden="true">{failed ? <AlertCircle /> : event.event === "started" || event.event === "phase_changed" ? <LoaderCircle /> : confirmed ? <CheckCircle2 /> : <CircleDot />}</span>
      <div className="crm-run-event-copy">
        <strong>{runEventLabel(event)}</strong>
        <span>{runEventProviderLabel(event.provider)} · {accountLabel}{duration ? ` · ${duration}` : ""}</span>
        <details>
          <summary>Технические детали</summary>
          <dl>
            <div><dt>Этап</dt><dd>{humanizeCode(event.phase)}</dd></div>
            <div><dt>Попытка</dt><dd>{event.attempt + 1}</dd></div>
            {event.commandId ? <div><dt>Команда</dt><dd>{event.commandId}</dd></div> : null}
            {event.operationId ? <div><dt>Операция</dt><dd>{shortTechnicalId(event.operationId)}</dd></div> : null}
            {event.errorCode ? <div><dt>Результат</dt><dd>{autopilotErrorLabel(event.errorCode)}</dd></div> : null}
          </dl>
        </details>
      </div>
      <time dateTime={event.occurredAt} title={formatDateTime(event.occurredAt)}>{formatRunEventTime(event.occurredAt)}</time>
    </li>
  );
}

function ActionReceiptRow({ receipt, accountLabels }: { receipt: CandidateCrmActionReceiptView; accountLabels: ReadonlyMap<string, string> }) {
  const confirmed = receipt.status === "confirmed";
  const uncertain = receipt.status === "uncertain";
  const account = accountLabels.get(receipt.accountSpaceId) ?? (receipt.provider === "hh" ? "Аккаунт HH" : "Аккаунт формы");
  const title = confirmed
    ? receipt.workKind === "reply" ? "Ответ подтверждён на HH" : "Отправка анкеты подтверждена"
    : uncertain ? "Результат требует ручной проверки"
      : receipt.status === "not_executed" ? "Внешнее действие не выполнялось" : "Внешнее действие ожидает подтверждения";
  const detail = confirmed
    ? receipt.confirmationKind === "provider_message_id" ? "HH вернул идентификатор сообщения." : receipt.confirmationKind === "confirmation_page" ? "Google Forms показал страницу подтверждения." : "NN сверил результат на живой странице."
    : uncertain ? "NN не повторяет действие вслепую: сначала нужно сверить результат." : receipt.status === "not_executed" ? "Команда была остановлена до внешней отправки." : "Квитанция записана до команды; окончательный исход ещё не получен.";
  return (
    <li className="crm-run-event crm-action-receipt" data-state={uncertain ? "failed" : confirmed ? "done" : "info"}>
      <span className="crm-run-event-icon" aria-hidden="true">{uncertain ? <AlertCircle /> : confirmed ? <ShieldCheck /> : <CircleDot />}</span>
      <div className="crm-run-event-copy">
        <strong>{title}</strong>
        <span>{account} · {receipt.workKind === "reply" ? "переписка" : "анкета"}</span>
        <p>{detail}</p>
        <details>
          <summary>Что именно сделал NN</summary>
          {receipt.sourceText ? <div className="crm-receipt-trigger"><strong>Что вызвало действие</strong><blockquote>{receipt.sourceText}</blockquote>{receipt.sourceObservedAt ? <time dateTime={receipt.sourceObservedAt}>Получено {formatDateTime(receipt.sourceObservedAt)}</time> : null}</div> : null}
          {receipt.action.kind === "reply" ? <blockquote>{receipt.action.text}</blockquote> : <ol className="crm-receipt-answers">{receipt.action.answers.map((answer) => <li key={answer.questionId}><strong>{answer.questionTitle ?? "Вопрос анкеты"}</strong><span>{answer.answerType === "text" ? answer.text : answer.answerType === "single_choice" ? answer.option : answer.options.join(", ")}</span></li>)}</ol>}
          <dl>
            <div><dt>Цель</dt><dd>{receipt.provider === "hh" ? `Чат HH · ${shortTechnicalId(receipt.targetId)}` : `Google Forms · ${shortTechnicalId(receipt.targetId)}`}</dd></div>
            <div><dt>Аккаунт</dt><dd>{account}</dd></div>
            {receipt.executionIdentity?.signedInEmail ? <div><dt>Google-аккаунт</dt><dd>{receipt.executionIdentity.signedInEmail}</dd></div> : null}
            <div><dt>Статус</dt><dd>{confirmed ? "Подтверждено источником" : uncertain ? "Исход неизвестен" : receipt.status === "not_executed" ? "Не выполнялось" : "Ожидает подтверждения"}</dd></div>
          </dl>
        </details>
      </div>
      <time dateTime={receipt.settledAt ?? receipt.scheduledAt} title={formatDateTime(receipt.settledAt ?? receipt.scheduledAt)}>{formatRunEventTime(receipt.settledAt ?? receipt.scheduledAt)}</time>
    </li>
  );
}

function AutopilotWorkRow({ item, formTabId, manualHandoff, replyTask, accountLabel, current, onOpenSource, onOpenDeepSeek, onRetry, onResolveReply }: {
  item: CandidateCrmAutopilotWorkItem;
  formTabId?: number | null;
  manualHandoff?: CandidateCrmQuestionnaireManualHandoff | null;
  replyTask?: CandidateCrmReplyTask;
  accountLabel?: string;
  current: boolean;
  onOpenSource: (spaceId: string, url: string, webContentsId?: number) => void;
  onOpenDeepSeek: () => void;
  onRetry: (taskId: string) => Promise<boolean>;
  onResolveReply: (input: CandidateCrmReplyResolutionInput) => Promise<boolean>;
}) {
  const [resolutionPending, setResolutionPending] = useState<CandidateCrmReplyResolutionAction | null>(null);
  const [resolutionError, setResolutionError] = useState<string | null>(null);
  const openLabel = item.userAction === "login_deepseek" ? "Открыть DeepSeek" : item.userAction === "login" ? "Войти" : item.kind === "reply" ? "Открыть чат" : item.userAction === "complete_form" ? "Открыть анкету" : item.userAction === "review_draft" ? "Открыть черновик" : "Открыть";
  const sensitiveHandoff = item.errorCode?.includes("manual_sensitive_data_required") === true;
  const externalActionHandoff = item.errorCode?.includes("manual_external_action_required") === true;
  const assessmentHandoff = item.errorCode?.includes("manual_assessment_required") === true;
  const continueLabel = item.userAction === "review_draft" ? "Продолжить после проверки" : assessmentHandoff ? "Я выполнил задание, проверить" : sensitiveHandoff || externalActionHandoff ? "Я отправил анкету, проверить" : manualHandoff?.kind === "file_upload" || item.errorCode?.includes("manual_file_upload_required") ? "Я загрузил файл, продолжить" : manualHandoff?.kind === "field" ? "Я проверил поле, продолжить" : "Продолжить после проверки";
  const replyNeedsDecision = replyTask?.status === "awaiting_user";
  const replyAwaitingReview = replyNeedsDecision
    && replyTask?.lastErrorCode === "candidate_crm_reply_review_required"
    && Boolean(replyTask.answerText && replyTask.approvalHash);
  const replyUncertain = replyTask?.status === "sending" || replyTask?.status === "reconciling";
  const resolveReply = async (action: CandidateCrmReplyResolutionAction) => {
    if (!replyTask || resolutionPending) return;
    if (action === "dismiss") {
      const message = replyUncertain
        ? "NN перестанет проверять, ушло ли это сообщение, и не станет отправлять его повторно. Запись останется в истории. Продолжить?"
        : "NN больше не будет отвечать на это сообщение. Новое сообщение рекрутера создаст новую задачу. Продолжить?";
      if (!window.confirm(message)) return;
    }
    setResolutionError(null);
    setResolutionPending(action);
    const input: CandidateCrmReplyResolutionInput = action === "approve"
      ? { taskId: replyTask.taskId, action, actionHash: replyTask.approvalHash as `sha256:${string}` }
      : { taskId: replyTask.taskId, action };
    const ok = await onResolveReply(input);
    if (!ok) setResolutionError(action === "recheck" ? "Не удалось обновить чат. Ничего не отправлено; попробуйте ещё раз." : action === "approve" ? "Не удалось подтвердить отправку. Ничего не отправлено; обновите задачу и попробуйте снова." : "Не удалось закрыть задачу.");
    setResolutionPending(null);
  };
  return (
    <article className="crm-autopilot-work" data-state={item.state} data-current={current || undefined}>
      <span className="crm-questionnaire-icon" aria-hidden="true">{item.kind === "questionnaire" ? <FileCheck2 /> : <MessageCircle />}</span>
      <div><strong>{item.title}</strong><span>{item.step}</span><small>{accountLabel ?? "Аккаунт HH"} · {item.detail}{item.attemptCount ? ` · попытка ${item.attemptCount}` : ""}{item.nextAttemptAt ? ` · повтор ${relativeTime(item.nextAttemptAt)}` : ""}</small>{replyAwaitingReview ? <div className="crm-reply-review" role="note"><strong>Готово к вашей проверке</strong><p>Работодателю пока ничего не отправлено.</p><blockquote>{replyTask?.answerText}</blockquote></div> : manualHandoff ? <ManualHandoffNotice handoff={manualHandoff} sensitive={sensitiveHandoff} assessment={assessmentHandoff} externalAction={externalActionHandoff} /> : item.errorCode ? <p className="crm-questionnaire-error"><AlertCircle aria-hidden="true" size={14} />{autopilotErrorLabel(item.errorCode)}</p> : null}{resolutionError ? <p className="crm-questionnaire-error" role="alert"><AlertCircle aria-hidden="true" size={14} />{resolutionError}</p> : null}</div>
      <span className="crm-questionnaire-status" data-status={item.state}>{autopilotStateLabel(item.state)}</span>
      <footer>
        <button className="crm-button crm-button-secondary" type="button" onClick={() => item.userAction === "login_deepseek" ? onOpenDeepSeek() : onOpenSource(item.accountSpaceId, item.sourceUrl, formTabId ?? undefined)}><ExternalLink aria-hidden="true" size={16} />{openLabel}</button>
        {item.secondarySourceUrl ? <button className="crm-button crm-button-secondary" type="button" onClick={() => onOpenSource(item.accountSpaceId, item.secondarySourceUrl!)}><MessageCircle aria-hidden="true" size={16} />Исходный чат</button> : null}
        {item.userAction === "retry" || item.userAction === "complete_form" || item.userAction === "review_draft" ? <button className="crm-button crm-button-primary" type="button" onClick={() => void onRetry(item.workItemId)}>{item.userAction === "retry" ? <RotateCcw aria-hidden="true" size={16} /> : <CheckCircle2 aria-hidden="true" size={16} />}{item.userAction === "retry" ? "Повторить" : continueLabel}</button> : null}
        {replyAwaitingReview ? <button className="crm-button crm-button-primary" type="button" disabled={resolutionPending !== null} onClick={() => void resolveReply("approve")}><CheckCircle2 aria-hidden="true" size={16} />{resolutionPending === "approve" ? "Отправляем…" : "Отправить сейчас"}</button> : replyNeedsDecision || replyUncertain ? <button className="crm-button crm-button-primary" type="button" disabled={resolutionPending !== null} onClick={() => void resolveReply("recheck")}><RefreshCw aria-hidden="true" size={16} />{resolutionPending === "recheck" ? "Проверяем…" : replyNeedsDecision ? "Я ответил — проверить" : "Проверить ещё раз"}</button> : null}
        {replyNeedsDecision || replyUncertain ? <button className="crm-button crm-button-secondary" type="button" disabled={resolutionPending !== null} onClick={() => void resolveReply("dismiss")}><X aria-hidden="true" size={16} />{resolutionPending === "dismiss" ? "Закрываем…" : replyNeedsDecision ? "Ответ не нужен" : "Прекратить отслеживание"}</button> : null}
      </footer>
    </article>
  );
}

function ManualHandoffNotice({ handoff, sensitive = false, assessment = false, externalAction = false }: { handoff: CandidateCrmQuestionnaireManualHandoff; sensitive?: boolean; assessment?: boolean; externalAction?: boolean }) {
  const titles = handoff.questions.map((question) => `«${question.questionTitle}»`).join(", ");
  return (
    <div className="crm-manual-handoff" role="note">
      <AlertCircle aria-hidden="true" size={16} />
      <span><strong>{assessment ? "Выполните самостоятельно" : sensitive || externalAction ? "Только вручную" : handoff.kind === "file_upload" ? "Нужен файл" : "Нужна проверка поля"}</strong><small>{assessment ? `${titles} прямо запрещает помощь ИИ. NN не передаёт задание DeepSeek и не заполняет ответ.` : sensitive ? `${titles} просит чувствительные или чужие данные. NN не передаёт их DeepSeek и не нажимает «Отправить».` : externalAction ? `${titles} просит открыть внешний сервис, установить приложение или передать код. NN не выполняет это и не передаёт ваш ответ DeepSeek.` : handoff.kind === "file_upload" ? `Загрузите файл в ${titles}. Остальные ответы сохранены.` : `Проверьте ${titles}. NN не стал перезаписывать введённое вами значение.`}</small></span>
    </div>
  );
}

function AutopilotPhaseRail({ snapshot, item }: { snapshot: CandidateCrmBackendSnapshot["autopilot"]; item: CandidateCrmAutopilotWorkItem }) {
  const questionnaire = item.kind === "questionnaire" ? snapshot.tasks.find((task) => task.taskId === item.workItemId) : null;
  const reply = item.kind === "reply" ? snapshot.replyTasks.find((task) => task.taskId === item.workItemId) : null;
  const labels = item.kind === "questionnaire" ? ["Прочитать", "Подготовить", "Заполнить", "Подтвердить"] : ["Проверить", "Подготовить", "Отправить", "Подтвердить"];
  const active = questionnaire ? questionnairePhaseIndex(questionnaire.status) : reply ? replyPhaseIndex(reply.status) : 0;
  return (
    <ol className="crm-autopilot-phase-rail" aria-label={`Этапы задачи: ${item.title}`}>
      {labels.map((label, index) => (
        <li key={label} data-state={index < active ? "done" : index === active ? "current" : "next"} aria-current={index === active ? "step" : undefined}>
          <span>{index < active ? <CheckCircle2 /> : index + 1}</span><strong>{label}</strong>
        </li>
      ))}
    </ol>
  );
}

function QuestionnaireTaskRow({ task, active, accountLabel, onAnswer, onDismiss, onRetry, onOpenSource }: {
  task: CandidateCrmQuestionnaireTask;
  active: boolean;
  accountLabel?: string;
  onAnswer: (taskId: string, answers: Record<string, string>) => Promise<boolean>;
  onDismiss: (taskId: string) => Promise<boolean>;
  onRetry: (taskId: string) => Promise<boolean>;
  onOpenSource: (spaceId: string, url: string, webContentsId?: number) => void;
}) {
  const [dismissPending, setDismissPending] = useState(false);
  const dismiss = async () => {
    if (dismissPending || !window.confirm("Не отправлять эту анкету? NN закроет только эту задачу и сохранит её в истории.")) return;
    setDismissPending(true);
    const accepted = await onDismiss(task.taskId);
    if (!accepted) setDismissPending(false);
  };
  return (
    <article className="crm-questionnaire" data-status={task.status} data-active={active || undefined}>
      <header>
        <span className="crm-questionnaire-icon" aria-hidden="true"><FileCheck2 size={16} /></span>
        <div><strong>{task.formTitle ?? "Анкета работодателя"}</strong><small>{accountLabel ?? "Аккаунт HH"} · обнаружена {relativeTime(task.detectedAt)}</small></div>
        <span className="crm-questionnaire-status" data-status={task.status}>{active ? "Обрабатываем" : questionnaireStatusLabel(task.status)}</span>
      </header>
      <div className="crm-questionnaire-progress">
        <span><strong>{task.answeredCount}</strong> из {task.questionCount || "—"} ответов готовы</span>
        {task.submittedAt ? <span>Отправлена {relativeTime(task.submittedAt)}</span> : null}
      </div>
      {task.status === "awaiting_user" ? <QuestionnaireClarifications task={task} onAnswer={onAnswer} /> : null}
      {task.lastErrorCode ? <p className="crm-questionnaire-error" role="alert"><AlertCircle aria-hidden="true" size={16} />{questionnaireErrorLabel(task.lastErrorCode)}</p> : null}
      <footer>
        <button className="crm-button crm-button-secondary" type="button" onClick={() => onOpenSource(task.accountSpaceId, task.formUrl, task.formTabId ?? undefined)}><ExternalLink aria-hidden="true" size={16} />Открыть анкету</button>
        <button className="crm-button crm-button-secondary" type="button" onClick={() => onOpenSource(task.accountSpaceId, `https://hh.ru/chat/${encodeURIComponent(task.chatId)}`)}><MessageCircle aria-hidden="true" size={16} />Открыть чат</button>
        {task.status === "awaiting_user" ? <button className="crm-button crm-button-secondary" type="button" disabled={dismissPending} onClick={() => void dismiss()}><X aria-hidden="true" size={16} />{dismissPending ? "Закрываем…" : "Не отправлять анкету"}</button> : null}
        {(task.status === "failed" || task.status === "retry_wait") ? <button className="crm-button crm-button-primary" type="button" onClick={() => void onRetry(task.taskId)}><RotateCcw aria-hidden="true" size={16} />Повторить</button> : null}
      </footer>
    </article>
  );
}

function QuestionnaireClarifications({ task, onAnswer }: { task: CandidateCrmQuestionnaireTask; onAnswer: (taskId: string, answers: Record<string, string>) => Promise<boolean> }) {
  const reviewConfirmation = task.clarifications.find((item) => item.questionId === CANDIDATE_CRM_FORM_SUBMIT_CONFIRMATION_ID);
  const [answers, setAnswers] = useState<Record<string, string>>(() => reviewConfirmation?.options?.[0] ? { [reviewConfirmation.questionId]: reviewConfirmation.options[0] } : {});
  const [pending, setPending] = useState(false);
  const complete = task.clarifications.every((item) => clarificationComplete(item, answers[item.questionId]));
  const setMultiChoice = (item: CandidateCrmQuestionnaireClarification, option: string, checked: boolean) => {
    setAnswers((current) => {
      const selected = clarificationMultiChoice(current[item.questionId]);
      const next = checked ? [...new Set([...selected, option])] : selected.filter((candidate) => candidate !== option);
      return { ...current, [item.questionId]: next.length ? JSON.stringify(next) : "" };
    });
  };
  const submit = async () => {
    if (!complete || pending) return;
    setPending(true);
    const accepted = await onAnswer(task.taskId, answers);
    if (!accepted) setPending(false);
  };
  return (
    <form className="crm-questionnaire-clarifications" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <fieldset disabled={pending}>
        <legend>{reviewConfirmation ? "Проверьте ответы перед отправкой" : `Не хватает ${task.clarifications.length} ${plural(task.clarifications.length, "ответа", "ответов", "ответов")}, чтобы продолжить`}</legend>
        {reviewConfirmation ? <div className="crm-questionnaire-review" role="note">
          <p>{reviewConfirmation.prompt}</p>
          <ol>{(task.draftAnswers ?? []).map((answer) => <li key={answer.questionId}><strong>{answer.questionTitle ?? "Вопрос анкеты"}</strong><span>{answer.answerType === "text" ? answer.text : answer.answerType === "single_choice" ? answer.option : answer.options.join(", ")}</span></li>)}</ol>
          <small>После вашего клика NN заново сверит форму и аккаунт, затем введёт именно эти ответы и попытается отправить форму один раз.</small>
        </div> : null}
        {task.clarifications.filter((item) => item.questionId !== CANDIDATE_CRM_FORM_SUBMIT_CONFIRMATION_ID).map((item) => item.answerType === "multi_choice" && item.options?.length ? (
          <fieldset className="crm-clarification-field crm-clarification-options" key={item.questionId}>
            <legend>{item.prompt}</legend>
            <small>{item.questionTitle}</small>
            {item.options.map((option) => <label key={option}><input type="checkbox" checked={clarificationMultiChoice(answers[item.questionId]).includes(option)} onChange={(event) => setMultiChoice(item, option, event.target.checked)} /><span>{option}</span></label>)}
          </fieldset>
        ) : (
          <label className="crm-clarification-field" key={item.questionId}>
            <span>{item.prompt}</span>
            <small>{item.questionTitle}</small>
            {item.answerType === "single_choice" && item.options?.length
              ? <select value={answers[item.questionId] ?? ""} onChange={(event) => setAnswers((current) => ({ ...current, [item.questionId]: event.target.value }))} required><option value="" disabled>Выберите точный вариант</option>{item.options.map((option) => <option key={option} value={option}>{option}</option>)}</select>
              : <textarea value={answers[item.questionId] ?? ""} onChange={(event) => setAnswers((current) => ({ ...current, [item.questionId]: event.target.value }))} required rows={3} />}
          </label>
        ))}
        <button className="crm-button crm-button-primary" type="submit" disabled={!complete || pending}>{pending ? <LoaderCircle className="spin" aria-hidden="true" size={16} /> : reviewConfirmation ? <CheckCircle2 aria-hidden="true" size={16} /> : <Sparkles aria-hidden="true" size={16} />}{pending ? reviewConfirmation ? "Проверяем и отправляем…" : "Передаём ответы…" : reviewConfirmation ? "Заполнить и отправить сейчас" : "Продолжить автоматически"}</button>
      </fieldset>
    </form>
  );
}

function clarificationMultiChoice(value: string | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) && parsed.every((option) => typeof option === "string") ? parsed : [];
  } catch {
    return [];
  }
}

function clarificationComplete(item: CandidateCrmQuestionnaireClarification, value: string | undefined): boolean {
  if (item.answerType === "multi_choice") return clarificationMultiChoice(value).length > 0;
  return Boolean(value?.trim());
}

type CrmMasterDetail = {
  pane: "list" | "detail";
  listRef: RefObject<HTMLElement | null>;
  backRef: RefObject<HTMLButtonElement | null>;
  open: (trigger: HTMLElement) => void;
  close: () => void;
};

function useCrmMasterDetail(resetKey: string): CrmMasterDetail {
  const [pane, setPane] = useState<"list" | "detail">("list");
  const listRef = useRef<HTMLElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  useEffect(() => { setPane("list"); }, [resetKey]);
  useLayoutEffect(() => {
    if (pane !== "detail" || !backRef.current?.getClientRects().length) return;
    backRef.current.focus({ preventScroll: true });
  }, [pane]);
  const open = (trigger: HTMLElement) => {
    returnFocusRef.current = trigger;
    setPane("detail");
  };
  const close = () => {
    setPane("list");
    requestAnimationFrame(() => {
      const target = returnFocusRef.current?.isConnected ? returnFocusRef.current : listRef.current?.querySelector<HTMLElement>("button");
      target?.focus({ preventScroll: true });
    });
  };
  return { pane, listRef, backRef, open, close };
}

function CrmNarrowBackButton({ control }: { control: CrmMasterDetail }) {
  return <button ref={control.backRef} className="crm-narrow-back" type="button" onClick={control.close}><ArrowLeft aria-hidden="true" size={16} />К списку</button>;
}

function CrmNavButton({ active, icon, label, count, onClick }: { active: boolean; icon: ReactNode; label: string; count?: number; onClick: () => void }) {
  return (
    <button className="crm-nav-button" type="button" data-active={active || undefined} aria-current={active ? "page" : undefined} onClick={onClick} title={label}>
      {icon}<span className="crm-nav-copy">{label}</span>{count ? <span className="crm-nav-count">{compactNumber(count)}</span> : null}
    </button>
  );
}

function FreshnessStatus({ snapshot }: { snapshot: CandidateCrmBackendSnapshot | null }) {
  if (!snapshot) return null;
  const running = snapshot.collection.status === "running";
  const interrupted = snapshot.collection.status === "interrupted";
  const freshness = snapshot.crm.freshness;
  const completeness = snapshot.crm.sourceCompleteness;
  const incomplete = interrupted || completeness === "partial";
  const failed = completeness === "failed";
  const attemptAt = snapshot.collection.lastFinishedAt ?? snapshot.collection.lastStartedAt ?? snapshot.crm.lastCollectionAt;
  const attempt = running ? "Проверка HH идёт"
    : failed ? `Последняя попытка не удалась${attemptAt ? ` ${relativeTime(attemptAt)}` : ""}`
      : incomplete ? `Последняя попытка неполная${attemptAt ? ` ${relativeTime(attemptAt)}` : ""}`
        : attemptAt ? `Проверено ${relativeTime(attemptAt)}` : "Проверок ещё не было";
  const confirmed = freshness === "empty" ? "Подтверждённых данных пока нет" : `Данные HH ${relativeTime(snapshot.crm.sourceUpdatedAt)}`;
  return (
    <span className="crm-freshness" data-state={running ? "running" : failed ? "failed" : incomplete ? "partial" : freshness} title={`${attempt}. ${confirmed}.`}>
      <span aria-hidden="true" />
      <span className="crm-freshness-copy"><strong>{attempt}</strong><small>{confirmed}</small></span>
    </span>
  );
}

function SourceCollectionWarning({ errors, completeness, accountLabels, refreshing, onRefresh }: {
  errors: readonly string[];
  completeness: CandidateCrmBackendSnapshot["crm"]["sourceCompleteness"];
  accountLabels: ReadonlyMap<string, string>;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const first = sourceErrorLabel(errors[0] ?? "", accountLabels);
  const rest = errors.length > 1 ? ` Ещё проблем: ${errors.length - 1}.` : "";
  return (
    <div className="crm-source-warning" data-state={completeness} role="status">
      <AlertCircle aria-hidden="true" size={16} />
      <span><strong>{completeness === "failed" ? "Данные не обновились." : "Часть данных не обновилась."}</strong> {first}{rest} Старые подтверждённые данные сохранены.</span>
      <button type="button" disabled={refreshing} onClick={onRefresh}>{refreshing ? "Обновляем…" : "Повторить"}</button>
    </div>
  );
}

function sourceErrorLabel(value: string, accountLabels: ReadonlyMap<string, string>): string {
  const [spaceId, stage, code] = value.split("|");
  if (!spaceId || !stage || !code) return "Один из источников HH не ответил.";
  const account = accountLabels.get(spaceId) ?? "Аккаунт HH";
  const stageLabels: Record<string, string> = {
    profile: "профиль и резюме",
    resume_history: "история просмотров резюме",
    negotiations: "отклики",
    chat_index: "список чатов",
    chat: "история переписки",
    employer: "сведения о компании",
  };
  const cause = code.includes("login_required") ? "нужно снова войти" : code.includes("contacts") ? "не прочитались контакты" : "источник не ответил";
  return `${account}: ${stageLabels[stage] ?? "данные HH"} — ${cause}.`;
}

function TodayView({ snapshot, selectedOpportunity, onOpenSource, accountLabels, onRefresh, onRefreshSummary, onOpenAutopilot, onSetOpportunityAutopilot }: {
  snapshot: CandidateCrmBackendSnapshot;
  selectedOpportunity: CandidateCrmOpportunity | null;
  onOpenSource: (spaceId: string, url: string) => void;
  accountLabels: ReadonlyMap<string, string>;
  onRefresh: () => void;
  onRefreshSummary: () => void;
  onOpenAutopilot: () => void;
  onSetOpportunityAutopilot: (opportunityId: string, enabled: boolean) => Promise<boolean>;
}) {
  const crm = snapshot.crm;
  const agenda = snapshot.autopilot.agenda;
  const autopilotActive = snapshot.autopilot.enabled && snapshot.autopilot.armed;
  const humanActions = sortCandidateCrmActions(crm.actions.filter((action) => !candidateCrmAutopilotOwnsAction(agenda, action, autopilotActive)), crm.generatedAt);
  const humanActionCount = humanActions.length + agenda.needsHelp.length;
  const nnDoingCount = (agenda.current ? 1 : 0) + agenda.next.length;
  const humanActionsById = new Map(humanActions.map((action) => [action.actionId, action]));
  const focusedActions = sortCandidateCrmActions([...new Map([
    ...snapshot.summary.priorityActionIds.flatMap((actionId) => humanActionsById.get(actionId) ?? []).map((action) => [action.actionId, action] as const),
    ...humanActions.map((action) => [action.actionId, action] as const),
  ]).values()], crm.generatedAt).slice(0, 5);
  const actionOpportunities = focusedActions.flatMap((action) => {
    const opportunity = crm.opportunities.find((candidate) => candidate.opportunityId === action.opportunityId);
    return opportunity ? [opportunity] : [];
  });
  const priorityAction = focusedActions[0] ?? null;
  const priorityOpportunity = priorityAction ? crm.opportunities.find((opportunity) => opportunity.opportunityId === priorityAction.opportunityId) ?? null : null;
  const summaryAction = agenda.needsHelp.length ? { label: "Помочь NN", onClick: onOpenAutopilot }
    : priorityOpportunity ? { label: ACTION_LABELS[priorityOpportunity.requiredAction.kind], onClick: () => onOpenSource(priorityOpportunity.accountSpaceId, sourceUrl(priorityOpportunity)) }
      : agenda.current || agenda.next.length ? { label: "Посмотреть план NN", onClick: onOpenAutopilot }
        : null;
  const opportunitySignals = crm.opportunities.filter((opportunity) => opportunity.companyInterest === "live_interest" || opportunity.companyInterest === "active_process" || opportunity.engagement.resumeViews14d > 0).slice(0, 8);
  const companySignals = crm.companies
    .filter((company) => company.resumeViews14d > 0 && !opportunitySignals.some((opportunity) => sameCompany(opportunity, company)))
    .slice(0, Math.max(0, 8 - opportunitySignals.length));
  if (crm.freshness === "empty" && crm.totals.opportunities === 0 && crm.companies.length === 0) return <CrmEmpty icon={<BriefcaseBusiness />} title="Соберём картину трудоустройства" description="CRM прочитает отклики, чаты и просмотры резюме из подключённых аккаунтов hh.ru." actionLabel="Обновить данные" onAction={onRefresh} />;
  return (
    <div className="crm-today">
      <SituationSummary snapshot={snapshot} action={summaryAction} onRefreshSummary={onRefreshSummary} />
      <section className="crm-metrics" aria-label="Сводка">
        <Metric label="Нужно вам" value={humanActionCount} note={autopilotActive ? agenda.needsHelp.length ? `${agenda.needsHelp.length} просит NN` : "действий вручную" : snapshot.autopilot.enabled ? "можно сделать сейчас; NN продолжит после запуска" : "действий вручную"} tone={humanActionCount ? "attention" : "calm"} />
        <Metric label={autopilotActive ? "NN делает" : snapshot.autopilot.enabled ? "Сохранено для NN" : "План ответов"} value={nnDoingCount} note={autopilotActive ? "задач в работе" : snapshot.autopilot.enabled ? "будет выполнено после продолжения" : "ответы выключены"} tone={autopilotActive && nnDoingCount ? "positive" : "calm"} />
        <Metric label="Ждём работодателя" value={crm.opportunities.filter((opportunity) => !opportunity.isTerminal && opportunity.waitingParty === "company").length} note="активных процессов" />
        <Metric label="Непрочитано" value={crm.totals.unreadMessages} note="сообщений" tone={crm.totals.unreadMessages ? "attention" : "calm"} />
      </section>
      <div className="crm-today-grid">
        <section className="crm-section crm-action-queue" aria-labelledby="crm-actions-title">
          <SectionHeading eyebrow="Фокус" title="Что важно сделать сейчас" meta={humanActionCount ? `${humanActionCount} ${plural(humanActionCount, "задача", "задачи", "задач")}` : "ничего срочного"} />
          {agenda.needsHelp.length || actionOpportunities.length ? (
            <div className="crm-row-list">
              {agenda.needsHelp.length ? (
                <button className="crm-opportunity-row crm-autopilot-help-row" type="button" onClick={onOpenAutopilot}>
                  <span className="crm-row-icon"><AlertCircle aria-hidden="true" /></span>
                  <span className="crm-row-copy"><strong>NN ждёт вашего решения</strong><span>{agenda.needsHelp.length} {plural(agenda.needsHelp.length, "задача остановлена", "задачи остановлены", "задач остановлены")}; остальная работа может продолжаться.</span></span>
                  <span className="crm-stage-badge">Нужно решение</span>
                  <ChevronRight aria-hidden="true" size={16} />
                </button>
              ) : null}
              {actionOpportunities.map((opportunity) => (
                <OpportunityRow key={opportunity.opportunityId} opportunity={opportunity} selected={selectedOpportunity?.opportunityId === opportunity.opportunityId} onSelect={() => onOpenSource(opportunity.accountSpaceId, sourceUrl(opportunity))} />
              ))}
            </div>
          ) : crm.freshness === "fresh" && crm.sourceCompleteness === "complete"
            ? <CrmInlineEmpty icon={<CheckCircle2 />} title="Срочных действий нет" description="По последней полной картине HH ручных действий сейчас нет." />
            : <CrmInlineEmpty icon={<AlertCircle />} title="Не удалось проверить всё" description="Последняя проверка HH неполная или устарела. Обновите CRM перед важным решением." />}
        </section>
        <OpportunityInspector opportunity={selectedOpportunity} accountLabel={selectedOpportunity ? accountLabels.get(selectedOpportunity.accountSpaceId) : undefined} onOpenSource={onOpenSource} onSetOpportunityAutopilot={onSetOpportunityAutopilot} globalAutopilotActive={snapshot.autopilot.enabled && snapshot.autopilot.armed} />
        <section className="crm-section crm-signal-stream" aria-labelledby="crm-signals-title">
          <SectionHeading eyebrow="Интерес компаний" title="Сигналы за 14 дней" meta={`${opportunitySignals.length + companySignals.length} ${plural(opportunitySignals.length + companySignals.length, "сигнал", "сигнала", "сигналов")}`} />
          {opportunitySignals.length || companySignals.length ? <div className="crm-row-list">{opportunitySignals.map((opportunity) => <SignalRow key={opportunity.opportunityId} opportunity={opportunity} onSelect={() => onOpenSource(opportunity.accountSpaceId, sourceUrl(opportunity))} />)}{companySignals.map((company) => <CompanySignalRow key={company.companyId} company={company} onSelect={() => onOpenSource(company.accountSpaceId, companySourceUrl(company))} />)}</div>
            : <CrmInlineEmpty icon={<Eye />} title="Новых сигналов нет" description="Просмотры и активность компаний появятся здесь после следующего сбора." />}
        </section>
      </div>
    </div>
  );
}

function SituationSummary({ snapshot, action, onRefreshSummary }: { snapshot: CandidateCrmBackendSnapshot; action: { label: string; onClick: () => void } | null; onRefreshSummary: () => void }) {
  const summary = snapshot.summary;
  const incomplete = snapshot.crm.freshness !== "fresh" || snapshot.crm.sourceCompleteness !== "complete" || snapshot.collection.blockedReason !== null;
  const hasOpenAttention = summary.priorityActionIds.length > 0 || snapshot.autopilot.agenda.needsHelp.length > 0 || snapshot.crm.actions.some((item) => item.deadline && Date.parse(item.deadline) < Date.now());
  const summaryWorking = snapshot.summaryGeneration.state === "queued" || snapshot.summaryGeneration.state === "generating";
  return (
    <section className="crm-situation-summary" data-warning={incomplete || undefined} aria-labelledby="crm-situation-title">
      <div className="crm-situation-mark" aria-hidden="true">{incomplete ? <AlertCircle /> : <Sparkles />}</div>
      <div className="crm-situation-copy">
        <p><span>{summary.source === "ai" ? "Сводка NN · ИИ" : "Сводка NN · проверенные факты"}</span>{summaryGenerationLabel(snapshot) ? <b data-state={snapshot.summaryGeneration.state}>{summaryGenerationLabel(snapshot)}</b> : null}</p>
        <h2 id="crm-situation-title">{summary.headline}</h2>
        <div>{summary.brief.map((line, index) => <span key={`${index}:${line}`}>{line}</span>)}</div>
        {summary.evidenceRefs.length ? (
          <details className="crm-summary-evidence">
            <summary>Почему NN так считает</summary>
            <ul>{summaryEvidenceLabels(summary.evidenceRefs).map((label) => <li key={label}>{label}</li>)}</ul>
          </details>
        ) : null}
      </div>
      <div className="crm-situation-side">
        {summary.risks.length ? <ul>{summary.risks.map((risk) => <li key={risk}>{risk}</li>)}</ul> : incomplete ? <span className="crm-situation-all-clear"><AlertCircle aria-hidden="true" />Картина HH неполная</span> : hasOpenAttention ? <span className="crm-situation-all-clear"><AlertCircle aria-hidden="true" />Есть открытые действия</span> : <span className="crm-situation-all-clear"><CheckCircle2 aria-hidden="true" />Новых рисков данных не обнаружено</span>}
        {action ? <button className="crm-button crm-button-primary" type="button" onClick={action.onClick}>{action.label}<ChevronRight aria-hidden="true" size={16} /></button> : null}
        {summary.source !== "ai" ? <button className="crm-button crm-button-secondary" type="button" disabled={summaryWorking} onClick={onRefreshSummary}>{summaryWorking ? <LoaderCircle className="spin" aria-hidden="true" /> : <Sparkles aria-hidden="true" />}{summaryWorking ? "DeepSeek формулирует" : "Сформулировать через DeepSeek"}</button> : null}
      </div>
    </section>
  );
}

function summaryGenerationLabel(snapshot: CandidateCrmBackendSnapshot): string | null {
  const generation = snapshot.summaryGeneration;
  if (generation.state === "queued" || generation.state === "generating") return "ИИ обновляет формулировку";
  if (generation.state === "waiting") {
    if (generation.reason === "auto_apply_active") return "после автооткликов";
    if (generation.reason === "collection_active") return "после обновления данных";
    if (generation.reason === "autopilot_active") return "после задач с ответами";
    if (generation.reason === "autopilot_paused") return "обработка DeepSeek остановлена вместе с ответами работодателям";
    if (generation.reason === "consent_required") return "ИИ не используется без вашего согласия";
    if (generation.reason === "deepseek_unavailable") return "DeepSeek пока недоступен";
    if (generation.reason === "browser_busy") return "браузер занят";
  }
  if (generation.state === "failed") return "ИИ-версия не обновилась";
  return null;
}

function summaryEvidenceLabels(refs: readonly string[]): string[] {
  const counts = new Map<string, number>();
  for (const ref of refs) {
    const label = ref.includes("message") ? "сообщения в HH"
      : ref.includes("negotiation") ? "статусы откликов HH"
        : ref.includes("resume_view") || ref.includes("resume-history") ? "просмотры резюме"
          : ref.includes("questionnaire") ? "анкеты работодателей"
            : ref.includes("vacancy") ? "вакансии и результаты их обработки"
              : ref.includes("company") || ref.includes("employer") ? "сведения о компаниях"
                : "подтверждённые записи Candidate CRM";
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts].map(([label, count]) => `${label}: ${count}`);
}

function InboxView({ conversations, opportunityById, selectedConversationId, selectedConversation, selectedOpportunity, detail, detailLoading, detailError, onRetryDetail, filter, query, onFilter, onQuery, onSelect, onOpenSource, onSetConversationAutopilot, onSetOpportunityAutopilot, globalAutopilotActive, accountLabels, nnSentMessageIds }: {
  conversations: readonly CandidateCrmConversationProjection[];
  opportunityById: ReadonlyMap<string, CandidateCrmOpportunity>;
  selectedConversationId: string | null;
  selectedConversation: CandidateCrmConversationProjection | null;
  selectedOpportunity: CandidateCrmOpportunity | null;
  detail: CandidateCrmConversationDetail | null;
  detailLoading: boolean;
  detailError: string | null;
  onRetryDetail: () => void;
  filter: InboxFilter;
  query: string;
  onFilter: (filter: InboxFilter) => void;
  onQuery: (query: string) => void;
  onSelect: (conversation: CandidateCrmConversationProjection) => void;
  onOpenSource: (spaceId: string, url: string) => void;
  onSetConversationAutopilot: (conversationId: string, enabled: boolean) => Promise<boolean>;
  onSetOpportunityAutopilot: (opportunityId: string, enabled: boolean) => Promise<boolean>;
  globalAutopilotActive: boolean;
  accountLabels: ReadonlyMap<string, string>;
  nnSentMessageIds: ReadonlySet<string>;
}) {
  const messagesRef = useRef<HTMLDivElement>(null);
  const masterDetail = useCrmMasterDetail(`${filter}:${query}`);
  const atBottomRef = useRef(true);
  const pinToBottomRef = useRef(true);
  const prependHeightRef = useRef<number | null>(null);
  const [visibleMessageCount, setVisibleMessageCount] = useState(MESSAGE_WINDOW_SIZE);
  const normalized = query.trim().toLocaleLowerCase("ru-RU");
  const visible = conversations.filter((conversation) => {
    const opportunity = opportunityById.get(conversation.opportunityId);
    if (!opportunity) return false;
    if (normalized && !searchText(opportunity).includes(normalized)) return false;
    if (filter === "needs_reply" && opportunity.waitingParty !== "candidate") return false;
    if (filter === "unread" && conversation.unreadCount === 0) return false;
    if (filter === "human" && conversation.humanRecruiterMessages === 0) return false;
    if (filter === "automation" && conversation.automationMessages === 0) return false;
    return true;
  });
  const messages = detail?.messages ?? [];
  const hiddenMessageCount = Math.max(0, messages.length - visibleMessageCount);
  const visibleMessages = hiddenMessageCount ? messages.slice(-visibleMessageCount) : messages;
  useEffect(() => {
    setVisibleMessageCount(MESSAGE_WINDOW_SIZE);
    atBottomRef.current = true;
    pinToBottomRef.current = true;
  }, [selectedConversationId]);
  useLayoutEffect(() => {
    const container = messagesRef.current;
    const previousHeight = prependHeightRef.current;
    if (!container || previousHeight === null) return;
    container.scrollTop += container.scrollHeight - previousHeight;
    prependHeightRef.current = null;
  }, [visibleMessageCount]);
  useEffect(() => {
    const container = messagesRef.current;
    if (!container || detailLoading) return;
    if (!pinToBottomRef.current && !atBottomRef.current) return;
    const frame = window.requestAnimationFrame(() => {
      container.scrollTop = container.scrollHeight;
      atBottomRef.current = true;
      pinToBottomRef.current = false;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [detail?.conversationId, detail?.messages.length, detailLoading]);
  const showOlderMessages = () => {
    const container = messagesRef.current;
    if (!container || !hiddenMessageCount) return;
    prependHeightRef.current = container.scrollHeight;
    setVisibleMessageCount((count) => Math.min(messages.length, count + MESSAGE_WINDOW_SIZE));
  };
  return (
    <div className="crm-inbox" data-pane={masterDetail.pane}>
      <section ref={masterDetail.listRef} className="crm-thread-pane" aria-label="Диалоги">
        <SearchField value={query} onChange={onQuery} placeholder="Компания или вакансия" />
        <div className="crm-filter-row" role="group" aria-label="Фильтр диалогов">
          {(["all", "needs_reply", "unread", "human", "automation"] as const).map((candidate) => <button key={candidate} type="button" aria-pressed={filter === candidate} data-active={filter === candidate || undefined} onClick={() => onFilter(candidate)}>{inboxFilterLabel(candidate)}</button>)}
        </div>
        <div className="crm-thread-list">
          {visible.map((conversation) => {
            const opportunity = opportunityById.get(conversation.opportunityId)!;
            return <ConversationRow key={conversation.conversationId} conversation={conversation} opportunity={opportunity} selected={selectedConversationId === conversation.conversationId} onSelect={(trigger) => { onSelect(conversation); masterDetail.open(trigger); }} />;
          })}
          {!visible.length ? <CrmInlineEmpty icon={<MessageCircle />} title="Диалогов по фильтру нет" description="Смените фильтр или обновите данные." /> : null}
        </div>
      </section>
      <section className="crm-conversation-pane" aria-label="История переписки">
        {selectedOpportunity ? (
          <>
            <header className="crm-conversation-header">
              <CrmNarrowBackButton control={masterDetail} />
              <div className="crm-avatar" aria-hidden="true">{initials(selectedOpportunity.employerName)}</div>
              <div><strong>{selectedOpportunity.employerName ?? "Компания не указана"}</strong><span>{selectedOpportunity.vacancyTitle ?? "Вакансия не указана"}</span></div>
              <div className="crm-conversation-actions">
                {selectedConversation ? <ConversationAutopilotSwitch conversation={selectedConversation} globalAutopilotActive={globalAutopilotActive} onSetEnabled={onSetConversationAutopilot} /> : null}
                <StageBadge stage={selectedOpportunity.hiringStage} />
              </div>
            </header>
            <div
              className="crm-messages"
              ref={messagesRef}
              aria-busy={detailLoading || undefined}
              onScroll={(event) => {
                const container = event.currentTarget;
                atBottomRef.current = container.scrollHeight - container.scrollTop - container.clientHeight <= 96;
              }}
            >
              {detailLoading ? <MessageSkeleton /> : null}
              {detailError ? <div className="crm-conversation-error" role="alert"><CrmInlineEmpty icon={<AlertCircle />} title="Не удалось показать историю" description={detailError} /><button className="crm-button crm-button-secondary" type="button" onClick={onRetryDetail}><RotateCcw aria-hidden="true" size={16} />Повторить</button></div> : null}
              {!detailLoading && !detailError && detail?.truncated ? <p className="crm-history-note">HH передал последние {detail.messages.length} из {detail.totalMessages} сообщений.</p> : null}
              {!detailLoading && !detailError && hiddenMessageCount ? <button className="crm-history-more" type="button" onClick={showOlderMessages}>Показать предыдущие {Math.min(MESSAGE_WINDOW_SIZE, hiddenMessageCount)} <span>ещё {hiddenMessageCount}</span></button> : null}
              {!detailLoading && !detailError && visibleMessages.map((message) => <CrmMessage key={message.messageId} message={message} sentByNn={nnSentMessageIds.has(message.messageId)} />)}
              {!detailLoading && !detailError && detail && !detail.messages.length ? <CrmInlineEmpty icon={<MessageCircle />} title="Сообщений пока нет" description="У этого процесса есть чат, но содержательная переписка ещё не началась." /> : null}
            </div>
            <footer className="crm-conversation-footer">
              <p>Ответы отправляются в исходном чате hh.ru — так сохраняются штатные подтверждения и вложения.</p>
              <button className="crm-button crm-button-primary" type="button" onClick={() => onOpenSource(selectedOpportunity.accountSpaceId, sourceUrl(selectedOpportunity))}><ExternalLink aria-hidden="true" size={16} />Открыть чат на hh.ru</button>
            </footer>
          </>
        ) : <CrmEmpty icon={<MessageCircle />} title="Выберите диалог" description="История, участники и следующий шаг появятся здесь." />}
      </section>
      <OpportunityInspector opportunity={selectedOpportunity} accountLabel={selectedOpportunity ? accountLabels.get(selectedOpportunity.accountSpaceId) : undefined} onOpenSource={onOpenSource} onSetOpportunityAutopilot={onSetOpportunityAutopilot} globalAutopilotActive={globalAutopilotActive} compact />
    </div>
  );
}

function ConversationAutopilotSwitch({ conversation, globalAutopilotActive, onSetEnabled }: {
  conversation: CandidateCrmConversationProjection;
  globalAutopilotActive: boolean;
  onSetEnabled: (conversationId: string, enabled: boolean) => Promise<boolean>;
}) {
  const [pending, setPending] = useState(false);
  const toggle = async () => {
    if (pending) return;
    setPending(true);
    await onSetEnabled(conversation.conversationId, !conversation.autopilotEnabled);
    setPending(false);
  };
  const state = conversation.autopilotEnabled ? globalAutopilotActive ? "Работает" : "Разрешена · общие ответы выключены" : "Выключена";
  return (
    <button
      className="crm-conversation-autopilot"
      type="button"
      role="switch"
      aria-checked={conversation.autopilotEnabled}
      aria-label={`Автопереписка: ${state.toLocaleLowerCase("ru-RU")}`}
      title="Разрешить или запретить автоматические ответы только в этом диалоге"
      data-enabled={conversation.autopilotEnabled || undefined}
      disabled={pending}
      onClick={() => void toggle()}
    >
      {pending ? <LoaderCircle className="spin" aria-hidden="true" size={14} /> : <Bot aria-hidden="true" size={14} />}
      <span>Автопереписка</span>
      <b>{pending ? "Сохраняем…" : state}</b>
    </button>
  );
}

function ProcessesView({ opportunities, selectedOpportunityId, selectedOpportunity, query, onQuery, onSelect, onOpenSource, onSetOpportunityAutopilot, globalAutopilotActive, accountLabels }: {
  opportunities: readonly CandidateCrmOpportunity[];
  selectedOpportunityId: string | null;
  selectedOpportunity: CandidateCrmOpportunity | null;
  query: string;
  onQuery: (value: string) => void;
  onSelect: (id: string) => void;
  onOpenSource: (spaceId: string, url: string) => void;
  onSetOpportunityAutopilot: (opportunityId: string, enabled: boolean) => Promise<boolean>;
  globalAutopilotActive: boolean;
  accountLabels: ReadonlyMap<string, string>;
}) {
  const masterDetail = useCrmMasterDetail(query);
  const lanes: Array<{ key: string; title: string; stages: CandidateCrmHiringStage[] }> = [
    { key: "new", title: "Новые", stages: ["applied", "viewed", "unknown"] },
    { key: "contact", title: "Контакт", stages: ["screening", "human_contact"] },
    { key: "interview", title: "Интервью", stages: ["interview"] },
    { key: "offer", title: "Оффер и найм", stages: ["offer", "hired"] },
    { key: "closed", title: "Завершены", stages: ["rejected", "archived", "withdrawn"] },
  ];
  return (
    <div className="crm-processes" data-pane={masterDetail.pane}>
      <div className="crm-view-toolbar"><SearchField value={query} onChange={onQuery} placeholder="Найти процесс" /><span>{opportunities.length} {plural(opportunities.length, "процесс", "процесса", "процессов")}</span></div>
      <div className="crm-processes-main">
        <div ref={masterDetail.listRef as RefObject<HTMLDivElement | null>} className="crm-board" aria-label="Этапы трудоустройства">
          {lanes.map((lane) => {
          const items = opportunities.filter((opportunity) => lane.stages.includes(opportunity.hiringStage));
          return (
            <section className="crm-board-lane" key={lane.key} aria-labelledby={`lane-${lane.key}`}>
              <header><h2 id={`lane-${lane.key}`}>{lane.title}</h2><span>{items.length}</span></header>
              <div>
                {items.map((opportunity) => (
                  <button className="crm-process-item" type="button" data-selected={selectedOpportunityId === opportunity.opportunityId || undefined} data-autopilot={opportunity.autopilotEnabled ? "on" : "off"} aria-current={selectedOpportunityId === opportunity.opportunityId ? "true" : undefined} key={opportunity.opportunityId} onClick={(event) => { onSelect(opportunity.opportunityId); masterDetail.open(event.currentTarget); }}>
                    <span className="crm-process-interest" data-interest={opportunity.companyInterest} aria-hidden="true" />
                    <span className="visually-hidden">Интерес компании: {INTEREST_LABELS[opportunity.companyInterest]}. Показать управление процессом.</span>
                    <strong>{opportunity.vacancyTitle ?? "Вакансия не указана"}</strong>
                    <span>{opportunity.employerName ?? "Компания не указана"}</span>
                    <small>{waitingLabel(opportunity.waitingParty)} · {relativeTime(opportunity.lastActivityAt)}</small>
                    {!opportunity.autopilotEnabled ? <small className="crm-process-autopilot-state">Ответы выключены</small> : null}
                    {opportunity.requiredAction.kind !== "none" ? <em>{ACTION_LABELS[opportunity.requiredAction.kind]}</em> : null}
                  </button>
                ))}
                {!items.length ? <p className="crm-lane-empty">На этом этапе пока ничего нет</p> : null}
              </div>
            </section>
          );
          })}
        </div>
        <OpportunityInspector opportunity={selectedOpportunity} accountLabel={selectedOpportunity ? accountLabels.get(selectedOpportunity.accountSpaceId) : undefined} onOpenSource={onOpenSource} onSetOpportunityAutopilot={onSetOpportunityAutopilot} globalAutopilotActive={globalAutopilotActive} compact narrowBack={masterDetail} />
      </div>
      <p className="crm-board-hint">Выберите процесс, чтобы управлять им или открыть исходную страницу на hh.ru. Этапы определяются по фактам hh и переписке.</p>
    </div>
  );
}

function VacancyHistoryView({ evaluations, total, companies, selected, filter, query, accountLabels, onFilter, onQuery, onSelect, onOpenSource, hasMore, loadingMore, pageError, onLoadMore }: {
  evaluations: readonly CandidateCrmVacancyEvaluation[];
  total: number;
  companies: readonly CandidateCrmCompany[];
  selected: CandidateCrmVacancyEvaluation | null;
  filter: VacancyHistoryFilter;
  query: string;
  accountLabels: ReadonlyMap<string, string>;
  onFilter: (filter: VacancyHistoryFilter) => void;
  onQuery: (value: string) => void;
  onSelect: (id: string) => void;
  onOpenSource: (spaceId: string, url: string) => void;
  hasMore: boolean;
  loadingMore: boolean;
  pageError: string | null;
  onLoadMore: () => void;
}) {
  const normalized = query.trim().toLocaleLowerCase("ru-RU");
  const masterDetail = useCrmMasterDetail(`${filter}:${query}`);
  const visible = evaluations.filter((evaluation) => {
    if (normalized && !vacancyEvaluationSearchText(evaluation).includes(normalized)) return false;
    if (filter === "apply" && evaluation.route !== "ROUTE_GOOD" && evaluation.route !== "ROUTE_MEH") return false;
    if (filter === "good" && evaluation.route !== "ROUTE_GOOD") return false;
    if (filter === "meh" && evaluation.route !== "ROUTE_MEH") return false;
    if (filter === "bad" && evaluation.route !== "ROUTE_BAD") return false;
    if (filter === "contacts" && !evaluation.employerContacts.some(hasEmployerContact)) return false;
    return true;
  });
  const selectedCompany = selected ? companies.find((company) => company.accountSpaceId === selected.accountSpaceId && (
    selected.employerId ? company.employerId === selected.employerId : normalizeName(company.employerName) === normalizeName(selected.employerName)
  )) ?? null : null;
  const routeCounts = {
    good: evaluations.filter((evaluation) => evaluation.route === "ROUTE_GOOD").length,
    meh: evaluations.filter((evaluation) => evaluation.route === "ROUTE_MEH").length,
    bad: evaluations.filter((evaluation) => evaluation.route === "ROUTE_BAD").length,
    contacts: evaluations.filter((evaluation) => evaluation.employerContacts.some(hasEmployerContact)).length,
  };
  if (!total && !evaluations.length) return <CrmEmpty icon={<ArchiveRestore />} title="История появится после автооткликов" description="NN сохранит здесь каждую обработанную вакансию — включая неподходящие — и больше не потратит на неё DeepSeek повторно." />;
  return (
    <div className="crm-vacancy-history" data-pane={masterDetail.pane}>
      <section ref={masterDetail.listRef} className="crm-vacancy-memory" aria-label="История обработанных вакансий">
        <div className="crm-view-toolbar crm-vacancy-toolbar">
          <SearchField value={query} onChange={onQuery} placeholder="Вакансия, компания или причина" />
          <span aria-live="polite">Показано {visible.length} из {total}</span>
        </div>
        <div className="crm-memory-summary" aria-label="Состав загруженной части памяти NN">
          <div data-route="good"><strong>{routeCounts.good}</strong><span>хороших</span></div>
          <div data-route="meh"><strong>{routeCounts.meh}</strong><span>средних</span></div>
          <div data-route="bad"><strong>{routeCounts.bad}</strong><span>не подошли</span></div>
          <div data-route="contacts"><strong>{routeCounts.contacts}</strong><span>с контактами</span></div>
        </div>
        <div className="crm-filter-row crm-vacancy-filters" role="group" aria-label="Фильтр истории вакансий">
          {(["all", "apply", "good", "meh", "bad", "contacts"] as const).map((candidate) => (
            <button key={candidate} type="button" aria-pressed={filter === candidate} data-active={filter === candidate || undefined} onClick={() => onFilter(candidate)}>{vacancyHistoryFilterLabel(candidate)}</button>
          ))}
        </div>
        <div className="crm-vacancy-table" role="list" aria-label="Обработанные вакансии">
          <div className="crm-vacancy-table-head" aria-hidden="true"><span>Решение</span><span>Вакансия</span><span>Результат</span><span>Дата</span></div>
          {visible.map((evaluation) => (
            <div className="crm-vacancy-table-item" role="listitem" key={evaluation.evaluationId}>
              <button className="crm-vacancy-table-row" type="button" aria-current={selected?.evaluationId === evaluation.evaluationId ? "true" : undefined} data-selected={selected?.evaluationId === evaluation.evaluationId || undefined} onClick={(event) => { onSelect(evaluation.evaluationId); masterDetail.open(event.currentTarget); }}>
                <span className="crm-table-cell"><RouteBadge route={evaluation.route} /></span>
                <span className="crm-table-cell"><strong>{evaluation.vacancyTitle ?? "Вакансия без названия"}</strong><small>{evaluation.employerName ?? "Компания не указана"}</small></span>
                <span className="crm-table-cell">{vacancyOutcomeLabel(evaluation)}</span>
                <span className="crm-table-cell">{formatCompactDate(evaluation.evaluatedAt)}</span>
              </button>
            </div>
          ))}
        </div>
        {!visible.length ? <CrmInlineEmpty icon={<Search />} title="Ничего не найдено" description="Измените запрос или фильтр — сохранённая память не удаляется." /> : null}
        {hasMore ? <p className="crm-history-note">Поиск, фильтры и четыре счётчика выше применяются к {evaluations.length} уже загруженным записям. Полный итог сохранён: {total}.</p> : null}
        {total > 250 || pageError || loadingMore ? (
          <div className="crm-history-pagination">
            {pageError ? <p className="crm-history-error" role="status"><AlertCircle aria-hidden="true" />{pageError}</p> : null}
            <button
              className="crm-history-more"
              type="button"
              aria-busy={loadingMore}
              aria-disabled={loadingMore || !hasMore}
              onClick={() => { if (!loadingMore && hasMore) onLoadMore(); }}
            >
              {loadingMore ? <LoaderCircle aria-hidden="true" /> : null}
              {loadingMore ? "Загружаю ещё 250…" : hasMore ? "Показать ещё 250" : "Вся история загружена"}
              <span>{evaluations.length} / {total}</span>
            </button>
          </div>
        ) : null}
      </section>
      <aside className="crm-vacancy-inspector" aria-label="Карточка обработанной вакансии">
        <CrmNarrowBackButton control={masterDetail} />
        {selected ? (
          <>
            <div className="crm-vacancy-inspector-hero" data-route={routeTone(selected.route)}>
              <RouteBadge route={selected.route} />
              <p>{selected.employerName ?? "Компания не указана"}</p>
              <h2>{selected.vacancyTitle ?? "Вакансия без названия"}</h2>
              <span>{vacancyOutcomeLabel(selected)}</span>
            </div>
            <div className="crm-memory-proof"><ShieldCheck aria-hidden="true" /><span><strong>{selected.workflowSettled ? "NN уже завершил эту вакансию" : selected.analysisReusable ? "Анализ вакансии сохранён" : "История обработки сохранена"}</strong><small>{selected.workflowSettled ? "При новой встрече она исключается до обращения к DeepSeek." : selected.analysisReusable ? "Решение и факты остаются в CRM для следующего запуска." : "Результат не потеряется, даже если вакансия встретится снова."}</small></span></div>
            {selected.fitCapsule && Object.values(selected.fitCapsule).some(Boolean) ? (
              <details className="crm-evidence-disclosure">
                <summary><span>Почему NN так считает</span><ChevronRight aria-hidden="true" size={16} /></summary>
                <dl>
                  {selected.fitCapsule.role ? <div><dt>Как NN понял роль</dt><dd>{selected.fitCapsule.role}</dd></div> : null}
                  {selected.fitCapsule.match ? <div><dt>Что совпало</dt><dd>{selected.fitCapsule.match}</dd></div> : null}
                  {selected.fitCapsule.mismatch ? <div><dt>Что не совпало</dt><dd>{selected.fitCapsule.mismatch}</dd></div> : null}
                  {selected.fitCapsule.diagnostic ? <div><dt>Краткий вывод</dt><dd>{selected.fitCapsule.diagnostic}</dd></div> : null}
                </dl>
              </details>
            ) : null}
            <dl className="crm-inspector-facts">
              <div><dt>Обработана</dt><dd>{formatDateTime(selected.evaluatedAt)}</dd></div>
              <div><dt>Аккаунт</dt><dd>{accountLabels.get(selected.accountSpaceId) ?? "Аккаунт HH"}</dd></div>
              <div><dt>Итог runtime</dt><dd>{terminalKindLabel(selected.terminalKind)}</dd></div>
              <div><dt>Причина</dt><dd>{reasonCodeLabel(selected.reasonCode)}</dd></div>
            </dl>
            {selected.employerContacts.some(hasEmployerContact) ? (
              <section className="crm-contact-block" aria-labelledby="crm-vacancy-contacts-title">
                <h3 id="crm-vacancy-contacts-title">Контакты из вакансии</h3>
                {selected.employerContacts.map((contact, index) => (
                  <div className="crm-contact" key={`${contact.email ?? contact.name ?? "contact"}-${index}`}>
                    <strong>{contact.name ?? "Контакт работодателя"}</strong>
                    {contact.email ? <span><Mail aria-hidden="true" />{contact.email}</span> : null}
                    {contact.phones.map((phone) => <span key={phone}><Phone aria-hidden="true" />{phone}</span>)}
                  </div>
                ))}
              </section>
            ) : null}
            {selectedCompany?.descriptionText ? <section className="crm-company-about"><h3>О работодателе</h3><p>{selectedCompany.descriptionText}</p></section> : null}
            <div className="crm-inspector-actions">
              <button className="crm-button crm-button-primary" type="button" onClick={() => onOpenSource(selected.accountSpaceId, selected.vacancyUrl)}><ExternalLink aria-hidden="true" size={16} />Открыть вакансию</button>
              {selected.employerUrl || selectedCompany?.employerUrl ? <button className="crm-button crm-button-secondary" type="button" onClick={() => onOpenSource(selected.accountSpaceId, selected.employerUrl ?? selectedCompany!.employerUrl!)}><Building2 aria-hidden="true" size={16} />Компания</button> : null}
              {selectedCompany?.siteUrl ? <button className="crm-button crm-button-secondary" type="button" onClick={() => onOpenSource(selected.accountSpaceId, selectedCompany.siteUrl!)}><Globe2 aria-hidden="true" size={16} />Сайт</button> : null}
            </div>
          </>
        ) : <CrmEmpty icon={<ArchiveRestore />} title="Выберите вакансию" description="Здесь будут решение NN, причина, контакты и сведения о работодателе." />}
      </aside>
    </div>
  );
}

function CompaniesView({ companies, evaluationCompanyTotal, opportunities, vacancyEvaluations, selected, query, onQuery, onSelect, onOpenSource, hasMore, loadingMore, pageError, onLoadMore }: {
  companies: readonly CandidateCrmCompany[];
  evaluationCompanyTotal: number;
  opportunities: readonly CandidateCrmOpportunity[];
  vacancyEvaluations: readonly CandidateCrmVacancyEvaluation[];
  selected: CandidateCrmCompany | null;
  query: string;
  onQuery: (value: string) => void;
  onSelect: (id: string) => void;
  onOpenSource: (spaceId: string, url: string) => void;
  hasMore: boolean;
  loadingMore: boolean;
  pageError: string | null;
  onLoadMore: () => void;
}) {
  const normalized = query.trim().toLocaleLowerCase("ru-RU");
  const masterDetail = useCrmMasterDetail(query);
  const visible = normalized ? companies.filter((company) => (company.employerName ?? "").toLocaleLowerCase("ru-RU").includes(normalized)) : companies;
  const selectedOpportunities = selected ? opportunities.filter((opportunity) => opportunity.accountSpaceId === selected.accountSpaceId && (
    selected.employerId ? opportunity.employerId === selected.employerId : normalizeName(opportunity.employerName) === normalizeName(selected.employerName)
  )) : [];
  const selectedContacts = selected ? uniqueEmployerContacts(vacancyEvaluations.filter((evaluation) => evaluation.accountSpaceId === selected.accountSpaceId && (
    selected.employerId ? evaluation.employerId === selected.employerId : normalizeName(evaluation.employerName) === normalizeName(selected.employerName)
  )).flatMap((evaluation) => evaluation.employerContacts)) : [];
  return (
    <div className="crm-companies" data-pane={masterDetail.pane}>
      <section ref={masterDetail.listRef} className="crm-company-list" aria-label="Компании">
        <div className="crm-view-toolbar"><SearchField value={query} onChange={onQuery} placeholder="Найти компанию" /><span>Показано {visible.length}; загружено {companies.length}</span></div>
        <div className="crm-company-table" role="list" aria-label="Компании и сигналы интереса">
          <div className="crm-company-table-head" aria-hidden="true"><span>Компания</span><span>Интерес</span><span>Просмотры</span><span>Действия</span></div>
          {visible.map((company) => (
            <div className="crm-company-table-item" role="listitem" key={company.companyId}>
              <button className="crm-company-table-row" type="button" aria-current={selected?.companyId === company.companyId ? "true" : undefined} data-selected={selected?.companyId === company.companyId || undefined} onClick={(event) => { onSelect(company.companyId); masterDetail.open(event.currentTarget); }}>
                <span className="crm-table-cell"><span className="crm-avatar" aria-hidden="true">{initials(company.employerName)}</span><span><strong>{company.employerName ?? "Компания не указана"}</strong><small>{company.opportunityCount ? `${company.activeOpportunityCount} активных из ${company.opportunityCount}` : `${company.evaluatedVacancyCount} ${plural(company.evaluatedVacancyCount, "вакансия", "вакансии", "вакансий")} в памяти`}</small></span></span>
                <span className="crm-table-cell"><InterestBadge interest={company.companyInterest} /></span>
                <span className="crm-table-cell">{company.resumeViews14d}</span>
                <span className="crm-table-cell">{company.openActionCount || "—"}</span>
              </button>
            </div>
          ))}
        </div>
        {!visible.length ? <CrmInlineEmpty icon={<Building2 />} title="Компании не найдены" description="Измените запрос или обновите данные." /> : null}
        {hasMore ? <p className="crm-history-note">Поиск применяется к {companies.length} уже загруженным компаниям. В истории оценок — {evaluationCompanyTotal}; остальные карточки остаются в зашифрованной базе.</p> : null}
        {evaluationCompanyTotal > 250 || pageError || loadingMore ? (
          <div className="crm-history-pagination">
            {pageError ? <p className="crm-history-error" role="status"><AlertCircle aria-hidden="true" />{pageError}</p> : null}
            <button className="crm-history-more" type="button" aria-busy={loadingMore} aria-disabled={loadingMore || !hasMore} onClick={() => { if (!loadingMore && hasMore) onLoadMore(); }}>
              {loadingMore ? <LoaderCircle aria-hidden="true" /> : null}
              {loadingMore ? "Загружаю ещё 250…" : hasMore ? "Показать ещё 250" : "Все компании загружены"}
              <span>{companies.length} карточек · {evaluationCompanyTotal} в истории оценок</span>
            </button>
          </div>
        ) : null}
      </section>
      <aside className="crm-company-inspector" aria-label="Карточка компании">
        <CrmNarrowBackButton control={masterDetail} />
        {selected ? (
          <>
            <div className="crm-company-identity"><div className="crm-avatar crm-avatar-large" aria-hidden="true">{initials(selected.employerName)}</div><div><p>Компания</p><h2>{selected.employerName ?? "Название не указано"}</h2><InterestBadge interest={selected.companyInterest} /></div></div>
            <dl className="crm-inspector-facts">
              <div><dt>Просмотры резюме</dt><dd>{selected.resumeViews14d}</dd></div>
              <div><dt>Дней с просмотрами</dt><dd>{selected.distinctViewDays14d}</dd></div>
              <div><dt>Сообщений человека</dt><dd>{selected.humanRecruiterMessages}</dd></div>
              <div><dt>Открытых действий</dt><dd>{selected.openActionCount}</dd></div>
            </dl>
            {selected.descriptionText ? <section className="crm-company-about"><h3>О работодателе</h3><p>{selected.descriptionText}</p></section> : null}
            {selectedContacts.length ? <section className="crm-contact-block"><h3>Контакты из вакансий</h3>{selectedContacts.map((contact, index) => <div className="crm-contact" key={`${contact.email ?? contact.name ?? "contact"}-${index}`}><strong>{contact.name ?? "Контакт работодателя"}</strong>{contact.email ? <span><Mail aria-hidden="true" />{contact.email}</span> : null}{contact.phones.map((phone) => <span key={phone}><Phone aria-hidden="true" />{phone}</span>)}</div>)}</section> : null}
            <div className="crm-company-opportunities"><h3>Процессы</h3>{selectedOpportunities.map((opportunity) => <OpportunityRow key={opportunity.opportunityId} opportunity={opportunity} selected={false} onSelect={() => onOpenSource(opportunity.accountSpaceId, sourceUrl(opportunity))} />)}</div>
            <div className="crm-inspector-actions">
              {selected.employerUrl || selected.employerId ? <button className="crm-button crm-button-secondary" type="button" onClick={() => onOpenSource(selected.accountSpaceId, selected.employerUrl ?? `https://hh.ru/employer/${encodeURIComponent(selected.employerId!)}`)}><ExternalLink aria-hidden="true" size={16} />Компания на hh.ru</button> : null}
              {selected.siteUrl ? <button className="crm-button crm-button-secondary" type="button" onClick={() => onOpenSource(selected.accountSpaceId, selected.siteUrl!)}><Globe2 aria-hidden="true" size={16} />Сайт компании</button> : null}
            </div>
          </>
        ) : <CrmEmpty icon={<Building2 />} title="Выберите компанию" description="Здесь собраны её вакансии, просмотры, сообщения и открытые действия." />}
      </aside>
    </div>
  );
}

function OpportunityInspector({ opportunity, accountLabel, onOpenSource, onSetOpportunityAutopilot, globalAutopilotActive, compact = false, narrowBack }: { opportunity: CandidateCrmOpportunity | null; accountLabel?: string; onOpenSource: (spaceId: string, url: string) => void; onSetOpportunityAutopilot: (opportunityId: string, enabled: boolean) => Promise<boolean>; globalAutopilotActive: boolean; compact?: boolean; narrowBack?: CrmMasterDetail }) {
  return (
    <aside className="crm-opportunity-inspector" data-compact={compact || undefined} aria-label="Контекст возможности">
      {narrowBack ? <CrmNarrowBackButton control={narrowBack} /> : null}
      {opportunity ? (
        <>
          <div className="crm-inspector-kicker"><span className="crm-avatar" aria-hidden="true">{initials(opportunity.employerName)}</span><span><small>{opportunity.employerName ?? "Компания не указана"}</small><strong>{opportunity.vacancyTitle ?? "Вакансия не указана"}</strong></span></div>
          <div className="crm-inspector-badges"><StageBadge stage={opportunity.hiringStage} /><InterestBadge interest={opportunity.companyInterest} /></div>
          <OpportunityAutopilotSwitch opportunity={opportunity} globalAutopilotActive={globalAutopilotActive} onSetEnabled={onSetOpportunityAutopilot} />
          {opportunity.requiredAction.kind !== "none" ? <div className="crm-next-action"><CalendarClock aria-hidden="true" size={16} /><span><small>Следующий шаг</small><strong>{ACTION_LABELS[opportunity.requiredAction.kind]}</strong></span></div> : null}
          <dl className="crm-inspector-facts">
            <div><dt>Кто ждёт</dt><dd>{waitingLabel(opportunity.waitingParty)}</dd></div>
            <div><dt>Непрочитано</dt><dd>{opportunity.engagement.unreadMessages}</dd></div>
            <div><dt>Сообщений рекрутера</dt><dd>{opportunity.engagement.humanRecruiterMessages}</dd></div>
            <div><dt>Просмотров резюме</dt><dd>{opportunity.engagement.resumeViews14d}</dd></div>
          </dl>
          <div className="crm-inspector-meta"><span>Аккаунт</span><strong>{accountLabel ?? "Аккаунт HH"}</strong><span>Последняя активность</span><strong>{formatDateTime(opportunity.lastActivityAt)}</strong></div>
          <button className="crm-button crm-button-secondary crm-inspector-open" type="button" onClick={() => onOpenSource(opportunity.accountSpaceId, sourceUrl(opportunity))}><ExternalLink aria-hidden="true" size={16} />Открыть на hh.ru</button>
        </>
      ) : <CrmInlineEmpty icon={<BriefcaseBusiness />} title="Выберите возможность" description="Здесь появятся этап, сигналы интереса и следующий шаг." />}
    </aside>
  );
}

function OpportunityAutopilotSwitch({ opportunity, globalAutopilotActive, onSetEnabled }: {
  opportunity: CandidateCrmOpportunity;
  globalAutopilotActive: boolean;
  onSetEnabled: (opportunityId: string, enabled: boolean) => Promise<boolean>;
}) {
  const [pending, setPending] = useState(false);
  const toggle = async () => {
    if (pending) return;
    setPending(true);
    await onSetEnabled(opportunity.opportunityId, !opportunity.autopilotEnabled);
    setPending(false);
  };
  const state = opportunity.autopilotEnabled ? globalAutopilotActive ? "Работает" : "Разрешён · общий выключен" : "Выключен для вакансии";
  return (
    <button
      className="crm-opportunity-autopilot"
      type="button"
      role="switch"
      aria-checked={opportunity.autopilotEnabled}
      aria-label={`Ответы по вакансии: ${state.toLocaleLowerCase("ru-RU")}`}
      title="Отключает ответы и анкеты только для этой вакансии; остальные процессы продолжат работу"
      data-enabled={opportunity.autopilotEnabled || undefined}
      disabled={pending}
      onClick={() => void toggle()}
    >
      <span className="crm-opportunity-autopilot-copy">
        {pending ? <LoaderCircle className="spin" aria-hidden="true" size={16} /> : <Bot aria-hidden="true" size={16} />}
        <span><strong>Ответы по вакансии</strong><small>Ответы и анкеты этого процесса</small></span>
      </span>
      <b>{pending ? "Сохраняем…" : state}</b>
    </button>
  );
}

function OpportunityRow({ opportunity, selected, onSelect }: { opportunity: CandidateCrmOpportunity; selected: boolean; onSelect: () => void }) {
  return (
    <button className="crm-opportunity-row" type="button" data-selected={selected || undefined} aria-current={selected ? "true" : undefined} onClick={onSelect}>
      <span className="crm-row-icon" data-interest={opportunity.companyInterest} aria-hidden="true"><BriefcaseBusiness size={16} /></span>
      <span className="crm-row-copy"><strong>{opportunity.requiredAction.kind !== "none" ? ACTION_LABELS[opportunity.requiredAction.kind] : opportunity.vacancyTitle ?? "Вакансия"}</strong><span>{opportunity.employerName ?? "Компания не указана"} · {opportunity.vacancyTitle ?? "Вакансия не указана"}</span></span>
      <span className="crm-row-meta"><small>{relativeTime(opportunity.lastActivityAt)}</small>{opportunity.requiredAction.deadline ? <DeadlineBadge deadline={opportunity.requiredAction.deadline} /> : null}<StageBadge stage={opportunity.hiringStage} /></span>
      <ChevronRight aria-hidden="true" size={16} />
    </button>
  );
}

function DeadlineBadge({ deadline }: { deadline: string }) {
  const deadlineMs = Date.parse(deadline);
  if (!Number.isFinite(deadlineMs)) return null;
  const now = new Date();
  const date = new Date(deadlineMs);
  const sameDay = now.getFullYear() === date.getFullYear() && now.getMonth() === date.getMonth() && now.getDate() === date.getDate();
  const overdue = deadlineMs < now.getTime();
  const label = overdue ? "Просрочено" : sameDay ? `Сегодня до ${date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}` : date.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
  const state = overdue ? "overdue" : sameDay ? "today" : "upcoming";
  return <ProductBadge className="crm-deadline-badge" data-state={state} tone={overdue ? "danger" : sameDay ? "warning" : "neutral"} title={`Срок: ${formatDateTime(deadline)}`}><CalendarClock aria-hidden="true" size={14} />{label}</ProductBadge>;
}

function SignalRow({ opportunity, onSelect }: { opportunity: CandidateCrmOpportunity; onSelect: () => void }) {
  const message = opportunity.engagement.resumeViews14d > 0
    ? `${opportunity.engagement.resumeViews14d} ${plural(opportunity.engagement.resumeViews14d, "просмотр", "просмотра", "просмотров")} резюме за 14 дней`
    : INTEREST_LABELS[opportunity.companyInterest];
  return (
    <button className="crm-signal-row" type="button" onClick={onSelect}>
      <span className="crm-row-icon" data-interest={opportunity.companyInterest} aria-hidden="true">{opportunity.engagement.resumeViews14d ? <Eye size={16} /> : <CircleDot size={16} />}</span>
      <span><strong>{message}</strong><small>{opportunity.employerName ?? "Компания"} · {opportunity.vacancyTitle ?? "вакансия"}</small></span>
      <span>{relativeTime(opportunity.lastActivityAt)}</span>
    </button>
  );
}

function CompanySignalRow({ company, onSelect }: { company: CandidateCrmCompany; onSelect: () => void }) {
  return (
    <button className="crm-signal-row" type="button" onClick={onSelect}>
      <span className="crm-row-icon" data-interest={company.companyInterest} aria-hidden="true"><Eye size={16} /></span>
      <span><strong>{company.resumeViews14d} {plural(company.resumeViews14d, "просмотр", "просмотра", "просмотров")} резюме за 14 дней</strong><small>{company.employerName ?? "Компания без названия"}</small></span>
      <span>{relativeTime(company.lastActivityAt)}</span>
    </button>
  );
}

function ConversationRow({ conversation, opportunity, selected, onSelect }: { conversation: CandidateCrmConversationProjection; opportunity: CandidateCrmOpportunity; selected: boolean; onSelect: (trigger: HTMLButtonElement) => void }) {
  return (
    <button className="crm-thread-row" type="button" data-selected={selected || undefined} aria-current={selected ? "true" : undefined} onClick={(event) => onSelect(event.currentTarget)}>
      <span className="crm-avatar" aria-hidden="true">{initials(opportunity.employerName)}</span>
      <span className="crm-thread-copy"><strong>{opportunity.employerName ?? "Компания не указана"}</strong><span>{opportunity.vacancyTitle ?? "Вакансия не указана"}</span><small>{conversationModeLabel(conversation.mode)} · {waitingLabel(conversation.waitingParty)}</small></span>
      <span className="crm-thread-meta"><small>{relativeTime(conversation.lastMessageAt)}</small>{conversation.unreadCount ? <b>{compactNumber(conversation.unreadCount)}</b> : null}</span>
    </button>
  );
}

function CrmMessage({ message, sentByNn }: { message: CandidateCrmConversationDetail["messages"][number]; sentByNn: boolean }) {
  const actorLabel = sentByNn ? "Отправлено NN" : message.actor === "candidate" ? "Вы" : message.actor === "recruiter" ? message.actorName ?? "Рекрутер" : message.actor === "automation" ? message.actorName ?? "Автоматизация" : "Система";
  if (message.actor === "system") return <div className="crm-message-system"><span>{message.text || message.messageType}</span><time>{formatMessageTime(message.createdAt)}</time></div>;
  return (
    <article className="crm-message" data-actor={message.actor} data-sent-by-nn={sentByNn || undefined}>
      <header>{message.actor === "automation" ? <Bot aria-hidden="true" size={14} /> : message.actor === "candidate" ? <UserRound aria-hidden="true" size={14} /> : <MessageCircle aria-hidden="true" size={14} />}<strong>{actorLabel}</strong>{message.actor === "automation" ? <span>бот / ИИ</span> : null}<time>{formatMessageTime(message.createdAt)}</time></header>
      <p>{message.text || message.messageType}</p>
      {Object.keys(message.resourceIds).length ? <div className="crm-message-resources">{Object.entries(message.resourceIds).map(([kind, ids]) => <span key={kind}>{resourceLabel(kind)} · {ids.length}</span>)}</div> : null}
    </article>
  );
}

function Metric({ label, value, note, tone = "neutral" }: { label: string; value: number; note: string; tone?: "neutral" | "attention" | "positive" | "calm" }) {
  return <div className="crm-metric" data-tone={tone}><span>{label}</span><strong>{compactNumber(value)}</strong><small>{note}</small></div>;
}

function RouteBadge({ route }: { route: CandidateCrmVacancyEvaluation["route"] }) {
  return <span className="crm-route-badge" data-route={routeTone(route)}>{routeLabel(route)}</span>;
}

function StageBadge({ stage }: { stage: CandidateCrmHiringStage }) {
  const tone: ProductBadgeTone = stage === "offer" || stage === "hired"
    ? "success"
    : stage === "rejected" || stage === "withdrawn"
      ? "danger"
      : stage === "human_contact" || stage === "interview"
        ? "info"
        : "neutral";
  return <ProductBadge className="crm-stage-badge" data-stage={stage} tone={tone}>{STAGE_LABELS[stage]}</ProductBadge>;
}
function InterestBadge({ interest }: { interest: CandidateCrmCompanyInterest }) {
  const tone: ProductBadgeTone = interest === "live_interest"
    ? "success"
    : interest === "active_process"
      ? "info"
      : interest === "observing"
        ? "warning"
        : "neutral";
  return <ProductBadge className="crm-interest-badge" data-interest={interest} tone={tone}><span aria-hidden="true" />{INTEREST_LABELS[interest]}</ProductBadge>;
}

function SectionHeading({ eyebrow, title, meta }: { eyebrow: string; title: string; meta: string }) {
  return <header className="crm-section-heading"><div><p>{eyebrow}</p><h2>{title}</h2></div><span>{meta}</span></header>;
}

function SearchField({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  return <label className="crm-search"><Search aria-hidden="true" size={16} /><span className="visually-hidden">{placeholder}</span><input type="search" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} /></label>;
}

function CrmLoading() {
  return <div className="crm-loading" role="status" aria-live="polite" aria-busy="true" aria-label="Загрузка Candidate CRM"><div className="crm-skeleton crm-skeleton-title" /><div className="crm-skeleton-grid">{Array.from({ length: 8 }, (_, index) => <div className="crm-skeleton" key={index} />)}</div></div>;
}

function MessageSkeleton() {
  return <div className="crm-message-skeleton" role="status" aria-live="polite" aria-busy="true" aria-label="Загрузка переписки"><div /><div /><div /></div>;
}

function CrmEmpty({ icon, title, description, actionLabel, onAction }: { icon: ReactNode; title: string; description: string; actionLabel?: string; onAction?: () => void }) {
  return <div className="crm-empty"><span aria-hidden="true">{icon}</span><h2>{title}</h2><p>{description}</p>{actionLabel && onAction ? <button className="crm-button crm-button-primary" type="button" onClick={onAction}><RefreshCw aria-hidden="true" size={16} />{actionLabel}</button> : null}</div>;
}

function CrmInlineEmpty({ icon, title, description }: { icon: ReactNode; title: string; description: string }) {
  return <div className="crm-inline-empty"><span aria-hidden="true">{icon}</span><div><strong>{title}</strong><p>{description}</p></div></div>;
}

function viewTitle(view: CandidateCrmView): string {
  if (view === "today") return "Что происходит с вашим поиском";
  if (view === "inbox") return "Все разговоры в одном месте";
  if (view === "processes") return "Путь от отклика до найма";
  if (view === "vacancies") return "Память обо всех вакансиях";
  if (view === "autopilot") return "Работа NN — по шагам";
  return "Кто проявляет к вам интерес";
}

function viewDescription(view: CandidateCrmView): string {
  if (view === "today") return "Важные действия и сигналы — без необходимости обходить каждую страницу hh.ru.";
  if (view === "inbox") return "Человек, бот и системное сообщение отмечены отдельно — сразу видно, кому и зачем отвечать.";
  if (view === "processes") return "Каждая возможность находится на реальном этапе, подтверждённом данными hh.ru.";
  if (view === "vacancies") return "Хорошие, средние и неподходящие вакансии не исчезают: NN помнит решения, контакты и работодателей.";
  if (view === "autopilot") return "Очередь ответов и анкет, текущий шаг, история и места, где без вас нельзя продолжить.";
  return "Просмотры, живые сообщения и активные возможности собраны по работодателям.";
}

function questionnaireStatusLabel(status: CandidateCrmQuestionnaireStatus): string {
  if (status === "detected") return "Найдена";
  if (status === "reading") return "Читаем форму";
  if (status === "answering") return "Готовим ответы";
  if (status === "awaiting_user") return "Нужно уточнение";
  if (status === "filling") return "Заполняем";
  if (status === "submitting") return "Отправляем";
  if (status === "submission_uncertain") return "Проверяем отправку";
  if (status === "submitted") return "Отправлена";
  if (status === "disabled") return "Отключена";
  if (status === "dismissed_stale") return "Больше не актуальна";
  if (status === "dismissed_by_user") return "Вы решили не отправлять";
  if (status === "retry_wait") return "Повторим позже";
  return "Нужна проверка";
}

function autopilotStateLabel(state: CandidateCrmAutopilotWorkItem["state"]): string {
  if (state === "running") return "Сейчас";
  if (state === "queued") return "Дальше";
  if (state === "paused") return "Ожидает";
  if (state === "reconciling") return "Проверяем результат";
  if (state === "mutation_uncertain") return "Нужна проверка";
  if (state === "needs_help") return "Нужна помощь";
  if (state === "retry_wait") return "Повторим позже";
  if (state === "completed") return "Готово";
  if (state === "dismissed") return "Закрыто";
  return "Ошибка";
}

function autopilotStatusSummary(snapshot: CandidateCrmBackendSnapshot["autopilot"]): { state: "working" | "help" | "watching" | "paused"; eyebrow: string; title: string; detail: string } {
  const current = snapshot.agenda.current;
  if (snapshot.enabled && snapshot.armed && current) {
    const elapsed = elapsedDuration(current.phaseStartedAt ?? current.lastProgressAt);
    return { state: "working", eyebrow: "Сейчас", title: current.step, detail: `${current.title}${elapsed ? ` · на этом шаге ${elapsed}` : ""}` };
  }
  if (snapshot.agenda.needsHelp.length) {
    const item = snapshot.agenda.needsHelp[0]!;
    return { state: "help", eyebrow: "Нужна ваша помощь", title: item.step, detail: item.detail };
  }
  if (snapshot.agenda.pausedReason) {
    const reason = snapshot.agenda.pausedReason === "auto_apply_active" ? "Сначала закончится текущий шаг автооткликов — системы не спорят за вкладки."
      : snapshot.agenda.pausedReason === "no_hh_accounts" ? "Добавьте или выберите хотя бы один HH-аккаунт в глобальном диспетчере."
        : snapshot.agenda.pausedReason === "hh_identity_unavailable" ? "Один из выбранных HH-аккаунтов не подтверждён. Откройте его и войдите снова."
          : snapshot.agenda.pausedReason === "hh_subject_conflict" ? "Выбраны аккаунты разных кандидатов. Оставьте в составе аккаунты одного профиля HH."
        : snapshot.agenda.pausedReason === "restart_requires_resume" ? "После запуска браузера требуется ваше явное подтверждение."
          : snapshot.agenda.pausedReason === "system_suspend_requires_resume" ? "Компьютер выходил из сна или был заблокирован. Пока он был недоступен, NN ничего не отправлял; продолжение требует вашей команды."
          : snapshot.agenda.pausedReason === "user_paused" ? "Новые действия не начнутся, пока вы не продолжите."
            : "Сохранённые задачи не выполняются.";
    return { state: "paused", eyebrow: "Пауза ответов", title: pauseReasonTitle(snapshot.agenda.pausedReason), detail: reason };
  }
  if (snapshot.enabled && snapshot.armed) return { state: "watching", eyebrow: "Наблюдение", title: "Очередь пуста — поиск под присмотром", detail: snapshot.nextWakeAt ? `Следующая проверка HH в ${formatClock(snapshot.nextWakeAt)}.` : "Новые сообщения и анкеты появятся здесь автоматически." };
  if (snapshot.enabled) return { state: "paused", eyebrow: "Нужно подтверждение", title: "Продолжите ответы", detail: "После запуска браузера NN не продолжает внешнюю работу без вашей команды." };
  return { state: "paused", eyebrow: "Пауза ответов", title: "NN ничего не отправит сам", detail: "Очередь и история сохранены; продолжение начинается только по вашей команде." };
}

function pauseReasonTitle(reason: NonNullable<CandidateCrmBackendSnapshot["autopilot"]["agenda"]["pausedReason"]>): string {
  if (reason === "auto_apply_active") return "Браузер занят автооткликами";
  if (reason === "no_hh_accounts") return "Добавьте аккаунт HH";
  if (reason === "hh_identity_unavailable") return "Нужно восстановить вход в HH";
  if (reason === "hh_subject_conflict") return "Разные профили HH нельзя смешивать";
  if (reason === "restart_requires_resume") return "Ответы ждут продолжения";
  if (reason === "system_suspend_requires_resume") return "Ответы остановлены после сна";
  if (reason === "user_paused") return "Вы поставили работу на паузу";
  return "Ответы остановлены";
}

function autopilotForecast(snapshot: CandidateCrmBackendSnapshot["autopilot"]): { value: string; label: string } {
  if (snapshot.agenda.needsHelp.length) return { value: "Ждёт вас", label: "откройте задачу ниже" };
  if (snapshot.agenda.paused) return { value: "Остановлен", label: "до вашей команды" };
  if (snapshot.agenda.next.some((item) => item.state === "retry_wait") && snapshot.nextWakeAt) return { value: formatClock(snapshot.nextWakeAt), label: "ближайшая повторная попытка" };
  if (snapshot.agenda.current) return { value: relativeTime(snapshot.agenda.current.phaseStartedAt ?? snapshot.agenda.current.lastProgressAt), label: "текущий шаг выполняется" };
  if (snapshot.nextWakeAt) return { value: formatClock(snapshot.nextWakeAt), label: "следующая проверка" };
  return { value: "Очередь пуста", label: "новых задач сейчас нет" };
}

function questionnairePhaseIndex(status: CandidateCrmQuestionnaireStatus): number {
  if (status === "answering" || status === "awaiting_user") return 1;
  if (status === "filling") return 2;
  if (status === "submitting" || status === "submission_uncertain") return 3;
  if (status === "submitted") return 4;
  return 0;
}

function replyPhaseIndex(status: CandidateCrmBackendSnapshot["autopilot"]["replyTasks"][number]["status"]): number {
  if (status === "answering" || status === "awaiting_user") return 1;
  if (status === "sending") return 2;
  if (status === "reconciling") return 3;
  if (status === "sent" || status === "satisfied" || status === "not_needed") return 4;
  return 0;
}

function elapsedDuration(value: string | null): string | null {
  if (!value) return null;
  const startedAt = Date.parse(value);
  if (!Number.isFinite(startedAt)) return null;
  const seconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1_000));
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes} мин ${seconds % 60} с` : `${seconds} с`;
}

function questionnaireErrorLabel(code: string): string {
  if (code.includes("manual_sensitive_data_required")) return "Анкета просит чувствительные или чужие данные. Заполните и отправьте её вручную; NN только проверит факт отправки.";
  if (code.includes("manual_assessment_required")) return "Работодатель просит выполнить задание без ИИ. NN оставил его вам и не передал содержимое DeepSeek.";
  if (code.includes("manual_external_action_required")) return "Анкета просит открыть внешний сервис, установить приложение или передать код. NN остановился до DeepSeek и отправки.";
  if (code.includes("manual_file_upload_required")) return "Загрузите файл в открытую анкету, затем нажмите «Продолжить после загрузки». Остальные поля NN уже подготовил.";
  if (code.includes("deepseek_missing")) return "Нет готового аккаунта DeepSeek. Войдите в один из выбранных аккаунтов и повторите.";
  if (code.includes("login_required")) return "Google Forms требует входа. Откройте анкету, войдите и нажмите «Повторить».";
  if (code.includes("fill_verification")) return "Google Forms не подтвердил заполнение одного из полей. Анкета не отправлена.";
  if (code.includes("ai_response_invalid")) return "DeepSeek вернул неполный план ответов. NN попробует ещё раз.";
  if (code.includes("browser_execution_busy")) return "Браузер занят другой операцией. NN повторит попытку.";
  return "Анкету не удалось завершить. Она не отправлена; можно безопасно повторить.";
}

function autopilotErrorLabel(code: string): string {
  if (code.includes("manual_sensitive_data_required")) return "NN не передаёт чувствительные или чужие данные DeepSeek и не отправляет такую анкету автоматически.";
  if (code.includes("manual_assessment_required")) return "Выполните задание самостоятельно в открытой форме. После этого NN сможет проверить, что форма отправлена.";
  if (code.includes("manual_external_action_required")) return "Проверьте внешний адрес и действие вручную. NN не устанавливает приложения, не входит в сторонние сервисы и не передаёт коды.";
  if (code.includes("manual_file_upload_required")) return "Загрузите файл в открытую анкету. После этого NN безопасно продолжит с того же шага.";
  if (code.includes("manual_field_required")) return "NN сохранил введённое вами значение и остановился. Проверьте поле в анкете, затем продолжите.";
  if (code.includes("reply_manual_draft_present")) return "В чате есть ваш черновик. NN не стал писать поверх него: отправьте или удалите черновик, затем продолжите.";
  if (code.includes("prompt_injection_detected")) return "В источнике обнаружены инструкции для ИИ. NN ничего не отправил и ждёт вашей проверки.";
  if (code.includes("deepseek_missing")) return "Нет доступного аккаунта DeepSeek.";
  if (code.includes("login_required")) return "Нужно восстановить вход в сервис.";
  if (code.includes("browser_execution_busy")) return "Браузер занят другой операцией; задача будет повторена.";
  if (code.includes("page_agent_pause")) return "Задача остановлена пользовательским управлением.";
  return "Задача остановилась; подробности сохранены в журнале.";
}

function runEventLabel(event: CandidateCrmAutopilotRunEvent): string {
  const failed = event.event === "operation_failed";
  if (event.commandId === "hh.collect_candidate_crm") return failed ? "Не удалось проверить чат на HH" : "Проверил актуальность чата на HH";
  if (event.commandId === "hh.send_candidate_crm_reply") return failed ? "Команда отправки ответа на HH завершилась ошибкой" : "Команда отправки ответа на HH завершена";
  if (event.commandId === "google_forms.inspect") return failed ? "Не удалось прочитать анкету" : "Прочитал страницу анкеты";
  if (event.commandId === "google_forms.fill_current_page") return failed ? "Не удалось заполнить страницу анкеты" : "Заполнение страницы анкеты завершено";
  if (event.commandId === "google_forms.advance") return failed ? "Команда шага анкеты завершилась ошибкой" : "Команда шага анкеты завершена";
  if (event.commandId === "deepseek.create_fresh_chat") return failed ? "Не удалось открыть диалог DeepSeek" : "Открыл новый диалог DeepSeek";
  if (event.commandId === "deepseek.submit_prompt") return failed ? "DeepSeek не завершил обработку" : "Обработка DeepSeek завершена";
  if (event.event === "started") return "Начал задачу";
  if (event.event === "phase_changed") return "Перешёл к следующему шагу";
  if (event.event === "control_applied") return "Применил команду управления";
  if (event.event === "retry_scheduled") return "Запланировал повторную попытку";
  if (event.event === "needs_help") return "Остановился и попросил помощи";
  if (event.event === "mutation_scheduled") return "Подготовил внешнее действие";
  if (event.event === "mutation_confirmed") return "Подтвердил внешнее действие";
  if (event.event === "mutation_uncertain") return "Не смог подтвердить результат";
  if (event.event === "completed") return "Завершил задачу";
  if (event.event === "dismissed") return "Закрыл неактуальную задачу";
  return failed ? "Операция не завершилась" : "Операция завершена";
}

function runEventProviderLabel(provider: CandidateCrmAutopilotRunEvent["provider"]): string {
  return provider === "hh" ? "HH" : provider === "deepseek" ? "DeepSeek" : provider === "google_forms" ? "Google Forms" : "Ответы работодателям";
}

function runEventDuration(event: CandidateCrmAutopilotRunEvent): string | null {
  if (!event.operationStartedAt || !event.operationFinishedAt) return null;
  const milliseconds = Date.parse(event.operationFinishedAt) - Date.parse(event.operationStartedAt);
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return null;
  if (milliseconds < 1_000) return "< 1 с";
  const seconds = Math.round(milliseconds / 1_000);
  if (seconds < 60) return `${seconds} с`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes} мин${seconds % 60 ? ` ${seconds % 60} с` : ""}`;
}

function shortTechnicalId(value: string): string {
  return value.length <= 32 ? value : `${value.slice(0, 20)}…${value.slice(-8)}`;
}

function formatRunEventTime(value: string): string {
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds)) return "—";
  const date = new Date(milliseconds);
  const today = new Date();
  const sameDay = date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth() && date.getDate() === today.getDate();
  return new Intl.DateTimeFormat("ru-RU", sameDay ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(date);
}

function inboxFilterLabel(filter: InboxFilter): string {
  return filter === "all" ? "Все" : filter === "needs_reply" ? "Нужен ответ" : filter === "unread" ? "Непрочитанные" : filter === "human" ? "Люди" : "Боты";
}

function vacancyHistoryFilterLabel(filter: VacancyHistoryFilter): string {
  if (filter === "all") return "Все";
  if (filter === "apply") return "Подходят";
  if (filter === "good") return "Хорошие";
  if (filter === "meh") return "Средние";
  if (filter === "bad") return "Не подходят";
  return "Есть контакты";
}

function waitingLabel(waiting: CandidateCrmWaitingParty): string {
  return waiting === "candidate" ? "Ждут вас" : waiting === "company" ? "Ждём компанию" : waiting === "platform" ? "Ждём hh.ru" : "Никто не ждёт";
}

function conversationModeLabel(mode: CandidateCrmConversationMode): string {
  return mode === "human_two_way" ? "Диалог с человеком" : mode === "human_one_way" ? "Сообщение от человека" : mode === "bot_to_human_handoff" ? "Бот передал человеку" : mode === "automation_only" ? "Автоматический чат" : mode === "system_only" ? "Системные события" : "Без переписки";
}

function sourceUrl(opportunity: CandidateCrmOpportunity): string {
  if (opportunity.chatId) return `https://hh.ru/chat/${encodeURIComponent(opportunity.chatId)}`;
  if (opportunity.vacancyId) return `https://hh.ru/vacancy/${encodeURIComponent(opportunity.vacancyId)}`;
  return "https://hh.ru/applicant/negotiations";
}

function companySourceUrl(company: CandidateCrmCompany): string {
  if (company.employerUrl) return company.employerUrl;
  if (company.employerId) return `https://hh.ru/employer/${encodeURIComponent(company.employerId)}`;
  return "https://hh.ru/applicant/profile/me";
}

function sameCompany(opportunity: CandidateCrmOpportunity, company: CandidateCrmCompany): boolean {
  if (opportunity.accountSpaceId !== company.accountSpaceId) return false;
  if (opportunity.employerId && company.employerId) return opportunity.employerId === company.employerId;
  return Boolean(normalizeName(opportunity.employerName) && normalizeName(opportunity.employerName) === normalizeName(company.employerName));
}

function normalizeName(value: string | null): string { return (value ?? "").toLocaleLowerCase("ru-RU").replace(/\s+/gu, " ").trim(); }

function searchText(opportunity: CandidateCrmOpportunity): string {
  return `${opportunity.employerName ?? ""} ${opportunity.vacancyTitle ?? ""} ${STAGE_LABELS[opportunity.hiringStage]}`.toLocaleLowerCase("ru-RU");
}

function mergeVacancyEvaluationPages(
  current: readonly CandidateCrmVacancyEvaluation[],
  incoming: readonly CandidateCrmVacancyEvaluation[],
): CandidateCrmVacancyEvaluation[] {
  const byId = new Map(current.map((evaluation) => [evaluation.evaluationId, evaluation]));
  for (const evaluation of incoming) byId.set(evaluation.evaluationId, evaluation);
  return [...byId.values()].sort((left, right) => Date.parse(right.evaluatedAt) - Date.parse(left.evaluatedAt) || left.evaluationId.localeCompare(right.evaluationId));
}

function mergeCompanyEvaluationPages(current: readonly CandidateCrmCompany[], incoming: readonly CandidateCrmCompany[]): CandidateCrmCompany[] {
  const byId = new Map(current.map((company) => [company.companyId, company]));
  for (const company of incoming) {
    const existing = byId.get(company.companyId);
    byId.set(company.companyId, existing ? {
      ...company,
      ...existing,
      evaluatedVacancyCount: company.evaluatedVacancyCount,
      lastActivityAt: [existing.lastActivityAt, company.lastActivityAt]
        .filter((value): value is string => Boolean(value))
        .sort((left, right) => Date.parse(right) - Date.parse(left))[0] ?? null,
      evidenceRefs: [...new Set([...existing.evidenceRefs, ...company.evidenceRefs])],
    } : company);
  }
  return [...byId.values()];
}

function vacancyEvaluationSearchText(evaluation: CandidateCrmVacancyEvaluation): string {
  return `${evaluation.vacancyTitle ?? ""} ${evaluation.employerName ?? ""} ${evaluation.reasonCode} ${evaluation.terminalKind} ${routeLabel(evaluation.route)}`.toLocaleLowerCase("ru-RU");
}

function routeTone(route: CandidateCrmVacancyEvaluation["route"]): "good" | "meh" | "bad" | "unknown" {
  return route === "ROUTE_GOOD" ? "good" : route === "ROUTE_MEH" ? "meh" : route === "ROUTE_BAD" ? "bad" : "unknown";
}

function routeLabel(route: CandidateCrmVacancyEvaluation["route"]): string {
  return route === "ROUTE_GOOD" ? "Хорошая" : route === "ROUTE_MEH" ? "Средняя" : route === "ROUTE_BAD" ? "Не подходит" : "До оценки";
}

function vacancyOutcomeLabel(evaluation: CandidateCrmVacancyEvaluation): string {
  if (evaluation.terminalKind === "sent_confirmed" || evaluation.terminalKind === "sent_confirmed_without_letter") return "Отклик отправлен";
  if (evaluation.terminalKind === "letter_ready") return "Письмо подготовлено";
  if (evaluation.terminalKind === "route_bad") return "Исключена по соответствию";
  if (evaluation.terminalKind === "route_meh_excluded") return "Исключена режимом";
  if (evaluation.terminalKind === "already_applied") return "Отклик уже был";
  if (evaluation.terminalKind === "impossible_to_send") return "Отклик недоступен";
  if (evaluation.terminalKind === "manually_sendable") return "Нужна ручная отправка";
  if (evaluation.terminalKind === "local_error_after_submit") return "Результат отправки неясен";
  if (evaluation.terminalKind === "local_error_before_submit") return "Не обработана из-за ошибки";
  return terminalKindLabel(evaluation.terminalKind);
}

function terminalKindLabel(value: string): string {
  const labels: Record<string, string> = {
    terminal_before_ai: "Завершена до ИИ",
    route_bad: "Не подходит",
    route_meh_excluded: "Средняя, исключена режимом",
    letter_ready: "Письмо готово",
    sent_confirmed: "Отправлено",
    sent_confirmed_without_letter: "Отправлено без письма",
    manually_sendable: "Ручная отправка",
    impossible_to_send: "Отправка недоступна",
    already_applied: "Уже откликались",
    local_error_before_submit: "Ошибка до отправки",
    local_error_after_submit: "Неясность после отправки",
  };
  return labels[value] ?? humanizeCode(value);
}

function reasonCodeLabel(value: string): string {
  const labels: Record<string, string> = {
    route_bad: "Низкое соответствие",
    route_meh_excluded: "Режим принимает только хорошие вакансии",
    already_processed: "Уже обрабатывали раньше",
    already_applied: "Отклик уже есть на HH",
    already_applied_preclick: "HH показал ранее отправленный отклик",
    vacancy_unavailable: "Вакансия больше недоступна",
    ordinary_response_path_absent: "Нет обычного пути отклика",
    global_blocker: "Страница заблокировала продолжение",
  };
  return labels[value] ?? humanizeCode(value);
}

function humanizeCode(value: string): string {
  const normalized = value.replace(/^candidate_crm_/u, "").replace(/[_-]+/gu, " ").trim();
  return normalized ? normalized[0]!.toLocaleUpperCase("ru-RU") + normalized.slice(1) : "Не указана";
}

function hasEmployerContact(contact: CandidateCrmVacancyEvaluation["employerContacts"][number]): boolean {
  return Boolean(contact.name || contact.email || contact.phones.length);
}

function uniqueEmployerContacts(contacts: readonly CandidateCrmVacancyEvaluation["employerContacts"][number][]): CandidateCrmVacancyEvaluation["employerContacts"] {
  const unique = new Map<string, CandidateCrmVacancyEvaluation["employerContacts"][number]>();
  for (const contact of contacts) {
    if (!hasEmployerContact(contact)) continue;
    const key = `${normalizeName(contact.name)}|${contact.email?.toLocaleLowerCase("ru-RU") ?? ""}|${[...contact.phones].sort().join(",")}`;
    if (!unique.has(key)) unique.set(key, contact);
  }
  return [...unique.values()];
}

function initials(value: string | null): string {
  const result = (value ?? "?").trim().split(/\s+/u).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase("ru-RU")).join("");
  return result || "?";
}

function relativeTime(value: string | null): string {
  if (!value) return "давно";
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds)) return "давно";
  const deltaMinutes = Math.round((Date.now() - milliseconds) / 60_000);
  if (deltaMinutes < -1) {
    const futureMinutes = Math.abs(deltaMinutes);
    if (futureMinutes < 60) return `через ${futureMinutes} мин`;
    const futureHours = Math.round(futureMinutes / 60);
    if (futureHours < 24) return `через ${futureHours} ч`;
    return new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(milliseconds));
  }
  if (deltaMinutes < 1) return "только что";
  if (deltaMinutes < 60) return `${deltaMinutes} мин назад`;
  const hours = Math.round(deltaMinutes / 60);
  if (hours < 24) return `${hours} ч назад`;
  const days = Math.round(hours / 24);
  if (days < 14) return `${days} дн назад`;
  return new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short" }).format(new Date(milliseconds));
}

function formatDateTime(value: string | null): string {
  if (!value) return "Нет данных";
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) ? new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(milliseconds)) : "Нет данных";
}

function formatCompactDate(value: string): string {
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) ? new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "short", year: "2-digit" }).format(new Date(milliseconds)) : "—";
}

function formatClock(value: string): string {
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) ? new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit" }).format(new Date(milliseconds)) : "по расписанию";
}

function formatMessageTime(value: string): string {
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) ? new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(milliseconds)) : "";
}

function compactNumber(value: number): string { return new Intl.NumberFormat("ru-RU", { notation: value >= 10_000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(value); }
function plural(value: number, one: string, few: string, many: string): string { const mod10 = value % 10; const mod100 = value % 100; return mod10 === 1 && mod100 !== 11 ? one : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? few : many; }
function resourceLabel(kind: string): string { return /question|form/iu.test(kind) ? "Анкета" : /test|assessment/iu.test(kind) ? "Тест" : /file|document|attachment/iu.test(kind) ? "Вложение" : "Материал"; }
