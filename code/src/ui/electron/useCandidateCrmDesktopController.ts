import { useCallback, useEffect, useRef, useState } from "react";
import type { CandidateCrmActivityCursor, CandidateCrmBackendSnapshot, CandidateCrmCompany, CandidateCrmCompanyActivityPage } from "../../domain/candidate-crm/CandidateCrmSnapshot";
import {
  DEFAULT_CANDIDATE_CRM_SITUATION_QUERY,
  type CandidateCrmFunnelStagePage,
  type CandidateCrmFunnelStageQuery,
  type CandidateCrmSituationAnalytics,
  type CandidateCrmSituationQuery,
  type CandidateCrmSituationTimeline,
  type CandidateCrmSituationTimelineQuery,
} from "../../domain/candidate-crm/CandidateCrmSituationAnalytics";
import type { CandidateCrmAutopilotMode, CandidateCrmReplyResolutionInput, DesktopResult } from "../../desktop/contracts";
import { CANDIDATE_CRM_AUTOPILOT_DATA_CATEGORIES } from "../../desktop/contracts";
import type { DesktopWorkspaceMode } from "./workspaceMode";

type CandidateCrmConsentPurpose = "autopilot" | "summary";

type UseCandidateCrmDesktopControllerInput = {
  connectionError: string;
  crm2SurfaceActive: boolean;
  executionSessionId?: string | null;
  executionTabId?: string | null;
  onAnnouncement: (message: string) => void;
  workspaceMode: DesktopWorkspaceMode;
};

function candidateCrmLoadError(code: string): string {
  if (code === "candidate_crm_auto_apply_active") return "Обновим после текущего автоотклика.";
  if (code === "candidate_crm_no_hh_accounts") return "Подключите аккаунт HH.ru.";
  if (code === "candidate_crm_hh_subject_conflict") return "Выбраны аккаунты разных людей. Оставьте аккаунты одного человека.";
  if (code.includes("hh_identity") || code.includes("login_required")) return "Войдите в аккаунт HH.ru ещё раз.";
  if (code.includes("storage") || code.includes("store_unreadable")) return "Не удалось открыть данные. Перезапустите браузер.";
  if (code.startsWith("err_") || code.includes("network")) return "Нет связи. Старые данные сохранены.";
  if (code.includes("browser_execution_busy")) return "Браузер занят другой задачей. Обновим после неё.";
  return "Не удалось обновить. Старые данные сохранены.";
}

function candidateCrmSituationLoadError(code: string): string {
  if (code === "candidate_crm_situation_unavailable") return "История пока недоступна.";
  if (code === "candidate_crm_no_hh_accounts") return "Подключите аккаунт HH.ru.";
  if (code === "candidate_crm_hh_subject_conflict") return "Оставьте аккаунты одного человека.";
  return "Не удалось загрузить историю.";
}

export function useCandidateCrmDesktopController({
  connectionError,
  crm2SurfaceActive,
  executionSessionId,
  executionTabId,
  onAnnouncement,
  workspaceMode,
}: UseCandidateCrmDesktopControllerInput) {
  const [snapshot, setSnapshot] = useState<CandidateCrmBackendSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);
  const [consentPending, setConsentPending] = useState(false);
  const [consentPurpose, setConsentPurpose] = useState<CandidateCrmConsentPurpose>("autopilot");
  const [consentMode, setConsentMode] = useState<CandidateCrmAutopilotMode>("review");
  const [companyPendingId, setCompanyPendingId] = useState<string | null>(null);
  const [companyResearchPendingId, setCompanyResearchPendingId] = useState<string | null>(null);
  const [situation, setSituation] = useState<CandidateCrmSituationAnalytics | null>(null);
  const [situationLoading, setSituationLoading] = useState(false);
  const [situationError, setSituationError] = useState<string | null>(null);
  const [companyActivityById, setCompanyActivityById] = useState<Record<string, CandidateCrmCompanyActivityPage>>({});
  const [companyActivityLoadingIds, setCompanyActivityLoadingIds] = useState<ReadonlySet<string>>(() => new Set());
  const companyActivityInFlightRef = useRef(new Set<string>());
  const requestRef = useRef(false);
  const situationRequestRef = useRef(0);
  const situationInFlightRef = useRef<string | null>(null);
  const situationQueryRef = useRef<CandidateCrmSituationQuery>(DEFAULT_CANDIDATE_CRM_SITUATION_QUERY);
  const situationTimelineRef = useRef<CandidateCrmSituationTimeline | null>(null);
  const consentResolverRef = useRef<((accepted: boolean) => void) | null>(null);
  const hasSnapshot = snapshot !== null;
  const autopilotHasCurrentWork = Boolean(snapshot?.autopilot.agenda.current);
  const executionActive = Boolean(executionSessionId);

  const loadSituation = useCallback(async (query: CandidateCrmSituationQuery, mode: "blocking" | "background" | "retry" = "blocking"): Promise<void> => {
    situationQueryRef.current = query;
    const requestKey = `${mode}:${JSON.stringify(query)}`;
    if (situationInFlightRef.current === requestKey) return;
    const requestId = situationRequestRef.current + 1;
    situationRequestRef.current = requestId;
    situationInFlightRef.current = requestKey;
    if (mode !== "background") {
      setSituationLoading(true);
      setSituationError(null);
    }
    try {
      const result = mode === "retry"
        ? await window.nnDesktop.retryCandidateCrmSituationAnalysis(query)
        : await window.nnDesktop.getCandidateCrmSituation(query);
      if (situationRequestRef.current !== requestId) return;
      if (result.ok) {
        setSituation(result.value);
        return;
      }
      setSituationError(candidateCrmSituationLoadError(result.error.code));
    } catch {
      if (situationRequestRef.current === requestId) setSituationError(connectionError);
    } finally {
      if (situationRequestRef.current === requestId) {
        situationInFlightRef.current = null;
        if (mode !== "background") setSituationLoading(false);
      }
    }
  }, [connectionError]);

  const loadSituationTimeline = useCallback(async (input: CandidateCrmSituationTimelineQuery): Promise<CandidateCrmSituationTimeline | null> => {
    try {
      const result = await window.nnDesktop.getCandidateCrmSituationTimeline(input);
      if (result.ok) situationTimelineRef.current = result.value;
      return result.ok ? result.value : situationTimelineRef.current;
    } catch {
      return situationTimelineRef.current;
    }
  }, []);

  const loadFunnelStage = useCallback(async (input: CandidateCrmFunnelStageQuery): Promise<CandidateCrmFunnelStagePage | null> => {
    try {
      const result = await window.nnDesktop.getCandidateCrmFunnelStage(input);
      return result.ok ? result.value : null;
    } catch {
      return null;
    }
  }, []);

  const loadCompanyActivity = useCallback(async (companyId: string, after?: CandidateCrmActivityCursor): Promise<void> => {
    if (companyActivityInFlightRef.current.has(companyId)) return;
    companyActivityInFlightRef.current.add(companyId);
    setCompanyActivityLoadingIds((current) => new Set(current).add(companyId));
    try {
      const result = await window.nnDesktop.getCandidateCrmCompanyActivity({ companyId, after, limit: 200 });
      if (!result.ok) return;
      setCompanyActivityById((current) => {
        const previous = after ? current[companyId]?.events ?? [] : [];
        const events = [...new Map([...previous, ...result.value.events].map((event) => [event.eventId, event])).values()];
        return { ...current, [companyId]: { ...result.value, events } };
      });
    } catch {
      // The overview remains usable; reopening the company retries the local page.
    } finally {
      companyActivityInFlightRef.current.delete(companyId);
      setCompanyActivityLoadingIds((current) => {
        const next = new Set(current);
        next.delete(companyId);
        return next;
      });
    }
  }, []);

  const load = useCallback(async (refresh = false): Promise<boolean> => {
    if (requestRef.current) {
      if (refresh) setError("Обновление уже идёт.");
      return false;
    }
    requestRef.current = true;
    if (refresh) setRefreshing(true);
    else if (!hasSnapshot) setLoading(true);
    setError(null);
    try {
      const result = refresh ? await window.nnDesktop.refreshCandidateCrm() : await window.nnDesktop.getCandidateCrmSnapshot();
      if (result.ok) {
        setSnapshot(result.value);
        return true;
      }
      setError(candidateCrmLoadError(result.error.code));
      return false;
    } catch {
      setError(connectionError);
      return false;
    } finally {
      requestRef.current = false;
      if (refresh) setRefreshing(false);
      else if (!hasSnapshot) setLoading(false);
    }
  }, [connectionError, hasSnapshot]);

  const update = async (request: () => Promise<DesktopResult<CandidateCrmBackendSnapshot>>, failureMessage: string): Promise<boolean> => {
    setError(null);
    try {
      const result = await request();
      if (!result.ok) {
        setError(failureMessage);
        return false;
      }
      setSnapshot(result.value);
      return true;
    } catch {
      setError(connectionError);
      return false;
    }
  };

  const resolveConsent = (accepted: boolean) => {
    const resolve = consentResolverRef.current;
    consentResolverRef.current = null;
    setConsentOpen(false);
    resolve?.(accepted);
  };

  const updateCompany = async (
    company: CandidateCrmCompany,
    request: () => Promise<DesktopResult<CandidateCrmBackendSnapshot>>,
    failureMessage: string,
  ): Promise<boolean> => {
    if (!company.employerId || companyPendingId) return false;
    setCompanyPendingId(company.companyId);
    try {
      return await update(request, failureMessage);
    } finally {
      setCompanyPendingId(null);
    }
  };

  const refreshCompany = (company: CandidateCrmCompany) => updateCompany(
    company,
    () => window.nnDesktop.refreshCandidateCrmCompany({ accountSpaceId: company.accountSpaceId, employerId: company.employerId! }),
    "Не удалось обновить компанию. Старые данные сохранены.",
  );

  const setCompanyWatch = (company: CandidateCrmCompany, enabled: boolean) => updateCompany(
    company,
    () => window.nnDesktop.setCandidateCrmCompanyWatch({ accountSpaceId: company.accountSpaceId, employerId: company.employerId!, enabled }),
    "Не удалось изменить ежедневную проверку.",
  );

  const requestCompanyResearch = (company: CandidateCrmCompany) => {
    if (!company.employerId || companyPendingId) return;
    setCompanyResearchPendingId(company.companyId);
    onAnnouncement(`Исследуем «${company.employerName || "компанию"}»…`);
    void updateCompany(
      company,
      () => window.nnDesktop.researchCandidateCrmCompany({
        accountSpaceId: company.accountSpaceId,
        employerId: company.employerId!,
        consent: { schemaVersion: 1, confirmed: true, dataCategories: [...CANDIDATE_CRM_AUTOPILOT_DATA_CATEGORIES] },
      }),
      "Не удалось исследовать компанию. Работодателю ничего не отправлено.",
    ).then((accepted) => {
      if (accepted) onAnnouncement(`Исследование «${company.employerName || "компании"}» готово.`);
    }).finally(() => setCompanyResearchPendingId(null));
  };

  const mutateCompanyRepresentative = (company: CandidateCrmCompany, mutation:
    | { action: "upsert"; representativeId?: string; name: string; role: string; contacts: string }
    | { action: "delete"; representativeId: string }) => updateCompany(
      company,
      () => window.nnDesktop.mutateCandidateCrmCompanyRepresentative({ accountSpaceId: company.accountSpaceId, employerId: company.employerId!, ...mutation }),
    "Не удалось сохранить контакт.",
    );

  const setAutopilot = async (enabled: boolean): Promise<boolean> => {
    if (!enabled) return update(() => window.nnDesktop.setCandidateCrmAutopilot({ action: "pause" }), "Не удалось поставить автопилот на паузу.");
    if (snapshot?.autopilot.enabled && !snapshot.autopilot.armed && snapshot.autopilot.consentGranted) {
      return update(() => window.nnDesktop.setCandidateCrmAutopilot({ action: "resume" }), "Не удалось продолжить автопилот.");
    }
    if (consentResolverRef.current) return false;
    return new Promise<boolean>((resolve) => {
      consentResolverRef.current = resolve;
      setConsentPurpose("autopilot");
      setConsentMode(snapshot?.autopilot.mode === "automatic" ? "automatic" : "review");
      setConsentOpen(true);
    });
  };

  const setAutopilotMode = async (mode: CandidateCrmAutopilotMode): Promise<boolean> => {
    if (mode === "off") return update(() => window.nnDesktop.setCandidateCrmAutopilot({ action: "set_mode", mode: "off" }), "Не удалось выключить автопилот.");
    if (snapshot?.autopilot.mode === mode && snapshot.autopilot.consentGranted) {
      if (snapshot.autopilot.armed) return true;
      return update(() => window.nnDesktop.setCandidateCrmAutopilot({ action: "resume" }), "Не удалось продолжить автопилот.");
    }
    if (consentResolverRef.current) return false;
    return new Promise<boolean>((resolve) => {
      consentResolverRef.current = resolve;
      setConsentPurpose("autopilot");
      setConsentMode(mode);
      setConsentOpen(true);
    });
  };

  const refreshSummary = async (withConsent = false): Promise<boolean> => {
    setError(null);
    try {
      const result = await window.nnDesktop.refreshCandidateCrmSummary(withConsent ? {
        consent: { schemaVersion: 1, confirmed: true, dataCategories: [...CANDIDATE_CRM_AUTOPILOT_DATA_CATEGORIES] },
      } : { useStoredConsent: true });
      if (result.ok) {
        setSnapshot(result.value);
        return true;
      }
      if (!withConsent && result.error.code === "candidate_crm_summary_consent_required") {
        setConsentPurpose("summary");
        setConsentOpen(true);
        return false;
      }
      setError(result.error.code === "candidate_crm_summary_collection_active"
          ? "Дождитесь обновления HH.ru."
        : result.error.code === "candidate_crm_summary_autopilot_active"
          ? "Сводка обновится после текущей задачи."
          : "Не удалось обновить сводку. Старые данные сохранены.");
      return false;
    } catch {
      setError(connectionError);
      return false;
    }
  };

  const confirmConsent = async () => {
    if (consentPending) return;
    setConsentPending(true);
    try {
      if (consentPurpose === "summary") {
        const accepted = await refreshSummary(true);
        if (accepted) resolveConsent(true);
        return;
      }
      const accepted = await update(() => window.nnDesktop.setCandidateCrmAutopilot({
        action: "set_mode",
        mode: consentMode === "automatic" ? "automatic" : "review",
        consent: { schemaVersion: 1, confirmed: true, dataCategories: [...CANDIDATE_CRM_AUTOPILOT_DATA_CATEGORIES] },
      }), "Не удалось запустить автопилот.");
      resolveConsent(accepted);
    } finally {
      setConsentPending(false);
    }
  };

  useEffect(() => {
    if (!hasSnapshot) void load(false);
    const active = snapshot?.collection.status === "running"
      || snapshot?.autopilot.running
      || autopilotHasCurrentWork
      || snapshot?.summaryGeneration.state === "queued"
      || snapshot?.summaryGeneration.state === "generating"
      || executionActive;
    const interval = window.setInterval(() => { void load(false); }, active ? (crm2SurfaceActive || workspaceMode !== "browser" ? 2_500 : 10_000) : 60_000);
    return () => window.clearInterval(interval);
  }, [hasSnapshot, load, snapshot?.collection.status, snapshot?.autopilot.running, autopilotHasCurrentWork, snapshot?.summaryGeneration.state, executionActive, executionTabId, crm2SurfaceActive, workspaceMode]);

  useEffect(() => {
    setCompanyActivityById({});
    companyActivityInFlightRef.current.clear();
    setCompanyActivityLoadingIds(new Set());
  }, [
    snapshot?.crm.sourceUpdatedAt,
    snapshot?.collection.lastFinishedAt,
    snapshot?.collection.progress?.observedEntities,
  ]);

  useEffect(() => {
    if (!crm2SurfaceActive || (!snapshot?.collection.lastFinishedAt && !snapshot?.crm.sourceUpdatedAt)) return;
    void loadSituation(situationQueryRef.current, "background");
  }, [snapshot?.collection.lastFinishedAt, snapshot?.crm.sourceUpdatedAt, crm2SurfaceActive, loadSituation]);

  useEffect(() => {
    if (!crm2SurfaceActive) return;
    const state = situation?.marketBrief.state;
    if (state !== "queued" && state !== "generating") return;
    const interval = window.setInterval(() => { void loadSituation(situationQueryRef.current, "background"); }, state === "generating" ? 2_500 : 10_000);
    return () => window.clearInterval(interval);
  }, [situation?.marketBrief.state, crm2SurfaceActive, loadSituation]);

  return {
    companyPendingId,
    companyResearchPendingId,
    companyActivityById,
    companyActivityLoadingIds,
    confirmConsent,
    consentMode,
    consentOpen,
    consentPending,
    consentPurpose,
    error,
    load,
    loading,
    loadFunnelStage,
    loadCompanyActivity,
    loadSituation,
    loadSituationTimeline,
    mutateCompanyRepresentative,
    refreshCompany,
    refreshing,
    refreshSummary,
    requestCompanyResearch,
    resolveConsent,
    retryQuestionnaire: (taskId: string) => update(() => window.nnDesktop.retryCandidateCrmQuestionnaire(taskId), "Не удалось повторно запустить анкету."),
    setAutopilot,
    setAutopilotMode,
    setCompanyWatch,
    setConsentMode,
    setConversationAutopilot: (conversationId: string, enabled: boolean) => update(() => window.nnDesktop.setCandidateCrmConversationAutopilot({ conversationId, enabled }), "Не удалось изменить автопереписку для этого диалога."),
    setOpportunityAutopilot: (opportunityId: string, enabled: boolean) => update(() => window.nnDesktop.setCandidateCrmOpportunityAutopilot({ opportunityId, enabled }), "Не удалось изменить автопилот для этой вакансии."),
    situation,
    situationError,
    situationLoading,
    snapshot,
    answerQuestionnaire: (taskId: string, answers: Record<string, string>) => update(() => window.nnDesktop.answerCandidateCrmQuestionnaire({ taskId, answers }), "Не удалось передать уточнения автопилоту."),
    dismissQuestionnaire: (taskId: string) => update(() => window.nnDesktop.dismissCandidateCrmQuestionnaire(taskId), "Не удалось закрыть задачу анкеты."),
    resolveReply: (input: CandidateCrmReplyResolutionInput) => update(() => window.nnDesktop.resolveCandidateCrmReply(input), input.action === "recheck" ? "Не удалось проверить чат. Ничего не отправлено." : input.action === "approve" ? "Не удалось отправить одобренный ответ. Ничего не отправлено." : "Не удалось закрыть задачу ответа."),
  };
}
