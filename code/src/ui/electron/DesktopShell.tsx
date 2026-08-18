import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import {
  Bot,
  BriefcaseBusiness,
  Building2,
  CalendarClock,
  CircleAlert,
  CircleCheck,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  EllipsisVertical,
  ExternalLink,
  Download,
  Globe2,
  KeyRound,
  LoaderCircle,
  Plus,
  Play,
  RotateCcw,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  UsersRound,
  UserRound,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import App from "../../../../interface/src/App";
import type { CandidateCrmBackendSnapshot } from "../../domain/candidate-crm/CandidateCrmSnapshot";
import type { DeepSeekSettings } from "../../domain/settings/DeepSeekSettings";
import type {
  AccountSpace,
  AccountSpaceHealth,
  AccountSpaceKind,
  BrowserAction,
  BrowserBookmark,
  BrowserCommand,
  BrowserTab,
  BrowserTabAction,
  CandidateCrmAutopilotMode,
  DesktopResult,
  DesktopSnapshot,
  DeepSeekSpaceInspection,
  NavigationAction,
  OperationalRoster,
  PasswordVaultAction,
  PasswordVaultSnapshot,
  UpdateAction,
} from "../../desktop/contracts";
import { resolveOmniboxInput } from "../../desktop/contracts";
import { BrowserLibraryDialog, type BrowserLibrarySection } from "./BrowserLibraryDialog";
import { BrowserFailurePage } from "./BrowserFailurePage";
import { CandidateCrmWorkspace } from "./CandidateCrmWorkspace";
import { CandidateCrm2Workspace, type CandidateCrm2WorkspaceProps } from "./CandidateCrm2Workspace";
import { isCandidateCrmDailyDigestWorkItem, resolveDesktopWorkspace, type DesktopWorkspaceMode } from "./workspaceMode";
import { LoginGate } from "../../../../interface/src/auth/LoginGate";
import { PrivetBootSplash } from "../../../../interface/src/hello-onboarding/HelloOnboarding";
import { PANEL_LOGIN_ENABLED, readPanelLoginSession, writeNativeWelcomeSeen, writePanelLoginSession } from "../../../../interface/src/auth/panelAccess";
import { requestResumeUpkeepRun } from "../../../../interface/src/adapters/runtime-connected/chromeRuntimeCockpitPort";
import {
  deepSeekSettingsForAccount,
  hhResumeAutoRaiseEnabled,
  readAccountAutomationPreferences,
  updateDeepSeekSettings,
  updateHhResumeAutoRaise,
  writeAccountAutomationPreferences,
  type AccountAutomationPreferences,
} from "./accountAutomationPreferences";
import { resumeUpkeepTargetSpaceIds, RESUME_UPKEEP_INTERVAL_MS } from "./resumeUpkeepSchedule";
import { isProductOnboardingMode } from "./onboardingMode";
import { useCandidateCrmDesktopController } from "./useCandidateCrmDesktopController";

type PendingAction = "create" | "delete" | "close" | "update" | "bookmark" | "roster";

const CONNECTION_ERROR = "NN Browser не отвечает. Попробуйте восстановить окно.";
const PANEL_OPEN_STORAGE_KEY = "nn.desktop.panel.open";
const LEFT_RAIL_FLOOR_STORAGE_KEY = "nn.desktop.left_rail.floor";
type LeftRailFloor = "accounts" | "autopilot" | "crm2" | "interviews";
// Этаж интервью пока без данных и без функции: код остаётся, пункт навигации не
// показываем и не восстанавливаем из localStorage, чтобы приложение не открывалось
// сразу в тупике.
const INTERVIEWS_FLOOR_ENABLED = false;
const BOOKMARKS_BAR_STORAGE_KEY = "nn.desktop.bookmarks-bar.open";
const ACTIVE_SESSION_DELETE_LOCK_MESSAGE = "Пока сессия идёт, аккаунт нельзя удалить: он может входить в замороженный состав запуска. Сначала завершите или перезапустите сессию.";

export function DesktopShell() {
  const [snapshot, setSnapshot] = useState<DesktopSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [pendingActions, setPendingActions] = useState<ReadonlySet<PendingAction>>(() => new Set());
  const [deleteCandidate, setDeleteCandidate] = useState<AccountSpace | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findRequest, setFindRequest] = useState<{ id: number; direction: "open" | "next" | "previous" }>({ id: 0, direction: "open" });
  const [passwordsOpen, setPasswordsOpen] = useState(false);
  const [librarySection, setLibrarySection] = useState<BrowserLibrarySection | null>(null);
  const [workspaceMode, setWorkspaceMode] = useState<DesktopWorkspaceMode>("browser");
  const [accessPhase, setAccessPhase] = useState<"login" | "welcome" | "granted">(() => (
    PANEL_LOGIN_ENABLED && !readPanelLoginSession() ? "login" : "granted"
  ));
  const [leftRailFloor, setLeftRailFloor] = useState<LeftRailFloor>(() => {
    const stored = window.localStorage.getItem(LEFT_RAIL_FLOOR_STORAGE_KEY);
    if (stored === "interviews") return INTERVIEWS_FLOOR_ENABLED ? stored : "autopilot";
    return stored === "accounts" || stored === "crm2" ? stored : "autopilot";
  });
  const [candidateCrmInitialView, setCandidateCrmInitialView] = useState<"today" | "autopilot">("today");
  const candidateCrmReturnFocusRef = useRef<HTMLElement | null>(null);
  const [nnPanelOpen, setNnPanelOpen] = useState(() => window.localStorage.getItem(PANEL_OPEN_STORAGE_KEY) !== "false");
  const [nnCommandBarHost, setNnCommandBarHost] = useState<HTMLDivElement | null>(null);
  const [nnModalPortalHost, setNnModalPortalHost] = useState<HTMLDivElement | null>(null);
  const [nnModalOpen, setNnModalOpen] = useState(false);
  /* Счётчик, а не флаг: каждое обращение из бургер-меню должно открывать
     настройки заново, даже если их только что закрыли. */
  const [nnSettingsRequest, setNnSettingsRequest] = useState(0);
  /* Человек может свернуть рассказ о первичной загрузке — второй раз за ту же
     загрузку он не нужен. */
  const [crmImportNoticeDismissed, setCrmImportNoticeDismissed] = useState(false);
  const [bookmarksBarOpen, setBookmarksBarOpen] = useState(() => window.localStorage.getItem(BOOKMARKS_BAR_STORAGE_KEY) === "true");
  const [accountPreferences, setAccountPreferences] = useState<AccountAutomationPreferences>(readAccountAutomationPreferences);
  const [resumeUpkeepWarmIds, setResumeUpkeepWarmIds] = useState<ReadonlySet<string>>(() => new Set());
  const resumeUpkeepInFlight = useRef(new Set<string>());
  const pendingActionsRef = useRef<ReadonlySet<PendingAction>>(new Set());
  useEffect(() => {
    const reportSettingsWriteFailure = () => setError("Не удалось сохранить настройки на диск. Проверьте свободное место и права на папку данных NN.");
    window.addEventListener("nn:user-settings-write-failed", reportSettingsWriteFailure);
    return () => window.removeEventListener("nn:user-settings-write-failed", reportSettingsWriteFailure);
  }, []);
  const crm2SurfaceActive = workspaceMode === "candidate_crm2" || (workspaceMode === "browser" && nnPanelOpen && leftRailFloor === "crm2");
  const {
    answerQuestionnaire: answerCandidateCrmQuestionnaire,
    companyActivityById: candidateCrmCompanyActivityById,
    companyActivityLoadingIds: candidateCrmCompanyActivityLoadingIds,
    companyPendingId: candidateCrmCompanyPendingId,
    companyResearchPendingId: candidateCrmCompanyResearchPendingId,
    confirmConsent: confirmCandidateCrmConsent,
    consentMode: candidateCrmConsentMode,
    consentOpen: candidateCrmConsentOpen,
    consentPending: candidateCrmConsentPending,
    consentPurpose: candidateCrmConsentPurpose,
    dismissQuestionnaire: dismissCandidateCrmQuestionnaire,
    error: candidateCrmError,
    load: loadCandidateCrm,
    loading: candidateCrmLoading,
    loadFunnelStage: loadCandidateCrmFunnelStage,
    loadCompanyActivity: loadCandidateCrmCompanyActivity,
    loadSituation: loadCandidateCrmSituation,
    loadSituationTimeline: loadCandidateCrmSituationTimeline,
    mutateCompanyRepresentative: mutateCandidateCrmCompanyRepresentative,
    refreshCompany: refreshCandidateCrmCompany,
    refreshing: candidateCrmRefreshing,
    refreshSummary: refreshCandidateCrmSummary,
    requestCompanyResearch: requestCandidateCrmCompanyResearch,
    resolveConsent: resolveCandidateCrmConsent,
    resolveReply: resolveCandidateCrmReply,
    retryQuestionnaire: retryCandidateCrmQuestionnaire,
    setAutopilot: setCandidateCrmAutopilot,
    setAutopilotMode: setCandidateCrmAutopilotMode,
    setCompanyWatch: setCandidateCrmCompanyWatch,
    setConsentMode: setCandidateCrmConsentMode,
    setConversationAutopilot: setCandidateCrmConversationAutopilot,
    setOpportunityAutopilot: setCandidateCrmOpportunityAutopilot,
    situation: candidateCrmSituation,
    situationError: candidateCrmSituationError,
    situationLoading: candidateCrmSituationLoading,
    snapshot: candidateCrmSnapshot,
  } = useCandidateCrmDesktopController({
    connectionError: CONNECTION_ERROR,
    crm2SurfaceActive,
    executionSessionId: snapshot?.execution?.sessionId,
    executionTabId: snapshot?.execution?.tabId,
    onAnnouncement: setAnnouncement,
    workspaceMode,
  });

  /* Открывается и шестерёнкой у адресной строки, и пунктом бургер-меню.
     Панель должна быть раскрыта и смонтирована, иначе открывать нечего; этаж
     переключается напрямую, потому что обработчик команд живёт с пустым
     списком зависимостей и через selectLeftRailFloor читал бы устаревший. */
  const openNnSettings = () => {
    setNnPanelOpen(true);
    setLeftRailFloor("autopilot");
    window.localStorage.setItem(LEFT_RAIL_FLOOR_STORAGE_KEY, "autopilot");
    setNnSettingsRequest((request) => request + 1);
  };

  const selectLeftRailFloor = (floor: LeftRailFloor) => {
    if (floor === leftRailFloor) return;
    setLeftRailFloor(floor);
    window.localStorage.setItem(LEFT_RAIL_FLOOR_STORAGE_KEY, floor);
    if (floor === "crm2") void loadCandidateCrm(false);
  };

  const changeAccountPreferences = (change: (current: AccountAutomationPreferences) => AccountAutomationPreferences) => {
    setAccountPreferences((current) => {
      const next = change(current);
      writeAccountAutomationPreferences(next);
      return next;
    });
  };

  useEffect(() => {
    window.localStorage.setItem(PANEL_OPEN_STORAGE_KEY, String(nnPanelOpen));
  }, [nnPanelOpen]);

  useEffect(() => {
    window.localStorage.setItem(BOOKMARKS_BAR_STORAGE_KEY, String(bookmarksBarOpen));
  }, [bookmarksBarOpen]);

  const executionSessionId = snapshot?.execution?.sessionId;
  const executionWorkItemId = snapshot?.execution?.workItemId;
  const darkTheme = snapshot?.theme.dark;

  useLayoutEffect(() => {
    if (workspaceMode !== "browser") window.nnDesktop.setBrowserBounds({ x: 0, y: 0, width: 0, height: 0 });
  }, [workspaceMode]);

  useLayoutEffect(() => {
    if (accessPhase !== "granted") window.nnDesktop.setBrowserBounds({ x: 0, y: 0, width: 0, height: 0 });
  }, [accessPhase]);

  useEffect(() => {
    if (workspaceMode === "browser"
      || executionSessionId !== "candidate_crm_autopilot"
      || !executionWorkItemId
      || isCandidateCrmDailyDigestWorkItem(executionWorkItemId)) return;
    setAnnouncement("NN открыл рабочую вкладку. Его текущий шаг виден в браузере.");
    setWorkspaceMode("browser");
    requestAnimationFrame(() => requestAnimationFrame(() => window.nnDesktop.focusPage()));
  }, [executionSessionId, executionWorkItemId, workspaceMode]);

  useEffect(() => window.nnDesktop.onBrowserCommand((command) => {
    if (command === "open-nn-settings") {
      openNnSettings();
      return;
    }
    if (command !== "toggle-bookmarks-bar") return;
    setBookmarksBarOpen((open) => !open);
    requestAnimationFrame(() => window.nnDesktop.focusPage());
  }), []);

  useLayoutEffect(() => {
    if (darkTheme === undefined) return;
    const theme = darkTheme ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", theme);
    document.documentElement.style.colorScheme = theme;
  }, [darkTheme]);

  // Материал окна рисует система, и он виден только сквозь прозрачные поверхности.
  // Флаг включает эти прозрачные варианты; там, где материала нет (Windows 10 и
  // всё, что не Windows 11), атрибута нет и оболочка остаётся сплошной.
  const windowBackdrop = snapshot?.window?.backdrop ?? "none";
  useLayoutEffect(() => {
    if (windowBackdrop === "none") document.documentElement.removeAttribute("data-glass");
    else document.documentElement.setAttribute("data-glass", "true");
  }, [windowBackdrop]);

  useEffect(() => {
    setFindOpen(false);
  }, [snapshot?.selectedTabId, snapshot?.navigation?.url]);

  useEffect(() => {
    let alive = true;
    const unsubscribe = window.nnDesktop.onSnapshot((next) => {
      if (alive) setSnapshot(next);
    });
    void window.nnDesktop.getSnapshot()
      .then((result) => {
        if (!alive) return;
        if (result.ok) setSnapshot(result.value);
        else setError(result.error.message);
      })
      .catch(() => { if (alive) setError(CONNECTION_ERROR); });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  const resumeUpkeepTargetsKey = snapshot
    ? resumeUpkeepTargetSpaceIds(snapshot.spaces, snapshot.accountHealth, accountPreferences).join("|")
    : "";
  const startupAccountChecksSettled = Boolean(snapshot?.spaces.every((space) => {
    const status = accountHealthFor(snapshot.accountHealth, space.id, space.kind).status;
    return status !== "unknown" && status !== "checking";
  }));
  const startupWarmupReady = Boolean(
    snapshot
    && startupAccountChecksSettled
    && (candidateCrmSnapshot !== null || candidateCrmError !== null)
    && (!resumeUpkeepTargetsKey || resumeUpkeepTargetsKey.split("|").every((spaceId) => resumeUpkeepWarmIds.has(spaceId))),
  );

  useEffect(() => {
    const hhSpaceIds = resumeUpkeepTargetsKey ? resumeUpkeepTargetsKey.split("|") : [];
    if (!hhSpaceIds.length) return;
    let stopped = false;
    const markWarm = (spaceId: string) => {
      if (stopped) return;
      setResumeUpkeepWarmIds((current) => current.has(spaceId) ? current : new Set(current).add(spaceId));
    };
    const runUpkeep = async () => {
      for (const hhSpaceId of hhSpaceIds) {
        if (stopped || resumeUpkeepInFlight.current.has(hhSpaceId)) continue;
        resumeUpkeepInFlight.current.add(hhSpaceId);
        try {
          const result = await requestResumeUpkeepRun({ hhSpaceId });
          if (!stopped && result.ok && result.raisedCount > 0) setAnnouncement(result.raisedCount === 1 ? "Резюме поднято." : `Резюме подняты: ${result.raisedCount}.`);
        } catch {
          // Background upkeep is opportunistic; next interval retries it.
        } finally {
          resumeUpkeepInFlight.current.delete(hhSpaceId);
          markWarm(hhSpaceId);
        }
      }
    };
    void runUpkeep();
    const intervalId = window.setInterval(() => { void runUpkeep(); }, RESUME_UPKEEP_INTERVAL_MS);
    return () => {
      stopped = true;
      window.clearInterval(intervalId);
    };
  }, [resumeUpkeepTargetsKey]);

  const run = async (action: PendingAction | null, operation: () => Promise<DesktopResult<DesktopSnapshot>>, success: string) => {
    if (action && pendingActionsRef.current.has(action)) return false;
    if (action) {
      const next = new Set(pendingActionsRef.current).add(action);
      pendingActionsRef.current = next;
      setPendingActions(next);
    }
    setError(null);
    try {
      const result = await operation();
      if (!result.ok) {
        setError(result.error.message);
        return false;
      }
      setSnapshot(result.value);
      setAnnouncement(success);
      return true;
    } catch {
      setError(CONNECTION_ERROR);
      return false;
    } finally {
      if (action) {
        const next = new Set(pendingActionsRef.current);
        next.delete(action);
        pendingActionsRef.current = next;
        setPendingActions(next);
      }
    }
  };

  async function inspectDeepSeekAccounts() {
    try {
      const result = await window.nnDesktop.inspectAccountSpaces();
      if (!result.ok) setError(result.error.message);
    } catch {
      setError(CONNECTION_ERROR);
    }
  }

  const createAccount = (kind: AccountSpaceKind) => run(
    "create",
    () => window.nnDesktop.createSpace({ kind }),
    `Открыт новый аккаунт ${serviceName(kind)}. Войдите как обычно.`,
  );

  const selectSpace = async (spaceId: string | null) => {
    const selected = await run(null, () => window.nnDesktop.selectSpace(spaceId), spaceId ? "Вкладка открыта." : "Открыта новая вкладка.");
    if (selected) setWorkspaceMode("browser");
    return selected;
  };

  const manageTab = async (action: BrowserTabAction, success = "Вкладка обновлена.") => {
    const updated = await run(action.type === "close" ? "close" : null, () => window.nnDesktop.manageTabs(action), success);
    if (updated && (action.type === "new" || action.type === "select" || action.type === "select-contents" || action.type === "reopen" || action.type === "duplicate")) setWorkspaceMode("browser");
    return updated;
  };

  const openService = (kind: AccountSpaceKind) => {
    const existing = snapshot ? mostRecent(snapshot.spaces.filter((space) => space.kind === kind)) : undefined;
    return existing
      ? manageTab({ type: "new", spaceId: existing.id }, `Открыта новая вкладка ${serviceName(kind)}.`)
      : createAccount(kind);
  };

  const deleteSpace = async (space: AccountSpace) => {
    const deleted = await run("delete", () => window.nnDesktop.deleteSpace(space.id), `${accountName(space)} и его текущие локальные данные удалены с этого компьютера.`);
    if (deleted) {
      setDeleteCandidate(null);
      requestAnimationFrame(() => document.getElementById("tab-new")?.focus());
    }
  };

  const navigate = async (action: NavigationAction) => {
    const navigated = await run(null, () => window.nnDesktop.navigate(action), "Навигация выполнена.");
    if (navigated) setWorkspaceMode("browser");
    return navigated;
  };
  const performBrowserAction = (action: BrowserAction) => run(null, () => window.nnDesktop.performBrowserAction(action), "Действие выполнено.");
  const toggleBookmark = async () => {
    if (pendingActionsRef.current.has("bookmark")) return false;
    const started = new Set(pendingActionsRef.current).add("bookmark");
    pendingActionsRef.current = started;
    setPendingActions(started);
    setError(null);
    const targetUrl = snapshot?.navigation?.url ?? null;
    try {
      const result = await window.nnDesktop.manageBrowserLibrary({ type: "toggle-bookmark" });
      if (!result.ok) {
        setError(result.error.message);
        return false;
      }
      const change = result.value.bookmarkChange;
      setSnapshot((current) => current ? {
        ...current,
        browserLibrary: {
          isCurrentPageBookmarked: change?.bookmarked ?? current.browserLibrary?.isCurrentPageBookmarked ?? false,
          activeDownloads: current.browserLibrary?.activeDownloads ?? 0,
          bookmarkPreview: result.value.bookmarkSummary?.preview ?? current.browserLibrary?.bookmarkPreview ?? [],
          bookmarkCount: result.value.bookmarkSummary?.count ?? current.browserLibrary?.bookmarkCount ?? 0,
          downloadCount: current.browserLibrary?.downloadCount ?? 0,
          revision: result.value.revision,
        },
      } : current);
      const bookmarked = Boolean(targetUrl && change?.url === targetUrl && change.bookmarked);
      setAnnouncement(bookmarked ? "Страница добавлена в закладки." : "Страница удалена из закладок.");
      return true;
    } catch {
      setError(CONNECTION_ERROR);
      return false;
    } finally {
      const finished = new Set(pendingActionsRef.current);
      finished.delete("bookmark");
      pendingActionsRef.current = finished;
      setPendingActions(finished);
    }
  };
  const requestFind = (direction: "open" | "next" | "previous" = "open") => {
    setFindOpen(true);
    setFindRequest((request) => ({ id: request.id + 1, direction }));
  };
  const update = (action: UpdateAction) => run("update", () => window.nnDesktop.update(action), "Состояние обновления изменилось.");
  const navigateTo = async (rawValue: string) => {
    const url = normalizeAddress(rawValue);
    if (!url) {
      setError("Введите адрес сайта или поисковый запрос.");
      return false;
    }
    if (snapshot?.selectedTabId) {
      const navigated = await run(null, () => window.nnDesktop.navigateTo(url), "Страница открыта.");
      if (navigated) setWorkspaceMode("browser");
      return navigated;
    }
    const kind = kindForAddress(url);
    if (!snapshot) return false;
    const existing = kind
      ? mostRecent(snapshot.spaces.filter((space) => space.kind === kind))
      : mostRecent(snapshot.spaces);
    if (!existing && !kind) {
      setError("Сначала добавьте аккаунт. Сайт откроется в его отдельном профиле.");
      return false;
    }
    const navigated = await run(null, async () => {
      if (existing) return window.nnDesktop.manageTabs({ type: "new", spaceId: existing.id, url });
      const opened = await window.nnDesktop.createSpace({ kind: kind! });
      return opened.ok ? window.nnDesktop.navigateTo(url) : opened;
    }, "Страница открыта.");
    if (navigated) setWorkspaceMode("browser");
    return navigated;
  };

  const openCandidateCrm = (initialView: "today" | "autopilot" = "today") => {
    candidateCrmReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setFindOpen(false);
    setPasswordsOpen(false);
    setLibrarySection(null);
    setCandidateCrmInitialView(initialView);
    setWorkspaceMode("candidate_crm");
    void loadCandidateCrm(false);
    requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById("candidate-crm-content")?.focus({ preventScroll: true })));
  };

  const openCandidateCrm2 = () => {
    candidateCrmReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setFindOpen(false);
    setPasswordsOpen(false);
    setLibrarySection(null);
    setWorkspaceMode("candidate_crm2");
    void loadCandidateCrm(false);
    requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById("candidate-crm2-content")?.focus({ preventScroll: true })));
  };

  const closeCandidateCrm = () => {
    setWorkspaceMode("browser");
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const target = candidateCrmReturnFocusRef.current;
      candidateCrmReturnFocusRef.current = null;
      if (target?.isConnected) target.focus({ preventScroll: true });
      else window.nnDesktop.focusPage();
    }));
  };

  const openCandidateCrmSource = async (spaceId: string, url: string, webContentsId?: number): Promise<void> => {
    if (webContentsId) {
      await manageTab({ type: "select-contents", webContentsId }, "Рабочая вкладка NN показана.");
      return;
    }
    const opened = await manageTab({ type: "new", spaceId, url }, "Источник открыт в браузере.");
    if (!opened) return;
    setWorkspaceMode("browser");
    requestAnimationFrame(() => requestAnimationFrame(() => window.nnDesktop.focusPage()));
  };

  if (accessPhase === "login") {
    return (
      <div className="desktop-access-gate" data-phase="login">
        <LoginGate onSuccess={() => {
          writePanelLoginSession();
          writeNativeWelcomeSeen();
          setAccessPhase("welcome");
        }} />
      </div>
    );
  }
  const welcomeGate = accessPhase === "welcome" ? (
    <div className="desktop-access-gate" data-phase="welcome">
      <PrivetBootSplash ready={startupWarmupReady} onDone={() => setAccessPhase("granted")} />
    </div>
  ) : null;
  if (!snapshot) return <><LoadingShell error={error} onRetry={() => window.location.reload()} />{welcomeGate}</>;

  const selectedSpace = snapshot.spaces.find((space) => space.id === snapshot.selectedSpaceId) ?? null;
  const deepSeekAccounts = deepSeekAccountsForApp(snapshot);
  const deepSeekSettingsBySpaceId = Object.fromEntries(snapshot.spaces
    .filter((space) => space.kind === "deepseek")
    .map((space) => [space.id, deepSeekSettingsForAccount(accountPreferences, space.id)]));
  const deleteBindingLocked = Boolean(deleteCandidate && snapshot.runtimeBindingLocked);
  const layout = resolveDesktopWorkspace(workspaceMode, nnPanelOpen);
  const browserDrawerOpen = workspaceMode === "browser" && (passwordsOpen || librarySection !== null);
  const crmWorkspaceOpen = workspaceMode !== "browser";
  const crm2SharedProps = {
    colorScheme: snapshot.theme.dark ? "dark" : "light",
    snapshot: candidateCrmSnapshot,
    loading: candidateCrmLoading,
    refreshing: candidateCrmRefreshing,
    error: candidateCrmError,
    onRefresh: () => { void loadCandidateCrm(true); },
    onOpenSource: (spaceId, url) => { void openCandidateCrmSource(spaceId, url); },
    companyPendingId: candidateCrmCompanyPendingId,
    companyResearchPendingId: candidateCrmCompanyResearchPendingId,
    companyActivityById: candidateCrmCompanyActivityById,
    companyActivityLoadingIds: candidateCrmCompanyActivityLoadingIds,
    onLoadCompanyActivity: loadCandidateCrmCompanyActivity,
    onRefreshCompany: (company) => { void refreshCandidateCrmCompany(company); },
    onSetCompanyWatch: (company, enabled) => { void setCandidateCrmCompanyWatch(company, enabled); },
    onResearchCompany: requestCandidateCrmCompanyResearch,
    onMutateRepresentative: mutateCandidateCrmCompanyRepresentative,
    onSetAutopilot: setCandidateCrmAutopilot,
    onOpenAutopilot: () => openCandidateCrm("autopilot"),
    settingsLocked: snapshot.runtimeBindingLocked,
    situation: candidateCrmSituation,
    situationError: candidateCrmSituationError,
    situationLoading: candidateCrmSituationLoading,
    onLoadSituation: loadCandidateCrmSituation,
    onRetrySituation: (query) => { void loadCandidateCrmSituation(query, "retry"); },
    onLoadFunnelStage: loadCandidateCrmFunnelStage,
    onLoadSituationTimeline: loadCandidateCrmSituationTimeline,
  } satisfies Omit<CandidateCrm2WorkspaceProps, "compact" | "onClose" | "onOpenFull">;
  return (
    <>
    <div className="desktop-shell" data-bookmarks-bar={bookmarksBarOpen || undefined} data-fullscreen={snapshot.window?.fullscreen || undefined} data-workspace-mode={workspaceMode} data-nn-panel-open={layout.showCompanion || undefined} inert={accessPhase === "welcome" ? true : undefined} aria-hidden={accessPhase === "welcome" ? true : undefined}>
      <a
        className="skip-link"
        href={workspaceMode === "candidate_crm" ? "#candidate-crm-content" : workspaceMode === "candidate_crm2" ? "#candidate-crm2-content" : "#browser-content"}
        onClick={(event) => {
          if (workspaceMode === "candidate_crm") {
            event.preventDefault();
            document.getElementById("candidate-crm-content")?.focus({ preventScroll: true });
            return;
          }
          if (workspaceMode === "candidate_crm2") {
            event.preventDefault();
            document.getElementById("candidate-crm2-content")?.focus({ preventScroll: true });
            return;
          }
          if (!selectedSpace) return;
          event.preventDefault();
          window.nnDesktop.focusPage();
        }}
      >{workspaceMode === "candidate_crm" || workspaceMode === "candidate_crm2" ? "Перейти к поиску работы" : "Перейти к странице"}</a>
      <BrowserTabStrip snapshot={snapshot} closing={pendingActions.has("close")} onSelectSpace={selectSpace} onTabAction={manageTab} />
      <BrowserToolbar
        snapshot={snapshot}
        selectedSpace={selectedSpace}
        updatePending={pendingActions.has("update")}
        bookmarkPending={pendingActions.has("bookmark")}
        onNavigate={navigate}
        onNavigateTo={navigateTo}
        onNewTab={() => selectSpace(null)}
        onSelectSpace={selectSpace}
        onTabAction={manageTab}
        onCloseSelected={() => snapshot.selectedTabId ? manageTab({ type: "close", tabId: snapshot.selectedTabId }, "Вкладка закрыта. Аккаунт сохранён.") : Promise.resolve(false)}
        nnPanelOpen={nnPanelOpen}
        onToggleNnPanel={() => {
          if (crmWorkspaceOpen) {
            setNnPanelOpen(true);
            setWorkspaceMode("browser");
            return;
          }
          setNnPanelOpen((open) => !open);
        }}
        onUpdate={update}
        onBrowserAction={performBrowserAction}
        onToggleBookmark={toggleBookmark}
        onOpenFind={requestFind}
        onOpenPasswords={() => { setLibrarySection(null); setPasswordsOpen(true); }}
        onOpenNnSettings={openNnSettings}
        onOpenLibrary={(section) => { setPasswordsOpen(false); setLibrarySection(section); }}
      />
      {!layout.showCompanion ? (
        <div className="operations-deck">
          <AccountDispatcher
            accountPreferences={accountPreferences}
            snapshot={snapshot}
            pending={pendingActions.has("roster") || pendingActions.has("create") || pendingActions.has("delete")}
            onCreateAccount={createAccount}
            onDeleteAccount={setDeleteCandidate}
            onOpenAccount={(spaceId) => selectSpace(spaceId)}
            onRefresh={inspectDeepSeekAccounts}
            onRosterChange={(operationalRoster) => run("roster", () => window.nnDesktop.setOperationalRoster(operationalRoster), "Состав аккаунтов сохранён для следующего запуска.")}
            onHhResumeAutoRaiseChange={(spaceId, enabled) => changeAccountPreferences((current) => updateHhResumeAutoRaise(current, spaceId, enabled))}
            onDeepSeekSettingsChange={(spaceId, patch) => changeAccountPreferences((current) => updateDeepSeekSettings(current, spaceId, patch))}
          />
        </div>
      ) : null}
      {bookmarksBarOpen ? (
        <BrowserBookmarksBar
          bookmarks={snapshot.browserLibrary?.bookmarkPreview ?? []}
          bookmarkCount={snapshot.browserLibrary?.bookmarkCount ?? 0}
          onOpen={(url) => void navigateTo(url).then((opened) => { if (opened) window.nnDesktop.focusPage(); })}
          onOpenManager={() => { setPasswordsOpen(false); setLibrarySection("bookmarks"); }}
        />
      ) : null}
          {layout.showCompanion ? (
            <aside className="nn-left-rail" aria-label="Панель NN">
              <LeftRailSection title="Аккаунты" accent="#dd7d5b" icon={<UsersRound size={19} />} open={leftRailFloor === "accounts"} onOpen={() => selectLeftRailFloor("accounts")}>
                {leftRailFloor === "accounts" ? <AccountDispatcher
                  alwaysExpanded
                  accountPreferences={accountPreferences}
                  snapshot={snapshot}
                  pending={pendingActions.has("roster") || pendingActions.has("create") || pendingActions.has("delete")}
                  onCreateAccount={createAccount}
                  onDeleteAccount={setDeleteCandidate}
                  onOpenAccount={(spaceId) => selectSpace(spaceId)}
                  onRefresh={inspectDeepSeekAccounts}
                  onRosterChange={(operationalRoster) => run("roster", () => window.nnDesktop.setOperationalRoster(operationalRoster), "Состав аккаунтов сохранён для следующего запуска.")}
                  onHhResumeAutoRaiseChange={(spaceId, enabled) => changeAccountPreferences((current) => updateHhResumeAutoRaise(current, spaceId, enabled))}
                  onDeepSeekSettingsChange={(spaceId, patch) => changeAccountPreferences((current) => updateDeepSeekSettings(current, spaceId, patch))}
                /> : null}
              </LeftRailSection>
              <LeftRailSection title="Автоотклики" accent="#eec869" icon={<Bot size={19} />} open={leftRailFloor === "autopilot"} keepMounted onOpen={() => selectLeftRailFloor("autopilot")}>
                <div className="nn-command-bar-host" ref={setNnCommandBarHost} />
                <NativeNnPanel
                  commandBarContainer={nnCommandBarHost}
                  deepSeekAccounts={deepSeekAccounts}
                  deepSeekSettingsBySpaceId={deepSeekSettingsBySpaceId}
                  snapshot={snapshot}
                  inert={browserDrawerOpen || leftRailFloor !== "autopilot"}
                  modalPortalReady={nnModalPortalHost !== null}
                  onboardingMode={isProductOnboardingMode(candidateCrmSnapshot)}
                  settingsRequest={nnSettingsRequest}
                  onConnectService={(kind) => { void openService(kind); }}
                  onInspectDeepSeekAccounts={inspectDeepSeekAccounts}
                  onModalOpenChange={setNnModalOpen}
                  onOpenDeepSeekAccount={(spaceId) => { void selectSpace(spaceId); }}
                  onThemeChange={(source) => performBrowserAction({ type: "theme", source })}
                />
              </LeftRailSection>
              <LeftRailSection title="Компании" accent="#a3d49d" icon={<Building2 size={19} />} open={leftRailFloor === "crm2"} onOpen={() => selectLeftRailFloor("crm2")}>
                {leftRailFloor === "crm2" ? <CandidateCrm2Workspace compact {...crm2SharedProps} onClose={() => selectLeftRailFloor("autopilot")} onOpenFull={openCandidateCrm2} /> : null}
              </LeftRailSection>
              {INTERVIEWS_FLOOR_ENABLED ? (
                <LeftRailSection title="Интервью и тестовые задания" accent="#a3dcdc" icon={<CalendarClock size={19} />} open={leftRailFloor === "interviews"} onOpen={() => selectLeftRailFloor("interviews")}>
                  {leftRailFloor === "interviews" ? (
                    <div className="left-rail-placeholder">
                      <CalendarClock aria-hidden="true" size={20} />
                      <strong>Трекер интервью и тестовых заданий</strong>
                      <span>Раздел скоро откроется. Данные пока не собираются.</span>
                    </div>
                  ) : null}
                </LeftRailSection>
              ) : null}
            </aside>
          ) : null}
      <main id="browser-content" tabIndex={-1} className="desktop-main">
        {error ? (
          <div className="error-banner" role="alert">
            <CircleAlert aria-hidden="true" size={16} />
            <span>{error}</span>
            {error === CONNECTION_ERROR ? <button type="button" onClick={() => window.location.reload()}>Повторить</button> : null}
            <button type="button" onClick={() => setError(null)}>Закрыть</button>
          </div>
        ) : null}
        {findOpen && selectedSpace && workspaceMode === "browser" ? (
          <FindBar
            key={snapshot.selectedTabId ?? selectedSpace.id}
            result={snapshot.navigation?.find ?? null}
            request={findRequest}
            onAction={performBrowserAction}
            onClose={() => {
              setFindOpen(false);
              requestAnimationFrame(() => window.nnDesktop.focusPage());
            }}
          />
        ) : null}
        {workspaceMode === "candidate_crm" ? (
          <CandidateCrmWorkspace
            initialView={candidateCrmInitialView}
            snapshot={candidateCrmSnapshot}
            spaces={snapshot.spaces}
            loading={candidateCrmLoading}
            refreshing={candidateCrmRefreshing}
            error={candidateCrmError}
            onRefresh={() => void loadCandidateCrm(true)}
            onRefreshSummary={() => { void refreshCandidateCrmSummary(); }}
            onClose={closeCandidateCrm}
            onOpenSource={(spaceId, url, webContentsId) => {
              void openCandidateCrmSource(spaceId, url, webContentsId);
            }}
            onOpenDeepSeek={() => {
              const deepSeekSpace = mostRecent(snapshot.spaces.filter((space) => space.kind === "deepseek"));
              if (deepSeekSpace) void openCandidateCrmSource(deepSeekSpace.id, "https://chat.deepseek.com/");
              else void createAccount("deepseek").then((created) => { if (created) setWorkspaceMode("browser"); });
            }}
            onSetAutopilot={setCandidateCrmAutopilot}
            onSetAutopilotMode={setCandidateCrmAutopilotMode}
            onSetConversationAutopilot={setCandidateCrmConversationAutopilot}
            onSetOpportunityAutopilot={setCandidateCrmOpportunityAutopilot}
            onAnswerQuestionnaire={answerCandidateCrmQuestionnaire}
            onDismissQuestionnaire={dismissCandidateCrmQuestionnaire}
            onRetryQuestionnaire={retryCandidateCrmQuestionnaire}
            onResolveReply={resolveCandidateCrmReply}
          />
        ) : workspaceMode === "candidate_crm2" ? (
          <CandidateCrm2Workspace {...crm2SharedProps} onClose={closeCandidateCrm} />
        ) : <div className="desktop-panel-host desktop-workspace">
          <div className="desktop-page-host">
            {layout.showBrowser && selectedSpace ? snapshot.navigation?.failure ? (
              <BrowserFailurePage failure={snapshot.navigation.failure} onNavigate={navigate} />
            ) : (
              <BrowserSurface space={selectedSpace} active={accessPhase === "granted" && !nnModalOpen} />
            ) : (
              <NewTabPage
                snapshot={snapshot}
                pending={pendingActions.has("create") || pendingActions.has("delete")}
                onOpenService={openService}
                onCreateAccount={createAccount}
                onOpenAccount={(space) => selectSpace(space.id)}
                onDeleteAccount={setDeleteCandidate}
              />
            )}
          </div>
          </div>}
      </main>
      <CandidateCrmConsentDialog
        open={candidateCrmConsentOpen}
        pending={candidateCrmConsentPending}
        purpose={candidateCrmConsentPurpose}
        mode={candidateCrmConsentMode}
        crm={candidateCrmSnapshot}
        deepSeekAccounts={snapshot.spaces.filter((space) => snapshot.operationalRoster.deepseekSpaceIds.includes(space.id))}
        onCancel={() => { if (!candidateCrmConsentPending) resolveCandidateCrmConsent(false); }}
        onModeChange={setCandidateCrmConsentMode}
        onConfirm={() => { void confirmCandidateCrmConsent(); }}
      />
      <CandidateCrmInitialImportDialog collection={crmImportNoticeDismissed ? undefined : candidateCrmSnapshot?.collection} onClose={() => setCrmImportNoticeDismissed(true)} />
      <DeleteAccountDialog space={deleteCandidate} pending={pendingActions.has("delete")} bindingLocked={deleteBindingLocked} onCancel={() => setDeleteCandidate(null)} onConfirm={deleteSpace} />
      <PasswordManagerDialog
        open={passwordsOpen}
        contextKey={`${snapshot.selectedSpaceId ?? "new-tab"}|${snapshot.navigation?.url ?? ""}`}
        onClose={() => setPasswordsOpen(false)}
      />
      <BrowserLibraryDialog
        section={librarySection}
        selectedSpaceId={snapshot.selectedSpaceId}
        refreshSignal={snapshot.browserLibrary?.revision}
        onSectionChange={setLibrarySection}
        onClose={() => setLibrarySection(null)}
        onRequestPageFocus={() => window.nnDesktop.focusPage()}
      />
      <div ref={setNnModalPortalHost} className="nn-native-panel-portals" data-nn-native-portal-host style={{ "--rail-accent": "#f4d34b" } as CSSProperties} />
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">{announcement}</div>
    </div>
    {welcomeGate}
    </>
  );
}

function LeftRailSection({ title, accent, icon, open, keepMounted = false, onOpen, children }: {
  title: string;
  accent: string;
  icon: ReactNode;
  open: boolean;
  keepMounted?: boolean;
  onOpen: () => void;
  children: ReactNode;
}) {
  return (
    <section className="left-rail-section" data-open={open || undefined} style={{ "--rail-accent": accent } as CSSProperties}>
      <button className="left-rail-header" type="button" aria-expanded={open} onClick={onOpen}>
        <span className="left-rail-icon" aria-hidden="true">{icon}</span>
        <span className="left-rail-title">{title}</span>
        <ChevronDown className="left-rail-chevron" aria-hidden="true" size={18} />
      </button>
      <div className="left-rail-body" data-hidden={!open || undefined} hidden={!open && !keepMounted ? true : undefined}>
        {children}
      </div>
    </section>
  );
}

function AccountDispatcher({ snapshot, pending, accountPreferences, alwaysExpanded = false, onCreateAccount, onDeleteAccount, onOpenAccount, onRefresh, onRosterChange, onHhResumeAutoRaiseChange, onDeepSeekSettingsChange }: {
  snapshot: DesktopSnapshot;
  pending: boolean;
  accountPreferences: AccountAutomationPreferences;
  alwaysExpanded?: boolean;
  onCreateAccount: (kind: AccountSpaceKind) => Promise<boolean>;
  onDeleteAccount: (space: AccountSpace) => void;
  onOpenAccount: (spaceId: string) => Promise<boolean>;
  onRefresh: () => Promise<void>;
  onRosterChange: (roster: OperationalRoster) => Promise<boolean>;
  onHhResumeAutoRaiseChange: (spaceId: string, enabled: boolean) => void;
  onDeepSeekSettingsChange: (spaceId: string, patch: Partial<DeepSeekSettings>) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const totalAccounts = snapshot.spaces.length;
  const checking = snapshot.accountHealth.some((health) => health.status === "checking");
  const selected = new Set([...snapshot.operationalRoster.hhSpaceIds, ...snapshot.operationalRoster.deepseekSpaceIds]);
  const normalizedQuery = query.trim().toLocaleLowerCase("ru");
  const visibleSpaces = normalizedQuery
    ? snapshot.spaces.filter((space) => `${space.label} ${serviceName(space.kind)}`.toLocaleLowerCase("ru").includes(normalizedQuery))
    : snapshot.spaces;
  const currentSpace = snapshot.spaces.find((space) => space.id === snapshot.executionSpaceId) ?? null;
  const selectedReady = snapshot.spaces.filter((space) => selected.has(space.id) && accountHealthFor(snapshot.accountHealth, space.id, space.kind).status === "ready").length;

  const toggleSpace = (space: AccountSpace, enabled: boolean) => {
    const key = space.kind === "hh" ? "hhSpaceIds" : "deepseekSpaceIds";
    const ids = snapshot.operationalRoster[key];
    const next = enabled ? [...ids, space.id] : ids.filter((id) => id !== space.id);
    void onRosterChange({ ...snapshot.operationalRoster, [key]: next });
  };
  const close = () => {
    setExpanded(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  if (alwaysExpanded) {
    return (
      <section className="account-dispatcher" data-variant="rail" aria-label="Подключённые аккаунты">
        <header className="account-dispatcher-heading">
          <div>
            <h2>Подключите свои аккаунты</h2>
            <p>Здесь можно подключить аккаунты сайта с вакансиями и DeepSeek. Нажмите плюс рядом с нужным сервисом.</p>
          </div>
          <div className="account-dispatcher-actions">
            <button type="button" disabled={checking} onClick={() => void onRefresh()}>
              {checking ? <LoaderCircle className="spin" aria-hidden="true" size={16} /> : <RefreshCw aria-hidden="true" size={16} />}
              {checking ? "Проверяем" : "Проверить"}
            </button>
            <button type="button" onClick={() => void onCreateAccount("hh")} disabled={pending}><Plus aria-hidden="true" size={16} /> HH</button>
            <button type="button" onClick={() => void onCreateAccount("deepseek")} disabled={pending}><Plus aria-hidden="true" size={16} /> DeepSeek</button>
          </div>
        </header>
        {totalAccounts > 8 ? (
          <label className="account-dispatcher-search">
            <Search aria-hidden="true" size={16} />
            <span className="visually-hidden">Найти аккаунт</span>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Найти аккаунт" autoComplete="off" />
            {query ? <button type="button" aria-label="Очистить поиск" onClick={() => setQuery("")}><X aria-hidden="true" size={14} /></button> : null}
          </label>
        ) : null}
        <div className="account-dispatcher-list">
          {(["hh", "deepseek"] as const).map((kind) => (
            <AccountDispatcherGroup
              key={kind}
              kind={kind}
              spaces={visibleSpaces.filter((space) => space.kind === kind)}
              health={snapshot.accountHealth}
              selected={selected}
              currentSpaceId={snapshot.executionSpaceId}
              bindingLocked={snapshot.runtimeBindingLocked}
              pending={pending}
              onDelete={onDeleteAccount}
              onOpen={onOpenAccount}
              onToggle={toggleSpace}
              accountPreferences={accountPreferences}
              onHhResumeAutoRaiseChange={onHhResumeAutoRaiseChange}
              onDeepSeekSettingsChange={onDeepSeekSettingsChange}
            />
          ))}
          {normalizedQuery && visibleSpaces.length === 0 ? <p className="account-dispatcher-empty">Ничего не найдено. Проверьте название аккаунта.</p> : null}
        </div>
        <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">{checking ? "Проверяем доступность аккаунтов." : `${selectedReady} из ${selected.size} выбранных аккаунтов готовы.`}</div>
      </section>
    );
  }

  return (
    <section
      className="account-dispatcher"
      aria-label="Рабочий контур аккаунтов"
      data-expanded={expanded || undefined}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !expanded) return;
        event.preventDefault();
        close();
      }}
    >
      <div className="account-dispatcher-rail">
        <div className="account-dispatcher-brand" title="Аккаунты, доступные функциям NN">
          <UsersRound aria-hidden="true" size={16} />
          <span>Рабочий контур</span>
        </div>
        <DispatcherServiceSummary kind="hh" snapshot={snapshot} onOpen={onOpenAccount} />
        <span className="account-dispatcher-divider" aria-hidden="true" />
        <DispatcherServiceSummary kind="deepseek" snapshot={snapshot} onOpen={onOpenAccount} />
        {currentSpace ? (
          <button className="dispatcher-current" type="button" onClick={() => void onOpenAccount(currentSpace.id)} title={`Открыть ${currentSpace.label}`}>
            <span aria-hidden="true" />
            <span>Сейчас: {currentSpace.label}</span>
          </button>
        ) : null}
        <button
          ref={triggerRef}
          className="account-dispatcher-trigger"
          type="button"
          aria-label={expanded ? "Свернуть диспетчер аккаунтов" : "Открыть диспетчер аккаунтов"}
          title={expanded ? "Свернуть диспетчер аккаунтов" : "Открыть диспетчер аккаунтов"}
          aria-expanded={expanded}
          aria-controls="account-dispatcher-panel"
          onClick={() => setExpanded((value) => !value)}
        >
          <span>{selected.size} выбраны · {selectedReady} готовы</span>
          {expanded ? <ChevronUp aria-hidden="true" size={16} /> : <ChevronDown aria-hidden="true" size={16} />}
        </button>
      </div>

      {expanded ? (
        <div id="account-dispatcher-panel" className="account-dispatcher-panel">
          <header className="account-dispatcher-heading">
            <div>
              <h2>Аккаунты для работы</h2>
              <p>Отмеченные и готовые аккаунты попадут в следующий запуск. Текущая сессия сохраняет свой состав.</p>
            </div>
            <div className="account-dispatcher-actions">
              <button type="button" disabled={checking} onClick={() => void onRefresh()}>
                {checking ? <LoaderCircle className="spin" aria-hidden="true" size={16} /> : <RefreshCw aria-hidden="true" size={16} />}
                {checking ? "Проверяем" : "Проверить"}
              </button>
              <button type="button" onClick={() => void onCreateAccount("hh")} disabled={pending}><Plus aria-hidden="true" size={16} /> HH</button>
              <button type="button" onClick={() => void onCreateAccount("deepseek")} disabled={pending}><Plus aria-hidden="true" size={16} /> DeepSeek</button>
              <button className="account-dispatcher-close" type="button" aria-label="Свернуть диспетчер" title="Свернуть" onClick={close}><X aria-hidden="true" size={16} /></button>
            </div>
          </header>
          {totalAccounts > 8 ? (
            <label className="account-dispatcher-search">
              <Search aria-hidden="true" size={16} />
              <span className="visually-hidden">Найти аккаунт</span>
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Найти аккаунт" autoComplete="off" />
              {query ? <button type="button" aria-label="Очистить поиск" onClick={() => setQuery("")}><X aria-hidden="true" size={14} /></button> : null}
            </label>
          ) : null}
          <div className="account-dispatcher-list">
            {(["hh", "deepseek"] as const).map((kind) => (
              <AccountDispatcherGroup
                key={kind}
                kind={kind}
                spaces={visibleSpaces.filter((space) => space.kind === kind)}
                health={snapshot.accountHealth}
                selected={selected}
                currentSpaceId={snapshot.executionSpaceId}
                bindingLocked={snapshot.runtimeBindingLocked}
                pending={pending}
                onDelete={onDeleteAccount}
                onOpen={onOpenAccount}
                onToggle={toggleSpace}
                accountPreferences={accountPreferences}
                onHhResumeAutoRaiseChange={onHhResumeAutoRaiseChange}
                onDeepSeekSettingsChange={onDeepSeekSettingsChange}
              />
            ))}
            {normalizedQuery && visibleSpaces.length === 0 ? <p className="account-dispatcher-empty">Ничего не найдено. Проверьте название аккаунта.</p> : null}
          </div>
        </div>
      ) : null}
      <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">{checking ? "Проверяем доступность аккаунтов." : `${selectedReady} из ${selected.size} выбранных аккаунтов готовы.`}</div>
    </section>
  );
}

function DispatcherServiceSummary({ kind, snapshot, onOpen }: {
  kind: AccountSpaceKind;
  snapshot: DesktopSnapshot;
  onOpen: (spaceId: string) => Promise<boolean>;
}) {
  const ids = kind === "hh" ? snapshot.operationalRoster.hhSpaceIds : snapshot.operationalRoster.deepseekSpaceIds;
  const spaces = ids.flatMap((id) => {
    const space = snapshot.spaces.find((candidate) => candidate.id === id);
    return space ? [space] : [];
  });
  const visible = spaces.slice(0, kind === "hh" ? 1 : 5);
  const hidden = spaces.length - visible.length;
  return (
    <div className="dispatcher-service-summary" data-kind={kind}>
      <span className="dispatcher-service-label">
        {kind === "hh" ? <BriefcaseBusiness aria-hidden="true" size={14} /> : <Bot aria-hidden="true" size={14} />}
        {kind === "hh" ? "HH" : "DeepSeek"}
      </span>
      <div className="dispatcher-chip-list">
        {visible.map((space) => {
          const health = accountHealthFor(snapshot.accountHealth, space.id, space.kind);
          return (
            <button key={space.id} className="dispatcher-account-chip" data-status={health.status} type="button" title={`Открыть ${space.label} · ${accountHealthLabel(health)}`} onClick={() => void onOpen(space.id)}>
              <span className="dispatcher-health-dot" aria-hidden="true" />
              <span>{space.label}</span>
            </button>
          );
        })}
        {!visible.length ? <span className="dispatcher-none">не выбрано</span> : null}
        {hidden > 0 ? <span className="dispatcher-more" title={`Ещё аккаунтов: ${hidden}`}>+{hidden}</span> : null}
      </div>
    </div>
  );
}

function AccountDispatcherGroup({ kind, spaces, health, selected, currentSpaceId, bindingLocked, pending, accountPreferences, onDelete, onOpen, onToggle, onHhResumeAutoRaiseChange, onDeepSeekSettingsChange }: {
  kind: AccountSpaceKind;
  spaces: AccountSpace[];
  health: AccountSpaceHealth[];
  selected: ReadonlySet<string>;
  currentSpaceId: string | null;
  bindingLocked: boolean;
  pending: boolean;
  accountPreferences: AccountAutomationPreferences;
  onDelete: (space: AccountSpace) => void;
  onOpen: (spaceId: string) => Promise<boolean>;
  onToggle: (space: AccountSpace, selected: boolean) => void;
  onHhResumeAutoRaiseChange: (spaceId: string, enabled: boolean) => void;
  onDeepSeekSettingsChange: (spaceId: string, patch: Partial<DeepSeekSettings>) => void;
}) {
  const ready = spaces.filter((space) => accountHealthFor(health, space.id, kind).status === "ready").length;
  return (
    <section className="account-dispatcher-group" aria-labelledby={`account-dispatcher-${kind}`}>
      <header>
        <span className="account-dispatcher-service-icon" data-kind={kind}>{kind === "hh" ? <BriefcaseBusiness aria-hidden="true" size={16} /> : <Bot aria-hidden="true" size={16} />}</span>
        <h3 id={`account-dispatcher-${kind}`}>{kind === "hh" ? "HH" : "DeepSeek"}</h3>
        <span>{ready} готовы · {spaces.length} всего</span>
      </header>
      <div className="account-dispatcher-group-rows">
        {spaces.map((space) => {
          const state = accountHealthFor(health, space.id, kind);
          const checked = selected.has(space.id);
          const selectable = checked || state.status === "ready";
          const deepSeekSettings = deepSeekSettingsForAccount(accountPreferences, space.id);
          return (
            <div className="account-dispatcher-row" key={space.id} data-current={currentSpaceId === space.id || undefined} data-status={state.status}>
              <label title={!selectable ? "Сначала войдите в аккаунт и повторите проверку" : undefined}>
                <input type="checkbox" checked={checked} disabled={pending || !selectable} onChange={(event) => onToggle(space, event.target.checked)} />
                <span className="account-dispatcher-row-name">{space.label}</span>
              </label>
              <span className="account-health-badge" data-status={state.status} data-reason={state.reason} title={accountHealthLabel(state)}>{healthIcon(state.status)} {state.reason === "account_suspended" ? accountHealthLabel(state) : currentSpaceId === space.id ? "Используется" : accountHealthLabel(state)}</span>
              <time dateTime={state.checkedAt ?? undefined}>{healthCheckedAt(state)}</time>
              <button type="button" onClick={() => void onOpen(space.id)} aria-label={`Открыть ${space.label}`} title={`Открыть ${space.label}`}><ExternalLink aria-hidden="true" size={16} /></button>
              <button className="account-dispatcher-delete" type="button" disabled={pending || bindingLocked} onClick={() => onDelete(space)} aria-label={bindingLocked ? `${accountName(space)} закреплён за текущей сессией` : `Удалить ${accountName(space)}`} title={bindingLocked ? ACTIVE_SESSION_DELETE_LOCK_MESSAGE : `Удалить ${accountName(space)}`}><Trash2 aria-hidden="true" size={16} /></button>
              <div className="account-preferences">
                {kind === "hh" ? (
                  <AccountSwitch checked={hhResumeAutoRaiseEnabled(accountPreferences, space.id)} label="Автоподнятие резюме" onChange={(enabled) => onHhResumeAutoRaiseChange(space.id, enabled)} />
                ) : (
                  // Разумные настройки уже стоят по умолчанию: новичку не нужно
                  // знать про Instant/Expert, поэтому ручки живут под «Дополнительно».
                  <details className="account-advanced">
                    <summary>Дополнительно</summary>
                    <div className="account-response-mode" role="group" aria-label={`Режим ответов DeepSeek для ${space.label}`}>
                      <span>Режим ответов</span>
                      <button type="button" aria-pressed={deepSeekSettings.responseMode === "instant"} onClick={() => onDeepSeekSettingsChange(space.id, { responseMode: "instant" })}>Быстрый</button>
                      <button type="button" aria-pressed={deepSeekSettings.responseMode === "expert"} onClick={() => onDeepSeekSettingsChange(space.id, { responseMode: "expert" })}>Вдумчивый</button>
                    </div>
                    <AccountSwitch checked={deepSeekSettings.deepThinkEnabled} label="Глубокое размышление" onChange={(deepThinkEnabled) => onDeepSeekSettingsChange(space.id, { deepThinkEnabled })} />
                    {deepSeekSettings.responseMode === "instant" ? <AccountSwitch checked={deepSeekSettings.searchEnabled} label="Поиск в интернете" onChange={(searchEnabled) => onDeepSeekSettingsChange(space.id, { searchEnabled })} /> : null}
                  </details>
                )}
              </div>
            </div>
          );
        })}
        {!spaces.length ? <p className="account-dispatcher-empty">Аккаунтов пока нет.</p> : null}
      </div>
    </section>
  );
}

function AccountSwitch({ checked, label, onChange }: { checked: boolean; label: string; onChange: (checked: boolean) => void }) {
  return (
    <label className="account-switch">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.currentTarget.checked)} />
      <span className="account-switch-track" aria-hidden="true"><span /></span>
      <span>{label}</span>
    </label>
  );
}

function BrowserBookmarksBar({ bookmarks, bookmarkCount, onOpen, onOpenManager }: {
  bookmarks: BrowserBookmark[];
  bookmarkCount: number;
  onOpen: (url: string) => void;
  onOpenManager: () => void;
}) {
  return (
    <nav className="browser-bookmarks-bar" aria-label="Панель закладок">
      {bookmarks.length ? bookmarks.slice(0, 6).map((bookmark) => (
        <button key={bookmark.id} type="button" title={bookmark.url} onClick={() => onOpen(bookmark.url)}>
          <Star aria-hidden="true" size={14} fill="currentColor" />
          <span>{bookmark.title || bookmarkHost(bookmark.url)}</span>
        </button>
      )) : <span className="browser-bookmarks-empty">Добавьте страницу звёздочкой или нажмите Ctrl+D</span>}
      <button className="browser-bookmarks-manager" type="button" onClick={onOpenManager}>
        {bookmarkCount > 6 ? `Все закладки (${bookmarkCount})` : "Все закладки"}
      </button>
    </nav>
  );
}

function BrowserTabStrip({ snapshot, closing, onSelectSpace, onTabAction }: {
  snapshot: DesktopSnapshot;
  closing: boolean;
  onSelectSpace: (spaceId: string | null) => Promise<boolean>;
  onTabAction: (action: BrowserTabAction, success?: string) => Promise<boolean>;
}) {
  const legacyTabs: BrowserTab[] = snapshot.openSpaceIds.flatMap((spaceId) => {
    const space = snapshot.spaces.find((candidate) => candidate.id === spaceId);
    return space ? [{ id: space.id, spaceId: space.id, title: accountName(space), url: "", isLoading: false, isCrashed: false, isAudioMuted: false, isAudible: false }] : [];
  });
  const tabs = snapshot.tabs ?? legacyTabs;
  const entries: Array<{ id: string; label: string; tab: BrowserTab | null; space: AccountSpace | null }> = [
    ...tabs.map((tab) => ({ id: tab.id, label: tab.title, tab, space: snapshot.spaces.find((space) => space.id === tab.spaceId) ?? null })),
    ...((snapshot.selectedTabId ?? snapshot.selectedSpaceId) === null ? [{ id: "new", label: "Новая вкладка", tab: null, space: null }] : []),
  ];
  const selectedId = snapshot.selectedTabId ?? snapshot.selectedSpaceId ?? "new";
  const focusPage = (completed: boolean) => { if (completed) requestAnimationFrame(() => window.nnDesktop.focusPage()); };
  const focusAddress = (completed: boolean) => {
    if (!completed) return;
    requestAnimationFrame(() => {
      const address = document.querySelector<HTMLInputElement>("#browser-address");
      address?.focus();
      address?.select();
    });
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % entries.length;
    if (event.key === "ArrowLeft") nextIndex = (index - 1 + entries.length) % entries.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = entries.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const next = entries[nextIndex];
    document.getElementById(`tab-${next.id}`)?.focus();
    if (next.tab) void onTabAction({ type: "select", tabId: next.tab.id });
    else void onSelectSpace(null);
  };
  const dropTab = (event: DragEvent, toIndex: number) => {
    event.preventDefault();
    const tabId = event.dataTransfer.getData("application/x-nn-tab");
    if (tabId) void onTabAction({ type: "move", tabId, toIndex }).then(focusPage);
  };
  return (
    <header className="browser-tab-strip">
      <nav className="browser-tabs" aria-label="Открытые вкладки" role="tablist">
        {entries.map((entry, index) => {
          const selected = entry.id === selectedId;
          const executing = entry.tab?.spaceId === snapshot.executionSpaceId;
          const tabState = [
            entry.tab?.isCrashed ? "страница аварийно завершила работу" : null,
            entry.tab?.isLoading ? "загружается" : null,
            executing ? "выполняется в фоне" : null,
            entry.tab?.isAudible ? (entry.tab.isAudioMuted ? "звук выключен" : "воспроизводит звук") : null,
          ].filter(Boolean).join(", ");
          return (
            <div
              className="browser-tab"
              data-selected={selected}
              data-crashed={entry.tab?.isCrashed || undefined}
              draggable={Boolean(entry.tab)}
              key={entry.id}
              role="presentation"
              onDragStart={(event) => { if (entry.tab) event.dataTransfer.setData("application/x-nn-tab", entry.tab.id); }}
              onDragOver={(event) => { if (entry.tab) event.preventDefault(); }}
              onDrop={(event) => dropTab(event, index)}
              onAuxClick={(event) => { if (event.button === 1 && entry.tab) void onTabAction({ type: "close", tabId: entry.tab.id }, "Вкладка закрыта.").then(focusPage); }}
              onContextMenu={(event) => { if (entry.tab) { event.preventDefault(); window.nnDesktop.showTabContextMenu(entry.tab.id); } }}
            >
              <button
                id={`tab-${entry.id}`}
                className="tab-main"
                type="button"
                role="tab"
                aria-selected={selected}
                aria-label={`${entry.label}${tabState ? `, ${tabState}` : ""}`}
                tabIndex={selected ? 0 : -1}
                title={entry.label}
                onClick={() => entry.tab ? void onTabAction({ type: "select", tabId: entry.tab.id }).then(focusPage) : void onSelectSpace(null).then(focusAddress)}
                onKeyDown={(event) => handleKeyDown(event, index)}
              >
                {entry.tab?.isCrashed
                  ? <CircleAlert className="tab-crash" aria-hidden="true" size={16} />
                  : entry.tab?.isLoading
                    ? <span className="tab-throbber" aria-label="Страница загружается" />
                    : entry.tab?.faviconDataUrl
                      ? <img className="tab-favicon" src={entry.tab.faviconDataUrl} alt="" />
                      : entry.space ? <ServiceGlyph kind={entry.space.kind} /> : <Globe2 aria-hidden="true" size={16} />}
                <span className="tab-title">{entry.label}</span>
                {executing ? <span className="execution-dot" aria-label="Выполняется в фоне" /> : null}
                {entry.tab?.isAudible ? (
                  <span className="tab-audio" aria-label={entry.tab.isAudioMuted ? "Звук выключен" : "Вкладка воспроизводит звук"}>
                    {entry.tab.isAudioMuted ? <VolumeX aria-hidden="true" size={14} /> : <Volume2 aria-hidden="true" size={14} />}
                  </span>
                ) : null}
              </button>
              {entry.tab ? (
                <button
                  className="tab-close"
                  type="button"
                  aria-label={`Закрыть вкладку ${entry.label}`}
                  disabled={closing}
                  tabIndex={-1}
                  onClick={() => void onTabAction({ type: "close", tabId: entry.tab!.id }, "Вкладка закрыта. Аккаунт сохранён.").then(focusPage)}
                >
                  <ChromiumIcon name="close" size={14} />
                </button>
              ) : null}
            </div>
          );
        })}
      </nav>
      <button className="new-tab-button" type="button" aria-label="Новая вкладка" onClick={() => void onSelectSpace(null).then(focusAddress)}>
        <Plus aria-hidden="true" size={16} />
      </button>
      <button
        className="tab-search-button"
        type="button"
        aria-label="Поиск по вкладкам"
        title="Поиск по вкладкам"
        disabled={!tabs.length}
        onClick={(event) => window.nnDesktop.showTabSearchMenu(nativeMenuPoint(event.currentTarget))}
      >
        <ChevronDown aria-hidden="true" size={16} />
      </button>
    </header>
  );
}

function BrowserToolbar({ snapshot, selectedSpace, updatePending, bookmarkPending, nnPanelOpen, onNavigate, onNavigateTo, onNewTab, onSelectSpace, onTabAction, onCloseSelected, onToggleNnPanel, onUpdate, onBrowserAction, onToggleBookmark, onOpenFind, onOpenPasswords, onOpenNnSettings, onOpenLibrary }: {
  snapshot: DesktopSnapshot;
  selectedSpace: AccountSpace | null;
  updatePending: boolean;
  bookmarkPending: boolean;
  nnPanelOpen: boolean;
  onNavigate: (action: NavigationAction) => Promise<boolean>;
  onNavigateTo: (value: string) => Promise<boolean>;
  onNewTab: () => Promise<boolean>;
  onSelectSpace: (spaceId: string | null) => Promise<boolean>;
  onTabAction: (action: BrowserTabAction, success?: string) => Promise<boolean>;
  onCloseSelected: () => Promise<boolean>;
  onToggleNnPanel: () => void;
  onUpdate: (action: UpdateAction) => Promise<boolean>;
  onBrowserAction: (action: BrowserAction) => Promise<boolean>;
  onToggleBookmark: () => Promise<boolean>;
  onOpenFind: (direction?: "open" | "next" | "previous") => void;
  onOpenPasswords: () => void;
  onOpenNnSettings: () => void;
  onOpenLibrary: (section: BrowserLibrarySection) => void;
}) {
  const currentUrl = snapshot.navigation?.url ?? "";
  const [address, setAddress] = useState(currentUrl);
  const addressRef = useRef<HTMLInputElement>(null);
  const addressDirtyRef = useRef(false);
  useEffect(() => {
    if (document.activeElement === addressRef.current && addressDirtyRef.current) return;
    addressDirtyRef.current = false;
    setAddress(currentUrl);
  }, [currentUrl, selectedSpace?.id]);
  useEffect(() => window.nnDesktop.onBrowserCommand((command: BrowserCommand) => {
    const focusAddress = () => {
      addressRef.current?.focus();
      addressRef.current?.select();
    };
    const focusSelectedPage = (opened: boolean) => {
      if (opened) window.nnDesktop.focusPage();
    };

    if (command === "focus-address") {
      focusAddress();
      return;
    }
    if (command === "new-tab") {
      void onNewTab().then((opened) => { if (opened) requestAnimationFrame(focusAddress); });
      return;
    }
    if (command === "reopen-tab") {
      void onTabAction({ type: "reopen" }).then(focusSelectedPage);
      return;
    }
    if (command.startsWith("select-tab-") || command === "select-last-tab") {
      const tabs = snapshot.tabs ?? [];
      const index = command === "select-last-tab" ? tabs.length - 1 : Number(command.slice("select-tab-".length)) - 1;
      const tabId = tabs[index]?.id;
      if (tabId) void onTabAction({ type: "select", tabId }).then(focusSelectedPage);
      return;
    }
    if (command === "toggle-fullscreen") {
      void onBrowserAction({ type: "fullscreen" });
      return;
    }
    if (command === "open-tab-search") {
      const trigger = document.querySelector<HTMLButtonElement>(".tab-search-button");
      if (trigger && !trigger.disabled) window.nnDesktop.showTabSearchMenu(nativeMenuPoint(trigger));
      return;
    }
    if (command === "toggle-devtools") {
      if (selectedSpace) void onBrowserAction({ type: "toggle-devtools" });
      return;
    }
    if (command === "open-history" || command === "open-downloads" || command === "open-bookmarks") {
      onOpenLibrary(command === "open-history" ? "history" : command === "open-downloads" ? "downloads" : "bookmarks");
      return;
    }
    if (command === "open-passwords") {
      onOpenPasswords();
      return;
    }
    if (command === "bookmark-page") {
      if (selectedSpace) void onToggleBookmark();
      return;
    }
    if (command === "clear-browsing-data") {
      if (selectedSpace) void onBrowserAction({ type: "clear-data" });
      return;
    }
    if (command === "close-tab") {
      if (selectedSpace) {
        void onCloseSelected().then((closed) => {
          if (!closed) return;
          if (snapshot.openSpaceIds.length > 1) requestAnimationFrame(() => window.nnDesktop.focusPage());
          else requestAnimationFrame(focusAddress);
        });
      } else {
        const lastTabId = snapshot.tabs?.at(-1)?.id;
        if (lastTabId) void onTabAction({ type: "select", tabId: lastTabId }).then(focusSelectedPage);
      }
      return;
    }
    if (command === "next-tab" || command === "previous-tab") {
      const direction = command === "next-tab" ? 1 : -1;
      const tabs = snapshot.tabs ?? [];
      const currentIndex = snapshot.selectedTabId ? tabs.findIndex((tab) => tab.id === snapshot.selectedTabId) : -1;
      const nextIndex = currentIndex < 0
        ? (direction > 0 ? 0 : tabs.length - 1)
        : (currentIndex + direction + tabs.length) % tabs.length;
      const nextTabId = tabs[nextIndex]?.id;
      if (nextTabId) void onTabAction({ type: "select", tabId: nextTabId }).then(focusSelectedPage);
      return;
    }
    if (!selectedSpace) return;
    if (command === "back" || command === "forward" || command === "home" || command === "reload" || command === "force-reload" || command === "stop") void onNavigate(command);
    if (command === "find" || command === "find-next" || command === "find-previous") onOpenFind(command === "find-next" ? "next" : command === "find-previous" ? "previous" : "open");
    if (command === "print") void onBrowserAction({ type: "print" });
    if (command === "save-page") void onBrowserAction({ type: "save-page" });
  }), [onBrowserAction, onCloseSelected, onNavigate, onNewTab, onOpenFind, onOpenLibrary, onOpenPasswords, onSelectSpace, onTabAction, onToggleBookmark, selectedSpace, snapshot.openSpaceIds, snapshot.selectedTabId, snapshot.tabs]);

  const submitAddress = (event: FormEvent) => {
    event.preventDefault();
    void onNavigateTo(address).then((opened) => {
      if (!opened) return;
      addressDirtyRef.current = false;
      window.nnDesktop.focusPage();
    });
  };
  return (
    <div className="browser-toolbar">
      <nav className="navigation-buttons" aria-label="Навигация">
        <HistoryToolbarButton
          label="Назад"
          disabled={!snapshot.navigation?.canGoBack}
          onClick={() => onNavigate("back")}
          onMenu={(point) => window.nnDesktop.showNavigationHistoryMenu("back", point)}
        ><ChromiumIcon name="back" /></HistoryToolbarButton>
        <HistoryToolbarButton
          label="Вперёд"
          disabled={!snapshot.navigation?.canGoForward}
          onClick={() => onNavigate("forward")}
          onMenu={(point) => window.nnDesktop.showNavigationHistoryMenu("forward", point)}
        ><ChromiumIcon name="forward" /></HistoryToolbarButton>
        <ToolbarButton
          label={snapshot.navigation?.isLoading ? "Остановить загрузку" : "Обновить"}
          disabled={!selectedSpace}
          onClick={() => onNavigate(snapshot.navigation?.isLoading ? "stop" : "reload")}
        >
          {snapshot.navigation?.isLoading ? <X aria-hidden="true" size={16} /> : <ChromiumIcon name="reload" />}
        </ToolbarButton>
      </nav>
      <form className="omnibox" onSubmit={submitAddress}>
        <label className="visually-hidden" htmlFor="browser-address">Адрес</label>
        {selectedSpace ? (
          <button
            className="omnibox-site-info"
            type="button"
            aria-label="Сведения и разрешения сайта"
            title="Сведения и разрешения сайта"
            onClick={(event) => window.nnDesktop.showSiteInfoMenu(nativeMenuPoint(event.currentTarget))}
          >
            <ChromiumIcon name="tune" size={20} />
          </button>
        ) : <Search aria-hidden="true" size={16} />}
        <input
          ref={addressRef}
          id="browser-address"
          value={address}
          onChange={(event) => {
            addressDirtyRef.current = true;
            setAddress(event.target.value);
          }}
          onBlur={() => {
            if (!addressDirtyRef.current) return;
            addressDirtyRef.current = false;
            setAddress(currentUrl);
          }}
          placeholder="Введите запрос или адрес"
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          onContextMenu={(event) => {
            event.preventDefault();
            void window.nnDesktop.showOmniboxContextMenu({ x: event.clientX, y: event.clientY }).then((result) => {
              if (!result.ok || !result.value) return;
              addressDirtyRef.current = false;
              setAddress(result.value);
              void onNavigateTo(result.value).then((opened) => {
                if (opened) window.nnDesktop.focusPage();
              });
            });
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && event.altKey && selectedSpace) {
              event.preventDefault();
              const url = normalizeAddress(address);
              if (!url) {
                void onNavigateTo(address);
                return;
              }
              void onTabAction({ type: "new", spaceId: selectedSpace.id, url }).then((opened) => {
                if (opened) {
                  addressDirtyRef.current = false;
                  window.nnDesktop.focusPage();
                }
              });
              return;
            }
            if (event.key !== "Escape" || address === currentUrl) return;
            event.preventDefault();
            addressDirtyRef.current = false;
            setAddress(currentUrl);
            event.currentTarget.select();
          }}
        />
        <button
          className="omnibox-bookmark"
          type="button"
          aria-label={snapshot.browserLibrary?.isCurrentPageBookmarked ? "Удалить страницу из закладок" : "Добавить страницу в закладки"}
          aria-pressed={snapshot.browserLibrary?.isCurrentPageBookmarked ?? false}
          title={`${snapshot.browserLibrary?.isCurrentPageBookmarked ? "Удалить из закладок" : "Добавить в закладки"} (Ctrl+D)`}
          disabled={bookmarkPending || !selectedSpace || !snapshot.navigation?.url}
          onClick={() => void onToggleBookmark()}
        >
          <Star aria-hidden="true" size={16} fill={snapshot.browserLibrary?.isCurrentPageBookmarked ? "currentColor" : "none"} />
        </button>
      </form>
      <div className="browser-actions">
        {selectedSpace && Math.abs((snapshot.navigation?.zoomFactor ?? 1) - 1) > .001 ? (
          <button
            className="toolbar-zoom-reset"
            type="button"
            aria-label={`Масштаб ${Math.round((snapshot.navigation?.zoomFactor ?? 1) * 100)}%. Сбросить`}
            title="Сбросить масштаб"
            onClick={() => void onBrowserAction({ type: "zoom", direction: "reset" })}
          >
            {Math.round((snapshot.navigation?.zoomFactor ?? 1) * 100)}%
          </button>
        ) : null}
        {(snapshot.browserLibrary?.downloadCount ?? snapshot.browserLibrary?.activeDownloads ?? 0) > 0 ? (
          <button
            className="toolbar-downloads"
            type="button"
            aria-label={snapshot.browserLibrary?.activeDownloads ? `Загрузки: активных ${snapshot.browserLibrary.activeDownloads}` : "Загрузки"}
            title="Загрузки (Ctrl+J)"
            onClick={() => onOpenLibrary("downloads")}
          >
            <Download aria-hidden="true" size={16} />
            {snapshot.browserLibrary?.activeDownloads ? <span>{snapshot.browserLibrary.activeDownloads}</span> : null}
          </button>
        ) : null}
        {selectedSpace ? (
          <button className="active-account" type="button" onClick={() => void onNewTab()} aria-label="Открыть аккаунты в новой вкладке" title="Аккаунты">
            <UserRound aria-hidden="true" size={16} />
            <span>Аккаунты</span>
          </button>
        ) : (
          <span className="active-account account-home" aria-label="Список аккаунтов открыт">
            <UserRound aria-hidden="true" size={16} />
            <span>Аккаунты</span>
          </span>
        )}
        <button
          className="nn-panel-toggle"
          type="button"
          aria-label={nnPanelOpen ? "Закрыть NN" : "Открыть NN"}
          aria-pressed={nnPanelOpen}
          title={nnPanelOpen ? "Закрыть NN" : "Открыть NN"}
          onClick={onToggleNnPanel}
        >
          <span aria-hidden="true">NN</span>
        </button>
        {/* Настройки NN — рядом с адресной строкой, а не в узкой панели. */}
        <button
          className="browser-menu-trigger"
          type="button"
          aria-label="Настройки NN"
          title="Настройки NN"
          onClick={onOpenNnSettings}
        >
          <Settings aria-hidden="true" size={19} />
        </button>
        <UpdateControl snapshot={snapshot} disabled={updatePending} onUpdate={onUpdate} />
        <button
          className="browser-menu-trigger"
          type="button"
          aria-label="Настройки и другое"
          title="Настройки и другое"
          onClick={(event) => window.nnDesktop.showBrowserMenu(nativeMenuPoint(event.currentTarget))}
        >
          <EllipsisVertical aria-hidden="true" size={20} />
        </button>
      </div>
    </div>
  );
}

function FindBar({ result, request, onAction, onClose }: {
  result: { activeMatchOrdinal: number; matches: number } | null;
  request: { id: number; direction: "open" | "next" | "previous" };
  onAction: (action: BrowserAction) => Promise<boolean>;
  onClose: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const lastQueryRef = useRef("");
  const [query, setQuery] = useState("");
  const find = (forward: boolean, value = query) => {
    if (!value) {
      lastQueryRef.current = "";
      void onAction({ type: "stop-find" });
      return;
    }
    const beginNewSession = value !== lastQueryRef.current;
    lastQueryRef.current = value;
    void onAction({ type: "find", query: value, forward, findNext: beginNewSession });
  };
  const applyFindRequest = useEffectEvent((direction: "open" | "next" | "previous") => {
    if (direction === "next" && query) find(true);
    else if (direction === "previous" && query) find(false);
    else requestAnimationFrame(() => { inputRef.current?.focus(); inputRef.current?.select(); });
  });
  useEffect(() => {
    applyFindRequest(request.direction);
  }, [request.id, request.direction]);
  const close = () => {
    void onAction({ type: "stop-find" });
    onClose();
  };
  return (
    <form className="browser-find" onSubmit={(event) => { event.preventDefault(); find(true); }} onKeyDown={(event) => { if (event.key === "Escape") close(); }}>
      <label className="visually-hidden" htmlFor="browser-find-input">Найти на странице</label>
      <Search aria-hidden="true" size={16} />
      <input
        ref={inputRef}
        id="browser-find-input"
        autoFocus
        value={query}
        onChange={(event) => {
          const value = event.target.value;
          setQuery(value);
          find(true, value);
        }}
        placeholder="Найти на странице"
      />
      <output>{result ? `${result.activeMatchOrdinal} / ${result.matches}` : "0 / 0"}</output>
      <button type="button" aria-label="Предыдущее совпадение" onClick={() => find(false)}><ChevronUp aria-hidden="true" size={16} /></button>
      <button type="submit" aria-label="Следующее совпадение"><ChevronDown aria-hidden="true" size={16} /></button>
      <button type="button" aria-label="Закрыть поиск" onClick={close}><X aria-hidden="true" size={16} /></button>
    </form>
  );
}

function NativeNnPanel({ commandBarContainer, deepSeekAccounts, deepSeekSettingsBySpaceId, snapshot, inert, modalPortalReady, onboardingMode, settingsRequest, onConnectService, onInspectDeepSeekAccounts, onModalOpenChange, onOpenDeepSeekAccount, onThemeChange }: {
  commandBarContainer: HTMLDivElement | null;
  settingsRequest: number;
  deepSeekAccounts: readonly DeepSeekSpaceInspection[];
  deepSeekSettingsBySpaceId: Readonly<Record<string, DeepSeekSettings>>;
  snapshot: DesktopSnapshot;
  inert: boolean;
  modalPortalReady: boolean;
  onboardingMode: boolean;
  onConnectService: (kind: AccountSpaceKind) => void;
  onInspectDeepSeekAccounts: () => Promise<void>;
  onModalOpenChange: (open: boolean) => void;
  onOpenDeepSeekAccount: (spaceId: string) => void;
  onThemeChange: (source: "system" | "light" | "dark") => Promise<boolean>;
}) {
  return (
    <aside className="nn-native-panel" aria-label="NN: автоотклики и рабочая среда" inert={inert}>
      <div className="nn-native-panel-body">
        {modalPortalReady && commandBarContainer ? (
          <App
            nativeBrowser
            nativeColorScheme={snapshot.theme.dark ? "dark" : "light"}
            nativeCommandBarContainer={commandBarContainer}
            nativeCommandBarInert={inert}
            nativeDeepSeekAccounts={deepSeekAccounts}
            nativeDeepSeekSettingsBySpaceId={deepSeekSettingsBySpaceId}
            nativeHhAccountConnected={snapshot.spaces.some((space) => space.kind === "hh")}
            nativeOnboardingMode={onboardingMode}
            nativeSettingsRequest={settingsRequest}
            nativeThemeSource={snapshot.theme.source}
            nativeWorkspacePath={snapshot.dataStorage.rootPath}
            onNativeConnectService={onConnectService}
            onNativeInspectDeepSeekAccounts={onInspectDeepSeekAccounts}
            onNativeModalOpenChange={onModalOpenChange}
            onNativeOpenDeepSeekAccount={onOpenDeepSeekAccount}
            onNativeThemeChange={(source) => { void onThemeChange(source); }}
          />
        ) : null}
      </div>
    </aside>
  );
}

function UpdateControl({ snapshot, disabled, onUpdate }: { snapshot: DesktopSnapshot; disabled: boolean; onUpdate: (action: UpdateAction) => Promise<boolean> }) {
  const action = snapshot.update.status === "available" ? "download" : snapshot.update.status === "downloaded" ? "install" : "check";
  const enabled = snapshot.update.status === "available" || snapshot.update.status === "downloaded" || snapshot.update.status === "idle" || snapshot.update.status === "error";
  const label = snapshot.update.status === "available"
    ? "Скачать обновление"
    : snapshot.update.status === "downloaded" ? "Перезапустить и обновить" : "Проверить обновления";
  if (!enabled) {
    return null;
  }
  return (
    <button className="update-button" type="button" disabled={disabled} onClick={() => void onUpdate(action)} aria-label={label} title={label}>
      {snapshot.update.status === "available" ? <Download aria-hidden="true" size={16} /> : <RotateCcw aria-hidden="true" size={16} />}
      <span className="update-dot" data-status={snapshot.update.status} aria-hidden="true" />
    </button>
  );
}

function NewTabPage({ snapshot, pending, onOpenService, onCreateAccount, onOpenAccount, onDeleteAccount }: {
  snapshot: DesktopSnapshot;
  pending: boolean;
  onOpenService: (kind: AccountSpaceKind) => Promise<boolean>;
  onCreateAccount: (kind: AccountSpaceKind) => Promise<boolean>;
  onOpenAccount: (space: AccountSpace) => Promise<boolean>;
  onDeleteAccount: (space: AccountSpace) => void;
}) {
  return (
    <section className="new-tab-page" aria-labelledby="new-tab-title">
      <div className="new-tab-content">
        <header className="new-tab-heading">
          <span className="start-mark" aria-hidden="true">NN</span>
          <h1 id="new-tab-title">С чего начнём?</h1>
          <p>Откройте рабочий сайт как в обычном браузере.</p>
        </header>
        <nav className="quick-sites" aria-label="Быстрый доступ">
          <button type="button" disabled={pending} data-kind="hh" onClick={() => void onOpenService("hh")}>
            <ServiceGlyph kind="hh" large />
            <span><strong>hh.ru</strong><small>Вакансии и отклики</small></span>
          </button>
          <button type="button" disabled={pending} data-kind="deepseek" onClick={() => void onOpenService("deepseek")}>
            <ServiceGlyph kind="deepseek" large />
            <span><strong>DeepSeek</strong><small>ИИ-помощник</small></span>
          </button>
        </nav>
        {snapshot.spaces.length > 0 ? (
          <section className="account-manager" aria-labelledby="accounts-title">
            <div className="account-manager-heading">
              <div>
                <h2 id="accounts-title">Ваши аккаунты</h2>
                <p>Откройте нужный вход или добавьте ещё один.</p>
              </div>
              <div className="add-account-actions">
                <button type="button" disabled={pending} onClick={() => void onCreateAccount("hh")}><Plus aria-hidden="true" size={14} /> HH</button>
                <button type="button" disabled={pending} onClick={() => void onCreateAccount("deepseek")}><Plus aria-hidden="true" size={14} /> DeepSeek</button>
              </div>
            </div>
            <ul className="account-list">
              {snapshot.spaces.map((space) => {
                const open = snapshot.openSpaceIds.includes(space.id);
                const bindingLocked = snapshot.runtimeBindingLocked;
                return (
                  <li key={space.id} title={bindingLocked ? ACTIVE_SESSION_DELETE_LOCK_MESSAGE : undefined}>
                    <button className="account-open" type="button" disabled={pending} onClick={() => void onOpenAccount(space)}>
                      <ServiceGlyph kind={space.kind} />
                      <span className="account-copy">
                        <strong>{accountName(space)}</strong>
                        <small>{serviceHost(space.kind)} · {formatRelativeDate(space.lastUsedAt)}</small>
                      </span>
                      {open ? <span className="open-state"><span aria-hidden="true" /> Открыт</span> : null}
                    </button>
                    <button className="delete-account" type="button" disabled={pending || bindingLocked} onClick={() => onDeleteAccount(space)} aria-label={bindingLocked ? `${accountName(space)} закреплён за текущей сессией` : `Удалить ${accountName(space)}`}>
                      <Trash2 aria-hidden="true" size={16} />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : (
          <p className="first-use-hint">Первый раз? Откроется обычная страница входа.</p>
        )}
        <p className="local-session-note"><ShieldCheck aria-hidden="true" size={16} /> Каждый аккаунт хранится отдельно на этом компьютере.</p>
      </div>
    </section>
  );
}

function BrowserSurface({ space, active }: { space: AccountSpace; active: boolean }) {
  const anchorRef = useRef<HTMLDivElement>(null);
  useBrowserViewBounds(anchorRef, space.id, active);
  return <div ref={anchorRef} className="browser-view-anchor" aria-hidden="true" />;
}

// Paths ported from Chromium's BSD-licensed components/vector_icons sources.
// Source: https://chromium.googlesource.com/chromium/src/+/refs/heads/main/components/vector_icons/
const CHROMIUM_ICON_PATHS = {
  back: `M7.82 13l4.9 4.9c.2.2.29.43.28.7-.01.27-.11.5-.31.7-.2.18-.43.28-.7.28a.9.9 0 0 1-.7-.28l-6.6-6.6a.85.85 0 0 1-.21-.32A1.08 1.08 0 0 1 4.43 12c0-.13.02-.26.06-.37a.85.85 0 0 1 .21-.32l6.6-6.6a.93.93 0 0 1 .69-.27.98.98 0 0 1 1.01.99.98.98 0 0 1-.3.71L7.82 11H19c.28 0 .52.1.71.29s.29.43.29.71-.1.52-.29.71A.96.96 0 0 1 19 13Z`,
  forward: `M16.18 13H5a.96.96 0 0 1-.71-.29A.96.96 0 0 1 4 12c0-.28.1-.52.29-.71A.96.96 0 0 1 5 11h11.18l-4.9-4.9a.93.93 0 0 1-.28-.7c.01-.26.11-.5.31-.7.2-.18.43-.28.7-.28.27-.01.5.09.7.28l6.6 6.6a.85.85 0 0 1 .21.32c.04.12.06.24.06.38s-.02.26-.06.38a.85.85 0 0 1-.21.32l-6.6 6.6a.93.93 0 0 1-.69.27.98.98 0 0 1-1.01-.99c0-.27.1-.51.3-.71Z`,
  reload: `M12 20c-2.23 0-4.12-.77-5.68-2.32C4.77 16.13 4 14.23 4 12s.77-4.12 2.32-5.68C7.88 4.77 9.77 4 12 4c1.15 0 2.25.24 3.3.71A7.64 7.64 0 0 1 18 6.75V5c0-.28.1-.52.29-.71A.96.96 0 0 1 19 4c.28 0 .52.1.71.29s.29.43.29.71v5c0 .28-.1.52-.29.71A.96.96 0 0 1 19 11h-5a.96.96 0 0 1-.71-.29A.96.96 0 0 1 13 10c0-.28.1-.52.29-.71A.96.96 0 0 1 14 9h3.2a5.8 5.8 0 0 0-2.19-2.2A5.91 5.91 0 0 0 12 6c-1.67 0-3.08.58-4.25 1.75C6.58 8.92 6 10.33 6 12s.58 3.08 1.75 4.25C8.92 17.42 10.33 18 12 18c1.13 0 2.17-.29 3.11-.86a5.93 5.93 0 0 0 2.19-2.31c.13-.23.32-.39.56-.49.24-.09.49-.09.74-.01a.9.9 0 0 1 .57.53c.12.27.11.52-.03.75a8.09 8.09 0 0 1-2.92 3.2C14.96 19.6 13.55 20 12 20Z`,
  tune: `M9.72 16.79a.73.73 0 0 1-.22-.53v-3.5c0-.21.07-.39.22-.53a.71.71 0 0 1 .53-.21c.21 0 .39.07.54.22a.73.73 0 0 1 .22.54v1h5.25c.21 0 .39.07.54.22.14.14.22.32.22.53s-.07.39-.21.54a.73.73 0 0 1-.53.22H11v1c0 .21-.07.39-.21.54a.71.71 0 0 1-.53.22c-.21 0-.39-.07-.53-.21ZM3.75 15.25c-.21 0-.39-.07-.53-.21A.71.71 0 0 1 3 14.5c0-.21.07-.39.22-.53a.73.73 0 0 1 .54-.22h3.5c.21 0 .39.07.54.22.14.14.22.32.22.53s-.07.39-.21.54a.73.73 0 0 1-.53.22Zm2.47-2.96A.73.73 0 0 1 6 11.75v-1H3.75c-.21 0-.39-.07-.53-.21A.72.72 0 0 1 3 10c0-.21.07-.39.22-.53a.73.73 0 0 1 .54-.22H6v-1c0-.21.07-.39.22-.53a.71.71 0 0 1 .53-.21c.21 0 .39.07.54.22a.73.73 0 0 1 .22.54v3.5c0 .21-.07.39-.21.54a.71.71 0 0 1-.53.22c-.21 0-.39-.07-.53-.21ZM9.75 10.75c-.21 0-.39-.07-.53-.21A.71.71 0 0 1 9 10c0-.21.07-.39.22-.53a.73.73 0 0 1 .54-.22h6.5c.21 0 .39.07.54.22.14.14.22.32.22.53s-.07.39-.21.54a.73.73 0 0 1-.53.22Zm2.47-2.96A.73.73 0 0 1 12 7.25v-3.5c0-.21.07-.39.22-.53A.71.71 0 0 1 12.75 3c.21 0 .39.07.54.22a.73.73 0 0 1 .22.54v1h2.75c.21 0 .39.07.54.22.14.14.22.32.22.53s-.07.39-.21.54a.73.73 0 0 1-.53.22H13.5v1c0 .21-.07.39-.21.54a.71.71 0 0 1-.53.22c-.21 0-.39-.07-.53-.21ZM3.75 6.25c-.21 0-.39-.07-.53-.21A.71.71 0 0 1 3 5.5c0-.21.07-.39.22-.53a.73.73 0 0 1 .54-.22h6.5c.21 0 .39.07.54.22.14.14.22.32.22.53s-.07.39-.21.54a.73.73 0 0 1-.53.22Z`,
  close: `M10 11.06 7.56 13.48a.72.72 0 0 1-.52.23.72.72 0 0 1-.52-.23.72.72 0 0 1-.23-.52c0-.19.07-.37.23-.52L8.94 10 6.52 7.59a.71.71 0 0 1 0-1.04.72.72 0 0 1 .52-.23c.19 0 .37.08.52.23L10 8.96l2.41-2.41a.73.73 0 0 1 .52-.23c.2 0 .37.08.52.23s.23.32.23.52a.73.73 0 0 1-.23.52L11.04 10l2.41 2.44c.15.15.23.33.23.52a.72.72 0 0 1-.23.52.71.71 0 0 1-1.04 0Z`,
} as const;

function ChromiumIcon({ name, size = 20 }: { name: keyof typeof CHROMIUM_ICON_PATHS; size?: number }) {
  const canvas = name === "tune" || name === "close" ? 20 : 24;
  return (
    <svg className="chromium-icon" width={size} height={size} viewBox={`0 0 ${canvas} ${canvas}`} fill="currentColor" aria-hidden="true" focusable="false">
      <path d={CHROMIUM_ICON_PATHS[name]} />
    </svg>
  );
}

function ToolbarButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => Promise<boolean>; children: ReactNode }) {
  return <button type="button" aria-label={label} title={label} disabled={disabled} onClick={() => void onClick()}>{children}</button>;
}

function HistoryToolbarButton({ label, disabled, onClick, onMenu, children }: {
  label: string;
  disabled?: boolean;
  onClick: () => Promise<boolean>;
  onMenu: (point: { x: number; y: number }) => void;
  children: ReactNode;
}) {
  const holdTimerRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);
  const cancelHold = () => {
    if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current);
    holdTimerRef.current = null;
  };
  return (
    <button
      type="button"
      aria-label={label}
      title={`${label}. Удерживайте или нажмите правой кнопкой для истории`}
      disabled={disabled}
      onClick={() => {
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          return;
        }
        void onClick();
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        cancelHold();
        onMenu({ x: event.clientX, y: event.clientY });
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        cancelHold();
        const element = event.currentTarget;
        holdTimerRef.current = window.setTimeout(() => {
          holdTimerRef.current = null;
          suppressClickRef.current = true;
          onMenu(nativeMenuPoint(element));
        }, 450);
      }}
      onPointerUp={cancelHold}
      onPointerCancel={cancelHold}
      onPointerLeave={cancelHold}
    >{children}</button>
  );
}

function nativeMenuPoint(element: HTMLElement): { x: number; y: number } {
  const bounds = element.getBoundingClientRect();
  return { x: Math.max(0, Math.round(bounds.left)), y: Math.max(0, Math.round(bounds.bottom)) };
}

function useBrowserViewBounds(anchorRef: React.RefObject<HTMLDivElement | null>, spaceId: string, active: boolean) {
  useLayoutEffect(() => {
    if (!active) {
      window.nnDesktop.setBrowserBounds({ x: 0, y: 0, width: 0, height: 0 });
      return;
    }
    const element = anchorRef.current;
    if (!element) return;
    let animationFrame = 0;
    const scheduleBounds = () => {
      cancelAnimationFrame(animationFrame);
      animationFrame = requestAnimationFrame(() => {
        const bounds = element.getBoundingClientRect();
        window.nnDesktop.setBrowserBounds({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
      });
    };
    scheduleBounds();
    const observer = new ResizeObserver(scheduleBounds);
    observer.observe(element);
    return () => {
      cancelAnimationFrame(animationFrame);
      observer.disconnect();
    };
  }, [active, anchorRef, spaceId]);
}

function ServiceGlyph({ kind, large = false }: { kind: AccountSpaceKind; large?: boolean }) {
  return (
    <span className="service-glyph" data-kind={kind} data-size={large ? "large" : "normal"} aria-hidden="true">
      {kind === "hh" ? <BriefcaseBusiness size={large ? 22 : 14} /> : <Bot size={large ? 23 : 15} />}
    </span>
  );
}

function CandidateCrmConsentDialog({ open, pending, purpose, mode, crm, deepSeekAccounts, onCancel, onModeChange, onConfirm }: {
  open: boolean;
  pending: boolean;
  purpose: "autopilot" | "summary";
  mode: CandidateCrmAutopilotMode;
  crm: CandidateCrmBackendSnapshot | null;
  deepSeekAccounts: readonly AccountSpace[];
  onCancel: () => void;
  onModeChange: (mode: CandidateCrmAutopilotMode) => void;
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  const queued = (crm?.autopilot.agenda.current ? 1 : 0) + (crm?.autopilot.agenda.next.length ?? 0);
  const needsHelp = crm?.autopilot.agenda.needsHelp.length ?? 0;
  const accountText = deepSeekAccounts.length ? deepSeekAccounts.map(accountName).join(", ") : "аккаунты DeepSeek не выбраны";
  const summaryOnly = purpose === "summary";
  const reviewMode = mode !== "automatic";
  return (
    <dialog
      ref={dialogRef}
      className="crm-consent-dialog"
      aria-labelledby="crm-consent-title"
      aria-describedby="crm-consent-description"
      onCancel={(event) => { event.preventDefault(); if (!pending) onCancel(); }}
    >
      <header>
        <span aria-hidden="true"><ShieldCheck /></span>
        <h2 id="crm-consent-title">Что отправится в DeepSeek</h2>
      </header>
      <p id="crm-consent-description">{summaryOnly
        ? "Браузер отправит краткие данные о поиске в отдельный чат. Чат может остаться в истории DeepSeek."
        : "Браузер отправит данные, нужные для ответа или анкеты. Чаты могут остаться в истории DeepSeek."}</p>
      {!summaryOnly ? <fieldset className="crm-consent-mode" disabled={pending}>
        <legend>Как действовать после подготовки</legend>
        <label data-selected={reviewMode || undefined}>
          <input type="radio" name="crm-autopilot-mode" value="review" checked={reviewMode} onChange={() => onModeChange("review")} />
          <span><strong>С проверкой</strong><small>Браузер готовит текст. Отправляете вы.</small></span>
        </label>
        <label data-selected={!reviewMode || undefined}>
          <input type="radio" name="crm-autopilot-mode" value="automatic" checked={!reviewMode} onChange={() => onModeChange("automatic")} />
          <span><strong>Автоматически</strong><small>Браузер сам делает простые действия. Важные решения — ваши.</small></span>
        </label>
      </fieldset> : null}
      <ul className="crm-consent-categories">{summaryOnly ? <>
        <li><strong>Статусы HH.ru</strong><span>Этапы, сроки и действия.</span></li>
        <li><strong>Вакансии и компании</strong><span>Названия и активность.</span></li>
        <li><strong>Последние сообщения</strong><span>Короткие фрагменты.</span></li>
      </> : <>
        <li><strong>Ваш профиль</strong><span>Подтверждённые факты.</span></li>
        <li><strong>Вакансия</strong><span>Текст и данные компании.</span></li>
        <li><strong>Задача</strong><span>Нужная часть чата или анкеты.</span></li>
      </>}</ul>
      <div className="crm-consent-preview" aria-label="Очередь после запуска">
        <div><strong>{summaryOnly ? crm?.crm.totals.activeOpportunities ?? 0 : queued}</strong><span>{summaryOnly ? "активных вакансий" : "задач в очереди"}</span></div>
        <div><strong>{summaryOnly ? crm?.crm.totals.openActions ?? 0 : needsHelp}</strong><span>{summaryOnly ? "открытых действий" : "нужна ваша помощь"}</span></div>
        <div><strong>{deepSeekAccounts.length}</strong><span>{accountText}</span></div>
      </div>
      <p className="crm-consent-boundary"><ShieldCheck aria-hidden="true" />{summaryOnly ? "Работодателям ничего не отправится." : reviewMode ? "Без вашего клика браузер ничего не отправит работодателю." : "Предложения, условия, даты, согласия и личные данные — только с вашим решением."}</p>
      <footer>
        <button type="button" disabled={pending} onClick={onCancel}>{summaryOnly ? "Не отправлять" : "Отмена"}</button>
        <button type="button" className="crm-consent-confirm" disabled={pending || deepSeekAccounts.length === 0} title={deepSeekAccounts.length ? undefined : "Сначала подключите аккаунт DeepSeek"} onClick={onConfirm}>{pending ? <LoaderCircle className="spin" aria-hidden="true" /> : summaryOnly ? <Sparkles aria-hidden="true" /> : <Play aria-hidden="true" />}{deepSeekAccounts.length === 0 ? "Подключите DeepSeek" : summaryOnly ? "Создать сводку" : reviewMode ? "Включить с проверкой" : "Включить автоматически"}</button>
      </footer>
    </dialog>
  );
}

/*
  Первичная загрузка CRM идёт долго — она открывает каждый чат с работодателем и
  переносит его историю в базу. Без объяснения это выглядит как зависший
  браузер, поэтому один раз показываем, что происходит и сколько ждать.

  Модалка появляется только на первом полном сборе: `initialChatSyncRequired`
  снимается, когда история однажды перенесена, а обычные регулярные обновления
  идут молча и человека не трогают.
*/
function CandidateCrmInitialImportDialog({ collection, onClose }: {
  collection: CandidateCrmBackendSnapshot["collection"] | undefined;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const active = Boolean(collection?.status === "running" && collection.currentRunKind === "full" && collection.initialChatSyncRequired);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (active && !dialog.open) dialog.showModal();
    if (!active && dialog.open) dialog.close();
  }, [active]);
  const progress = collection?.progress;
  return (
    <dialog
      ref={dialogRef}
      className="crm-initial-import-dialog"
      aria-labelledby="crm-initial-import-title"
      aria-describedby="crm-initial-import-description"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
    >
      <Building2 aria-hidden="true" size={20} />
      <h2 id="crm-initial-import-title">Собираем вашу историю откликов</h2>
      <p id="crm-initial-import-description">
        NN открывает переписки и отклики на hh.ru и переносит их в локальную базу — чтобы всё, что происходит
        с вашими вакансиями, было видно в одном месте: кто ответил, где ждут вас, а где ждёте вы.
      </p>
      <p>
        Это разовая работа, и она долгая — обычно около пятнадцати минут. Пока она идёт, браузер занят,
        и работать в нём тяжело. Можно спокойно заняться своими делами: NN закончит сам.
      </p>
      {progress ? (
        <p className="crm-initial-import-progress" aria-live="polite">
          Аккаунт {progress.accountIndex + 1} из {progress.accountCount}
        </p>
      ) : null}
      <div>
        <button type="button" onClick={onClose}>Понятно, свернуть</button>
      </div>
    </dialog>
  );
}

function DeleteAccountDialog({ space, pending, bindingLocked, onCancel, onConfirm }: {
  space: AccountSpace | null;
  pending: boolean;
  bindingLocked: boolean;
  onCancel: () => void;
  onConfirm: (space: AccountSpace) => Promise<void>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (space && !dialog.open) dialog.showModal();
    if (!space && dialog.open) dialog.close();
  }, [space]);
  return (
    <dialog
      ref={dialogRef}
      className="delete-account-dialog"
      aria-labelledby="delete-account-title"
      aria-describedby="delete-account-description"
      onCancel={(event) => { event.preventDefault(); if (!pending) onCancel(); }}
    >
      <Trash2 aria-hidden="true" size={20} />
      <h2 id="delete-account-title">Удалить аккаунт из NN Browser?</h2>
      <p id="delete-account-description">{space ? bindingLocked ? ACTIVE_SESSION_DELETE_LOCK_MESSAGE : space.kind === "hh"
        ? `Удалим «${accountName(space)}»: вход, данные сайта, сохранённые пароли, историю браузера и CRM-записи, собранные через этот профиль HH. Общие сведения о кандидате, архивы сессий, закладки, скачанные и экспортированные файлы и технические журналы останутся.`
        : `Удалим «${accountName(space)}»: вход, данные сайта и аккаунт из ротации DeepSeek. Уже созданные результаты, квитанции, архивы сессий, скачанные и экспортированные файлы и технические журналы останутся.` : ""}</p>
      <div>
        <button type="button" disabled={pending} onClick={onCancel}>Отмена</button>
        <button type="button" className="danger-action" disabled={pending || !space} aria-disabled={bindingLocked || undefined} aria-describedby="delete-account-description" title={bindingLocked ? ACTIVE_SESSION_DELETE_LOCK_MESSAGE : undefined} onClick={() => { if (space && !bindingLocked) void onConfirm(space); }}>
          {pending ? "Удаляем…" : "Удалить с этого компьютера"}
        </button>
      </div>
    </dialog>
  );
}

function PasswordManagerDialog({ open, contextKey, onClose }: {
  open: boolean;
  contextKey: string;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const [snapshot, setSnapshot] = useState<PasswordVaultSnapshot | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [pendingType, setPendingType] = useState<PasswordVaultAction["type"] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const pending = pendingType !== null;

  const close = () => {
    const opener = openerRef.current;
    openerRef.current = null;
    setPassword("");
    setPasswordVisible(false);
    setMessage(null);
    onClose();
    if (opener?.isConnected) requestAnimationFrame(() => opener.focus());
  };

  const run = async (action: PasswordVaultAction): Promise<PasswordVaultSnapshot | null> => {
    if (pendingRef.current) return null;
    pendingRef.current = true;
    setPendingType(action.type);
    setMessage(null);
    try {
      const result = await window.nnDesktop.managePasswords(action);
      if (!result.ok) {
        setMessage(result.error.message);
        return null;
      }
      setSnapshot(result.value);
      return result.value;
    } catch {
      setMessage(CONNECTION_ERROR);
      return null;
    } finally {
      pendingRef.current = false;
      setPendingType(null);
    }
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      const activeElement = document.activeElement;
      openerRef.current = activeElement instanceof HTMLElement && activeElement !== document.body ? activeElement : null;
      dialog.show();
      usernameRef.current?.focus();
    }
    if (!open && dialog.open) dialog.close();
    if (!open) return;
    let alive = true;
    setSnapshot(null);
    setUsername("");
    setPassword("");
    setPasswordVisible(false);
    setMessage(null);
    pendingRef.current = true;
    setPendingType("list");
    void window.nnDesktop.managePasswords({ type: "list" })
      .then((result) => {
        if (!alive) return;
        if (result.ok) setSnapshot(result.value);
        else setMessage(result.error.message);
      })
      .catch(() => { if (alive) setMessage(CONNECTION_ERROR); })
      .finally(() => {
        if (!alive) return;
        pendingRef.current = false;
        setPendingType(null);
      });
    return () => {
      alive = false;
      pendingRef.current = false;
    };
  }, [open, contextKey]);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = await run({ type: "save", username, password });
    if (!next) return;
    setUsername("");
    setPassword("");
    setPasswordVisible(false);
    setMessage("Пароль сохранён на этом компьютере.");
  };

  const fill = async (credentialId: string) => {
    if (await run({ type: "fill", credentialId })) close();
  };

  const remove = async (credentialId: string) => {
    const next = await run({ type: "delete", credentialId });
    if (next) setMessage("Сохранённый пароль удалён.");
  };

  const unavailable = snapshot?.available === false;
  const noPage = snapshot?.origin === null;
  return (
    <dialog
      ref={dialogRef}
      className="password-manager-dialog"
      aria-labelledby="password-manager-title"
      aria-describedby="password-manager-security"
      onCancel={(event) => { event.preventDefault(); if (!pending) close(); }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || pending) return;
        event.preventDefault();
        close();
      }}
    >
      <header>
        <span className="password-manager-icon" aria-hidden="true"><KeyRound size={20} /></span>
        <div>
          <h2 id="password-manager-title">Пароли</h2>
          <p>{snapshot?.origin ?? "Откройте страницу входа"}</p>
        </div>
        <button type="button" aria-label="Закрыть пароли" disabled={pending} onClick={close}><X aria-hidden="true" size={20} /></button>
      </header>

      <div className="password-manager-content">
        <p id="password-manager-security" className="password-manager-security"><ShieldCheck aria-hidden="true" size={16} />Пароли зашифрованы системной защитой Windows и остаются на этом компьютере.</p>
        {unavailable ? <p className="password-manager-notice" role="alert">Системное шифрование сейчас недоступно. Перезапустите NN Browser после входа в Windows.</p> : null}
        {noPage ? <p className="password-manager-notice">Откройте обычную страницу http:// или https:// в аккаунте, чтобы сохранить пароль.</p> : null}

        <form className="password-manager-form" onSubmit={save}>
          <label htmlFor="password-manager-username">Логин</label>
          <input
            ref={usernameRef}
            id="password-manager-username"
            name="username"
            autoComplete="username"
            disabled={pending || unavailable || noPage}
            maxLength={512}
            required
            spellCheck={false}
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
          <label htmlFor="password-manager-password">Пароль</label>
          <div className="password-manager-password-field">
            <input
              id="password-manager-password"
              name="password"
              type={passwordVisible ? "text" : "password"}
              autoComplete="current-password"
              disabled={pending || unavailable || noPage}
              maxLength={4096}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <button
              type="button"
              aria-label={passwordVisible ? "Скрыть вводимый пароль" : "Показать вводимый пароль"}
              aria-pressed={passwordVisible}
              disabled={pending || unavailable || noPage}
              onClick={() => setPasswordVisible((visible) => !visible)}
            >
              {passwordVisible ? <EyeOff aria-hidden="true" size={16} /> : <Eye aria-hidden="true" size={16} />}
            </button>
          </div>
          <button className="password-manager-save" type="submit" disabled={pending || unavailable || noPage || !username.trim() || !password}>
            {pendingType === "save" ? "Сохраняем…" : "Сохранить для этой страницы"}
          </button>
        </form>

        <section className="saved-credentials" aria-labelledby="saved-credentials-title">
          <h3 id="saved-credentials-title">Сохранённые логины</h3>
          {snapshot === null ? <p>Загружаем…</p> : snapshot.credentials.length ? (
            <ul>
              {snapshot.credentials.map((credential) => (
                <li key={credential.id}>
                  <div><strong>{credential.username}</strong><small>Обновлён {formatCredentialDate(credential.updatedAt)}</small></div>
                  <button type="button" disabled={pending} onClick={() => void fill(credential.id)}>Заполнить</button>
                  <button className="password-manager-delete" type="button" aria-label={`Удалить пароль для ${credential.username}`} disabled={pending} onClick={() => void remove(credential.id)}><Trash2 aria-hidden="true" size={16} /></button>
                </li>
              ))}
            </ul>
          ) : <p>Для этой страницы и этого аккаунта паролей пока нет.</p>}
        </section>
        {message ? <p className="password-manager-message" aria-live="polite">{message}</p> : null}
      </div>
    </dialog>
  );
}

function LoadingShell({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  return (
    <main className="loading-shell">
      <span className="start-mark" aria-hidden="true">NN</span>
      <h1>NN Browser</h1>
      <p>{error ?? "Открываем браузер…"}</p>
      {error ? <button type="button" onClick={onRetry}>Повторить</button> : null}
    </main>
  );
}

function accountHealthFor(health: readonly AccountSpaceHealth[], spaceId: string, kind: AccountSpaceKind): AccountSpaceHealth {
  return health.find((entry) => entry.spaceId === spaceId) ?? { spaceId, kind, status: "unknown", checkedAt: null };
}

function accountHealthLabel(health: AccountSpaceHealth): string {
  const status = health.status;
  if (status === "cooldown" && health.reason === "account_suspended") {
    const retryAt = health.retryAt ? new Date(health.retryAt) : null;
    if (retryAt && Number.isFinite(retryAt.getTime())) return `Недоступен до ${new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(retryAt)}`;
    return "Аккаунт временно приостановлен";
  }
  if (status === "ready") return "Готов";
  if (status === "busy") return "Занят";
  if (status === "login_required") return "Нужен вход";
  if (status === "attention_required") return "Нужно внимание";
  if (status === "unavailable") return "Недоступен";
  if (status === "cooldown") return "Временно на паузе";
  if (status === "stale") return "Проверка устарела";
  if (status === "checking") return "Проверяем";
  return "Не проверен";
}

function healthIcon(status: AccountSpaceHealth["status"]): ReactNode {
  if (status === "ready") return <CircleCheck aria-hidden="true" size={14} />;
  if (status === "checking") return <LoaderCircle className="spin" aria-hidden="true" size={14} />;
  if (status === "login_required" || status === "attention_required" || status === "unavailable" || status === "cooldown") return <CircleAlert aria-hidden="true" size={14} />;
  return null;
}

function healthCheckedAt(health: AccountSpaceHealth): string {
  if (health.status === "checking") return "Проверяем сейчас";
  if (!health.checkedAt) return "Ещё не проверялся";
  const checkedAt = new Date(health.checkedAt);
  if (!Number.isFinite(checkedAt.getTime())) return "Время проверки неизвестно";
  return `Проверен ${new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit" }).format(checkedAt)}`;
}

function deepSeekAccountsForApp(snapshot: DesktopSnapshot): DeepSeekSpaceInspection[] {
  return snapshot.spaces.filter((space) => space.kind === "deepseek").map((space) => {
    const health = accountHealthFor(snapshot.accountHealth, space.id, "deepseek");
    if (health.status === "ready") return { spaceId: space.id, label: space.label, status: "ready" };
    if (health.status === "busy") return { spaceId: space.id, label: space.label, status: "busy", reason: "generation_in_progress" };
    if (health.status === "login_required") return { spaceId: space.id, label: space.label, status: "login_required", reason: "login_required" };
    if (health.status === "cooldown") return { spaceId: space.id, label: space.label, status: "cooldown", reason: health.reason === "account_suspended" ? "account_suspended" : health.reason === "technical_error" ? "technical_error" : health.reason === "fresh_chat_unavailable" ? "fresh_chat_unavailable" : "provider_blocker", retryAt: health.retryAt, lastReadyAt: health.lastReadyAt };
    if (health.status === "unknown" || health.status === "checking") return { spaceId: space.id, label: space.label, status: "loading", reason: "page_loading" };
    return { spaceId: space.id, label: space.label, status: "unavailable", reason: health.reason === "wrong_origin" ? "wrong_origin" : health.reason === "composer_missing" ? "composer_missing" : "probe_failed" };
  });
}

function normalizeAddress(value: string): string | null {
  return resolveOmniboxInput(value);
}

function formatCredentialDate(value: string): string {
  return new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", year: "numeric" }).format(new Date(value));
}

function kindForAddress(value: string): AccountSpaceKind | null {
  const hostname = new URL(value).hostname.toLowerCase();
  if (hostname === "hh.ru" || hostname.endsWith(".hh.ru")) return "hh";
  if (hostname === "chat.deepseek.com") return "deepseek";
  return null;
}

function mostRecent(spaces: AccountSpace[]): AccountSpace | undefined {
  return [...spaces].sort((left, right) => Date.parse(right.lastUsedAt) - Date.parse(left.lastUsedAt))[0];
}

function accountName(space: AccountSpace): string {
  const legacy = /^(HH|DeepSeek) Space (\d+)$/u.exec(space.label);
  return legacy ? `${legacy[1]} (аккаунт ${legacy[2]})` : space.label;
}

function serviceName(kind: AccountSpaceKind): string {
  return kind === "hh" ? "HH" : "DeepSeek";
}

function serviceHost(kind: AccountSpaceKind): string {
  return kind === "hh" ? "hh.ru" : "chat.deepseek.com";
}

function bookmarkHost(value: string): string {
  try {
    return new URL(value).hostname;
  } catch {
    return value;
  }
}

function formatRelativeDate(value: string): string {
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds)) return "недавно";
  const days = Math.floor((Date.now() - milliseconds) / 86_400_000);
  if (days <= 0) return "сегодня";
  if (days === 1) return "вчера";
  return `${days} дн. назад`;
}
