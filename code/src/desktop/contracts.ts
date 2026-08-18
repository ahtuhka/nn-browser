import type { CandidateCrmBackendSnapshot, CandidateCrmCompanyActivityPage, CandidateCrmCompanyActivityQuery, CandidateCrmCompanyEvaluationPage, CandidateCrmCompanyEvaluationPageQuery, CandidateCrmConversationDetail, CandidateCrmVacancyEvaluationPage, CandidateCrmVacancyEvaluationPageQuery } from "../domain/candidate-crm/CandidateCrmSnapshot";
import type { CandidateCrmFunnelStagePage, CandidateCrmFunnelStageQuery, CandidateCrmOpportunityStageEvidenceMutationInput, CandidateCrmResumeViewTimelinePage, CandidateCrmResumeViewTimelineQuery, CandidateCrmSituationAnalytics, CandidateCrmSituationQuery, CandidateCrmSituationTimeline, CandidateCrmSituationTimelineQuery } from "../domain/candidate-crm/CandidateCrmSituationAnalytics";
import type { DesktopUserSettingsDocument, DesktopUserSettingsUpdate } from "./userSettings";
import type {
  FitContractCompilation,
  FitContractCompileInput,
  FitContractConfirmInput,
  FitContractRevision,
} from "../domain/fit-contract/FitContract";
export type {
  FitContractCompilation,
  FitContractCompileInput,
  FitContractConfirmInput,
  FitContractRevision,
} from "../domain/fit-contract/FitContract";
export type { CandidateCrmFunnelStagePage, CandidateCrmFunnelStageQuery, CandidateCrmOpportunityStageEvidenceMutationInput, CandidateCrmResumeViewTimelinePage, CandidateCrmResumeViewTimelineQuery, CandidateCrmSituationAnalytics, CandidateCrmSituationQuery, CandidateCrmSituationTimeline, CandidateCrmSituationTimelineQuery } from "../domain/candidate-crm/CandidateCrmSituationAnalytics";
export type { CandidateCrmReplyResolutionAction } from "../domain/candidate-crm/CandidateCrmSnapshot";
export type { CandidateCrmCompanyActivityPage, CandidateCrmCompanyActivityQuery, CandidateCrmCompanyEvaluationPage, CandidateCrmCompanyEvaluationPageQuery, CandidateCrmVacancyEvaluationPage, CandidateCrmVacancyEvaluationPageQuery } from "../domain/candidate-crm/CandidateCrmSnapshot";

export const ACCOUNT_SPACE_KINDS = ["hh", "deepseek"] as const;

export type AccountSpaceKind = (typeof ACCOUNT_SPACE_KINDS)[number];

export type AccountSpace = {
  id: string;
  kind: AccountSpaceKind;
  label: string;
  createdAt: string;
  lastUsedAt: string;
};

export type RuntimeSpaceBindings = {
  hhSpaceId: string | null;
  deepseekSpaceId: string | null;
};

export type OperationalRoster = {
  hhSpaceIds: string[];
  deepseekSpaceIds: string[];
};

export const CANDIDATE_CRM_AUTOPILOT_DATA_CATEGORIES = ["candidate_profile", "vacancy_and_company", "conversation_and_questionnaire"] as const;
export type CandidateCrmAutopilotDataCategory = (typeof CANDIDATE_CRM_AUTOPILOT_DATA_CATEGORIES)[number];
export type CandidateCrmAutopilotConsent = {
  schemaVersion: 1;
  confirmed: true;
  dataCategories: readonly CandidateCrmAutopilotDataCategory[];
};
export type CandidateCrmAutopilotMode = "off" | "review" | "automatic";
export type CandidateCrmAutopilotControlCommand =
  | { action: "pause" | "resume" }
  | { action: "set_mode"; mode: "off" }
  | { action: "set_mode"; mode: "review" | "automatic"; consent: CandidateCrmAutopilotConsent };
export type CandidateCrmAutopilotControlInput =
  | CandidateCrmAutopilotControlCommand
  | { enabled: false }
  | { enabled: true; consent: CandidateCrmAutopilotConsent };
export type CandidateCrmReplyResolutionInput =
  | { taskId: string; action: "recheck" | "dismiss" }
  | { taskId: string; action: "approve"; actionHash: `sha256:${string}` };
export type CandidateCrmSummaryRefreshInput =
  | { useStoredConsent: true }
  | { consent: CandidateCrmAutopilotConsent };

export type DeepSeekAccountHealth = {
  state: "ready" | "login_required" | "cooldown";
  reason?: string;
  changedAt: string;
  retryAt?: string;
  lastReadyAt?: string;
};

// Подтверждённая личность HH-аккаунта. Сайт иногда перестаёт отдавать часть
// полей, из которых считается ключ; тогда прежний ключ переиспользуется, но
// только если это тот же самый аккаунт — совпадение проверяется по отпечатку
// его номера. Самих значений здесь нет, только хэши.
export type HhAccountSubject = {
  subjectKey: string;
  accountFingerprint: string;
  confirmedAt: string;
};

export type AccountSpaceRegistryDocument = {
  schemaVersion: 1 | 2;
  spaces: AccountSpace[];
  runtimeBindings: RuntimeSpaceBindings;
  operationalRoster?: OperationalRoster;
  deepSeekHealthBySpaceId?: Record<string, DeepSeekAccountHealth>;
  hhSubjectBySpaceId?: Record<string, HhAccountSubject>;
};

export type CurrentAccountSpaceRegistryDocument = AccountSpaceRegistryDocument & {
  schemaVersion: 2;
  operationalRoster: OperationalRoster;
  deepSeekHealthBySpaceId: Record<string, DeepSeekAccountHealth>;
  hhSubjectBySpaceId: Record<string, HhAccountSubject>;
};

export type SpaceFocusState = RuntimeSpaceBindings & {
  selectedSpaceId: string | null;
  executionSpaceId: string | null;
};

export type BrowserBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type BrowserPopupPoint = Pick<BrowserBounds, "x" | "y">;

export type NavigationAction = "back" | "forward" | "reload" | "force-reload" | "stop" | "retry" | "home";

export type BrowserCommand =
  | "focus-address"
  | "new-tab"
  | "close-tab"
  | "next-tab"
  | "previous-tab"
  | "reopen-tab"
  | "select-tab-1"
  | "select-tab-2"
  | "select-tab-3"
  | "select-tab-4"
  | "select-tab-5"
  | "select-tab-6"
  | "select-tab-7"
  | "select-tab-8"
  | "select-last-tab"
  | "back"
  | "forward"
  | "home"
  | "reload"
  | "force-reload"
  | "stop"
  | "find"
  | "find-next"
  | "find-previous"
  | "print"
  | "save-page"
  | "bookmark-page"
  | "open-history"
  | "open-downloads"
  | "open-bookmarks"
  | "open-passwords"
  /* Настройки NN живут в бургер-меню браузера рядом с темой, а не отдельной
     кнопкой в узкой панели. */
  | "open-nn-settings"
  | "open-tab-search"
  | "toggle-bookmarks-bar"
  | "clear-browsing-data"
  | "toggle-devtools"
  | "toggle-fullscreen";

export type BrowserThemeSource = "system" | "light" | "dark";
// Материал окна, который рисует операционная система под содержимым. "none" —
// система его не поддерживает, поверхности остаются сплошными.
export type DesktopWindowBackdrop = "mica" | "none";

export type BrowserAction =
  | { type: "zoom"; direction: "in" | "out" | "reset" }
  | { type: "find"; query: string; forward: boolean; findNext: boolean }
  | { type: "stop-find" }
  | { type: "history"; index: number }
  | { type: "print" }
  | { type: "save-page" }
  | { type: "screenshot" }
  | { type: "fullscreen" }
  | { type: "toggle-devtools" }
  | { type: "open-downloads" }
  | { type: "clear-data" }
  | { type: "theme"; source: BrowserThemeSource };

export type BrowserHistoryEntry = {
  index: number;
  title: string;
  url: string;
  current: boolean;
};

export type BrowserTab = {
  id: string;
  spaceId: string;
  title: string;
  url: string;
  faviconDataUrl?: string;
  isLoading: boolean;
  isCrashed: boolean;
  isAudioMuted: boolean;
  isAudible: boolean;
};

export type BrowserTabAction =
  | { type: "select" | "close" | "reload" | "duplicate" | "toggle-muted" | "close-other" | "close-right"; tabId: string }
  | { type: "select-contents"; webContentsId: number }
  | { type: "new"; spaceId: string; url?: string; background?: boolean }
  | { type: "move"; tabId: string; toIndex: number }
  | { type: "reopen" };

export type BrowserBookmark = {
  id: string;
  url: string;
  title: string;
  createdAt: string;
  updatedAt: string;
};

export type BrowserHistoryVisit = {
  id: string;
  spaceId: string;
  url: string;
  title: string;
  visitedAt: string;
};

export type BrowserDownloadRecord = {
  id: string;
  spaceId: string;
  url: string;
  filename: string;
  state: "progressing" | "completed" | "cancelled" | "interrupted";
  receivedBytes: number;
  totalBytes: number;
  isPaused?: boolean;
  startedAt: string;
  finishedAt?: string;
  filePath?: string;
};

export type BrowserLibrarySection = "history" | "bookmarks" | "downloads";

type BrowserLibraryPageBase = {
  total: number;
  offset: number;
  limit: number;
  nextOffset: number | null;
  revision: number;
};

export type BrowserLibraryPage =
  | BrowserLibraryPageBase & { section: "history"; items: BrowserHistoryVisit[] }
  | BrowserLibraryPageBase & { section: "bookmarks"; items: BrowserBookmark[] }
  | BrowserLibraryPageBase & { section: "downloads"; items: BrowserDownloadRecord[] };

export type BrowserLibraryResult = {
  revision: number;
  page: BrowserLibraryPage | null;
  bookmarkChange: { url: string; bookmarked: boolean; bookmark: BrowserBookmark | null } | null;
  bookmarkSummary: { preview: BrowserBookmark[]; count: number } | null;
};

export type BrowserLibraryAction =
  | { type: "list"; section: BrowserLibrarySection; query: string; offset: number; limit: number }
  | { type: "toggle-bookmark" | "clear-history" }
  | { type: "remove-history"; visitId: string }
  | { type: "remove-bookmark"; bookmarkId: string }
  | { type: "download"; downloadId: string; action: "pause" | "resume" | "cancel" }
  | { type: "open-download" | "show-download" | "remove-download"; downloadId: string };

export type SavedCredential = {
  id: string;
  origin: string;
  username: string;
  createdAt: string;
  updatedAt: string;
};

export type PasswordVaultSnapshot = {
  available: boolean;
  origin: string | null;
  credentials: SavedCredential[];
};

export type PasswordVaultAction =
  | { type: "list" }
  | { type: "save"; username: string; password: string }
  | { type: "fill"; credentialId: string }
  | { type: "delete"; credentialId: string };

export type DesktopUpdateState =
  | { status: "development" | "not_configured" | "idle" | "checking"; message: string }
  | { status: "available" | "downloading" | "downloaded"; message: string; version: string }
  | { status: "error"; message: string };

export type DesktopNavigationState = {
  canGoBack: boolean;
  canGoForward: boolean;
  isLoading: boolean;
  title: string;
  url: string;
  zoomFactor: number;
  history: BrowserHistoryEntry[];
  find: { activeMatchOrdinal: number; matches: number } | null;
  failure?:
    | { kind: "load-failed"; retryable: true; errorCode: number; errorDescription: string; origin: string | null }
    | { kind: "renderer-gone"; retryable: boolean; reason: string; exitCode: number };
};

export type BrowserExecutionActivity = {
  tabId: string;
  spaceId: string;
  target: "hh" | "deepseek" | "google_forms";
  workItemId: string;
  sessionId: string;
  commandId: string;
  url: string;
  startedAt: string;
};

export type DesktopSnapshot = {
  spaces: AccountSpace[];
  operationalRoster: OperationalRoster;
  accountHealth: AccountSpaceHealth[];
  selectedSpaceId: string | null;
  executionSpaceId: string | null;
  execution?: BrowserExecutionActivity | null;
  runtimeBindings: RuntimeSpaceBindings;
  runtimeBindingLocked: boolean;
  openSpaceIds: string[];
  residentSpaceIds: string[];
  tabs?: BrowserTab[];
  selectedTabId?: string | null;
  recentlyClosedTabs?: number;
  browserLibrary?: { isCurrentPageBookmarked: boolean; activeDownloads: number; bookmarkPreview: BrowserBookmark[]; bookmarkCount: number; downloadCount: number; revision: number };
  navigation: DesktopNavigationState | null;
  theme: { source: BrowserThemeSource; dark: boolean };
  window?: { fullscreen: boolean; backdrop: DesktopWindowBackdrop };
  update: DesktopUpdateState;
  dataStorage: {
    rootPath: string;
  };
  versions: {
    app: string;
    electron: string;
    chromium: string;
  };
};

export type DesktopErrorCode =
  | "invalid_input"
  | "account_not_ready"
  | "candidate_crm_auto_apply_active"
  | "candidate_crm_summary_consent_required"
  | "candidate_crm_summary_collection_active"
  | "candidate_crm_summary_autopilot_active"
  | "space_not_found"
  | "busy"
  | "runtime_binding_locked"
  | "navigation_blocked"
  | "credential_unavailable"
  | "download_unavailable"
  | "update_unavailable"
  | "internal_error";

export type DesktopResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: { code: DesktopErrorCode; message: string } };

export type CreateAccountSpaceInput = {
  kind: AccountSpaceKind;
  label?: string;
};

export type RuntimeBindingInput = {
  kind: AccountSpaceKind;
  spaceId: string | null;
};

export type OperationalRosterInput = OperationalRoster;

export type AccountSpaceHealthStatus = "unknown" | "checking" | "ready" | "busy" | "login_required" | "cooldown" | "attention_required" | "unavailable" | "stale";

export type AccountSpaceHealth = {
  spaceId: string;
  kind: AccountSpaceKind;
  status: AccountSpaceHealthStatus;
  reason?: string;
  checkedAt: string | null;
  retryAt?: string;
  lastReadyAt?: string;
};

export type DeepSeekSpaceInspection = {
  spaceId: string;
  label: string;
  status: "ready" | "login_required" | "cooldown" | "busy" | "loading" | "unavailable";
  reason?: "composer_missing" | "generation_in_progress" | "login_required" | "account_suspended" | "provider_blocker" | "technical_error" | "fresh_chat_unavailable" | "page_loading" | "probe_failed" | "wrong_origin";
  retryAt?: string;
  lastReadyAt?: string;
};

export type UpdateAction = "check" | "download" | "install";

export type CandidateCrmExportKind = "personal_archive" | "support_bundle";
export type CandidateCrmExportResult = { canceled: boolean; fileName: string | null };

export type CandidateCrmCompanyRef = { accountSpaceId: string; employerId: string };
export type CandidateCrmCompanyWatchInput = CandidateCrmCompanyRef & { enabled: boolean };
export type CandidateCrmCompanyResearchInput = CandidateCrmCompanyRef & { consent: CandidateCrmAutopilotConsent };
export type CandidateCrmCompanyRepresentativeMutationInput = CandidateCrmCompanyRef & (
  | { action: "upsert"; representativeId?: string; name: string; role: string; contacts: string }
  | { action: "delete"; representativeId: string }
);

export type DesktopApi = {
  getSnapshot(): Promise<DesktopResult<DesktopSnapshot>>;
  createSpace(input: CreateAccountSpaceInput): Promise<DesktopResult<DesktopSnapshot>>;
  deleteSpace(spaceId: string): Promise<DesktopResult<DesktopSnapshot>>;
  closeSpace(spaceId: string): Promise<DesktopResult<DesktopSnapshot>>;
  selectSpace(spaceId: string | null): Promise<DesktopResult<DesktopSnapshot>>;
  manageTabs(action: BrowserTabAction): Promise<DesktopResult<DesktopSnapshot>>;
  inspectAccountSpaces(): Promise<DesktopResult<AccountSpaceHealth[]>>;
  inspectDeepSeekSpaces(): Promise<DesktopResult<DeepSeekSpaceInspection[]>>;
  getCandidateCrmSnapshot(): Promise<DesktopResult<CandidateCrmBackendSnapshot>>;
  getCandidateCrmSituation(input: CandidateCrmSituationQuery): Promise<DesktopResult<CandidateCrmSituationAnalytics>>;
  getCandidateCrmResumeViewTimeline(input: CandidateCrmResumeViewTimelineQuery): Promise<DesktopResult<CandidateCrmResumeViewTimelinePage>>;
  getCandidateCrmSituationTimeline(input: CandidateCrmSituationTimelineQuery): Promise<DesktopResult<CandidateCrmSituationTimeline>>;
  getCandidateCrmFunnelStage(input: CandidateCrmFunnelStageQuery): Promise<DesktopResult<CandidateCrmFunnelStagePage>>;
  getCandidateCrmVacancyEvaluationPage(input: CandidateCrmVacancyEvaluationPageQuery): Promise<DesktopResult<CandidateCrmVacancyEvaluationPage>>;
  getCandidateCrmCompanyEvaluationPage(input: CandidateCrmCompanyEvaluationPageQuery): Promise<DesktopResult<CandidateCrmCompanyEvaluationPage>>;
  getCandidateCrmCompanyActivity(input: CandidateCrmCompanyActivityQuery): Promise<DesktopResult<CandidateCrmCompanyActivityPage>>;
  retryCandidateCrmSituationAnalysis(input: CandidateCrmSituationQuery): Promise<DesktopResult<CandidateCrmSituationAnalytics>>;
  refreshCandidateCrm(): Promise<DesktopResult<CandidateCrmBackendSnapshot>>;
  refreshCandidateCrmSummary(input: CandidateCrmSummaryRefreshInput): Promise<DesktopResult<CandidateCrmBackendSnapshot>>;
  refreshCandidateCrmCompany(input: CandidateCrmCompanyRef): Promise<DesktopResult<CandidateCrmBackendSnapshot>>;
  setCandidateCrmCompanyWatch(input: CandidateCrmCompanyWatchInput): Promise<DesktopResult<CandidateCrmBackendSnapshot>>;
  researchCandidateCrmCompany(input: CandidateCrmCompanyResearchInput): Promise<DesktopResult<CandidateCrmBackendSnapshot>>;
  mutateCandidateCrmCompanyRepresentative(input: CandidateCrmCompanyRepresentativeMutationInput): Promise<DesktopResult<CandidateCrmBackendSnapshot>>;
  mutateCandidateCrmOpportunityStageEvidence(input: CandidateCrmOpportunityStageEvidenceMutationInput): Promise<DesktopResult<CandidateCrmSituationAnalytics>>;
  getCandidateCrmConversation(conversationId: string): Promise<DesktopResult<CandidateCrmConversationDetail>>;
  setCandidateCrmAutopilot(input: CandidateCrmAutopilotControlInput): Promise<DesktopResult<CandidateCrmBackendSnapshot>>;
  setCandidateCrmConversationAutopilot(input: { conversationId: string; enabled: boolean }): Promise<DesktopResult<CandidateCrmBackendSnapshot>>;
  setCandidateCrmOpportunityAutopilot(input: { opportunityId: string; enabled: boolean }): Promise<DesktopResult<CandidateCrmBackendSnapshot>>;
  answerCandidateCrmQuestionnaire(input: { taskId: string; answers: Record<string, string> }): Promise<DesktopResult<CandidateCrmBackendSnapshot>>;
  dismissCandidateCrmQuestionnaire(taskId: string): Promise<DesktopResult<CandidateCrmBackendSnapshot>>;
  retryCandidateCrmQuestionnaire(taskId: string): Promise<DesktopResult<CandidateCrmBackendSnapshot>>;
  resolveCandidateCrmReply(input: CandidateCrmReplyResolutionInput): Promise<DesktopResult<CandidateCrmBackendSnapshot>>;
  exportCandidateCrm(kind: CandidateCrmExportKind): Promise<DesktopResult<CandidateCrmExportResult>>;
  compileFitContract(input: FitContractCompileInput): Promise<DesktopResult<FitContractCompilation>>;
  readLatestFitContract(): Promise<DesktopResult<FitContractRevision | null>>;
  readFitContractHistory(): Promise<DesktopResult<FitContractRevision[]>>;
  confirmFitContract(input: FitContractConfirmInput): Promise<DesktopResult<FitContractRevision>>;
  showTabContextMenu(tabId: string): void;
  showTabSearchMenu(point: BrowserPopupPoint): void;
  showNavigationHistoryMenu(direction: "back" | "forward", point: BrowserPopupPoint): void;
  showOmniboxContextMenu(point: BrowserPopupPoint): Promise<DesktopResult<string | null>>;
  showBrowserMenu(point: BrowserPopupPoint): void;
  showSiteInfoMenu(point: BrowserPopupPoint): void;
  setRuntimeBinding(input: RuntimeBindingInput): Promise<DesktopResult<DesktopSnapshot>>;
  setOperationalRoster(input: OperationalRosterInput): Promise<DesktopResult<DesktopSnapshot>>;
  navigate(action: NavigationAction): Promise<DesktopResult<DesktopSnapshot>>;
  navigateTo(url: string): Promise<DesktopResult<DesktopSnapshot>>;
  performBrowserAction(action: BrowserAction): Promise<DesktopResult<DesktopSnapshot>>;
  manageBrowserLibrary(action: BrowserLibraryAction): Promise<DesktopResult<BrowserLibraryResult>>;
  managePasswords(action: PasswordVaultAction): Promise<DesktopResult<PasswordVaultSnapshot>>;
  getUserSettings(): Promise<DesktopResult<DesktopUserSettingsDocument>>;
  updateUserSettings(update: DesktopUserSettingsUpdate): Promise<DesktopResult<DesktopUserSettingsDocument>>;
  runtimeRequest(request: unknown): Promise<unknown>;
  update(action: UpdateAction): Promise<DesktopResult<DesktopSnapshot>>;
  focusPage(): void;
  setBrowserBounds(bounds: BrowserBounds): void;
  onSnapshot(listener: (snapshot: DesktopSnapshot) => void): () => void;
  onBrowserCommand(listener: (command: BrowserCommand) => void): () => void;
};

export const DESKTOP_IPC = {
  snapshot: "nn:desktop:snapshot",
  createSpace: "nn:desktop:create-space",
  deleteSpace: "nn:desktop:delete-space",
  closeSpace: "nn:desktop:close-space",
  selectSpace: "nn:desktop:select-space",
  manageTabs: "nn:desktop:manage-tabs",
  inspectAccountSpaces: "nn:desktop:inspect-account-spaces",
  inspectDeepSeekSpaces: "nn:desktop:inspect-deepseek-spaces",
  candidateCrmSnapshot: "nn:desktop:candidate-crm-snapshot",
  candidateCrmSituation: "nn:desktop:candidate-crm-situation",
  candidateCrmResumeViewTimeline: "nn:desktop:candidate-crm-resume-view-timeline",
  candidateCrmSituationTimeline: "nn:desktop:candidate-crm-situation-timeline",
  candidateCrmFunnelStage: "nn:desktop:candidate-crm-funnel-stage",
  candidateCrmVacancyEvaluationPage: "nn:desktop:candidate-crm-vacancy-evaluation-page",
  candidateCrmCompanyEvaluationPage: "nn:desktop:candidate-crm-company-evaluation-page",
  candidateCrmCompanyActivity: "nn:desktop:candidate-crm-company-activity",
  candidateCrmSituationRetry: "nn:desktop:candidate-crm-situation-retry",
  candidateCrmRefresh: "nn:desktop:candidate-crm-refresh",
  candidateCrmSummaryRefresh: "nn:desktop:candidate-crm-summary-refresh",
  candidateCrmCompanyRefresh: "nn:desktop:candidate-crm-company-refresh",
  candidateCrmCompanyWatch: "nn:desktop:candidate-crm-company-watch",
  candidateCrmCompanyResearch: "nn:desktop:candidate-crm-company-research",
  candidateCrmCompanyRepresentative: "nn:desktop:candidate-crm-company-representative",
  candidateCrmOpportunityStageEvidence: "nn:desktop:candidate-crm-opportunity-stage-evidence",
  candidateCrmConversation: "nn:desktop:candidate-crm-conversation",
  candidateCrmAutopilot: "nn:desktop:candidate-crm-autopilot",
  candidateCrmConversationAutopilot: "nn:desktop:candidate-crm-conversation-autopilot",
  candidateCrmOpportunityAutopilot: "nn:desktop:candidate-crm-opportunity-autopilot",
  candidateCrmQuestionnaireAnswer: "nn:desktop:candidate-crm-questionnaire-answer",
  candidateCrmQuestionnaireDismiss: "nn:desktop:candidate-crm-questionnaire-dismiss",
  candidateCrmQuestionnaireRetry: "nn:desktop:candidate-crm-questionnaire-retry",
  candidateCrmReplyResolve: "nn:desktop:candidate-crm-reply-resolve",
  candidateCrmExport: "nn:desktop:candidate-crm-export",
  fitContractCompile: "nn:desktop:fit-contract-compile",
  fitContractLatest: "nn:desktop:fit-contract-latest",
  fitContractHistory: "nn:desktop:fit-contract-history",
  fitContractConfirm: "nn:desktop:fit-contract-confirm",
  tabContextMenu: "nn:desktop:tab-context-menu",
  tabSearchMenu: "nn:desktop:tab-search-menu",
  navigationHistoryMenu: "nn:desktop:navigation-history-menu",
  omniboxContextMenu: "nn:desktop:omnibox-context-menu",
  browserMenu: "nn:desktop:browser-menu",
  siteInfoMenu: "nn:desktop:site-info-menu",
  setRuntimeBinding: "nn:desktop:set-runtime-binding",
  setOperationalRoster: "nn:desktop:set-operational-roster",
  navigate: "nn:desktop:navigate",
  navigateTo: "nn:desktop:navigate-to",
  browserAction: "nn:desktop:browser-action",
  browserLibrary: "nn:desktop:browser-library",
  passwordVault: "nn:desktop:password-vault",
  userSettings: "nn:desktop:user-settings",
  updateUserSettings: "nn:desktop:update-user-settings",
  runtimeRequest: "nn:desktop:runtime-request",
  update: "nn:desktop:update",
  focusPage: "nn:desktop:focus-page",
  setBrowserBounds: "nn:desktop:set-browser-bounds",
  snapshotChanged: "nn:desktop:snapshot-changed",
  browserCommand: "nn:desktop:browser-command",
} as const;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/u;
const MAX_LABEL_LENGTH = 64;
const MAX_VIEW_COORDINATE = 32_768;

export function emptyRegistryDocument(): CurrentAccountSpaceRegistryDocument {
  return {
    schemaVersion: 2,
    spaces: [],
    operationalRoster: { hhSpaceIds: [], deepseekSpaceIds: [] },
    runtimeBindings: { hhSpaceId: null, deepseekSpaceId: null },
    deepSeekHealthBySpaceId: {},
    hhSubjectBySpaceId: {},
  };
}

export function parseCreateAccountSpaceInput(value: unknown): CreateAccountSpaceInput {
  const record = objectRecord(value);
  const kind = parseSpaceKind(record.kind);
  const label = record.label === undefined ? undefined : normalizeSpaceLabel(record.label);
  return label ? { kind, label } : { kind };
}

export function parseRuntimeBindingInput(value: unknown): RuntimeBindingInput {
  const record = objectRecord(value);
  const kind = parseSpaceKind(record.kind);
  const spaceId = record.spaceId === null ? null : parseSpaceId(record.spaceId);
  return { kind, spaceId };
}

export function parseOperationalRosterInput(value: unknown, spaces: readonly AccountSpace[]): OperationalRosterInput {
  const record = objectRecord(value);
  return {
    hhSpaceIds: parseRosterSpaceIds(record.hhSpaceIds, "hh", spaces),
    deepseekSpaceIds: parseRosterSpaceIds(record.deepseekSpaceIds, "deepseek", spaces),
  };
}

export function parseSelectedSpaceId(value: unknown): string | null {
  return value === null ? null : parseSpaceId(value);
}

export function parseCandidateCrmQuestionnaireAnswer(value: unknown): { taskId: string; answers: Record<string, string> } {
  const record = objectRecord(value);
  const taskId = parseQuestionnaireTaskId(record.taskId);
  const rawAnswers = objectRecord(record.answers);
  const entries = Object.entries(rawAnswers);
  if (!entries.length || entries.length > 100) throw new Error("invalid_candidate_crm_questionnaire_answers");
  const answers = Object.fromEntries(entries.map(([questionId, answer]) => {
    if (!questionId || questionId.length > 512 || typeof answer !== "string" || !answer.trim() || answer.length > 20_000 || CONTROL_CHARACTER_PATTERN.test(answer)) throw new Error("invalid_candidate_crm_questionnaire_answers");
    return [questionId, answer.trim()];
  }));
  return { taskId, answers };
}

export function parseCandidateCrmAutopilotControlInput(value: unknown): CandidateCrmAutopilotControlCommand {
  const record = candidateCrmAutopilotRecord(value);
  if (record.action === "pause" || record.action === "resume") {
    if (Object.keys(record).length !== 1) throw new Error("invalid_candidate_crm_autopilot_control");
    return { action: record.action };
  }
  if (record.action === "set_mode") {
    if (record.mode === "off") {
      if (Object.keys(record).length !== 2) throw new Error("invalid_candidate_crm_autopilot_control");
      return { action: "set_mode", mode: "off" };
    }
    if (record.mode !== "review" && record.mode !== "automatic") throw new Error("invalid_candidate_crm_autopilot_control");
    if (Object.keys(record).length !== 3 || !("consent" in record)) throw new Error("invalid_candidate_crm_autopilot_control");
    return { action: "set_mode", mode: record.mode, consent: parseCandidateCrmConsent(record.consent) };
  }
  if (record.enabled === false) {
    if (Object.keys(record).length !== 1) throw new Error("invalid_candidate_crm_autopilot_control");
    return { action: "pause" };
  }
  if (record.enabled !== true || Object.keys(record).length !== 2 || !("consent" in record)) throw new Error("invalid_candidate_crm_autopilot_control");
  return { action: "set_mode", mode: "review", consent: parseCandidateCrmConsent(record.consent) };
}

function parseCandidateCrmConsent(value: unknown): CandidateCrmAutopilotConsent {
  const consent = candidateCrmAutopilotRecord(value);
  if (Object.keys(consent).some((key) => key !== "schemaVersion" && key !== "confirmed" && key !== "dataCategories") || Object.keys(consent).length !== 3 || consent.schemaVersion !== 1 || consent.confirmed !== true || !Array.isArray(consent.dataCategories)) throw new Error("invalid_candidate_crm_autopilot_control");
  const categories = new Set(consent.dataCategories);
  if (categories.size !== CANDIDATE_CRM_AUTOPILOT_DATA_CATEGORIES.length || consent.dataCategories.length !== CANDIDATE_CRM_AUTOPILOT_DATA_CATEGORIES.length || CANDIDATE_CRM_AUTOPILOT_DATA_CATEGORIES.some((category) => !categories.has(category))) throw new Error("invalid_candidate_crm_autopilot_control");
  return { schemaVersion: 1, confirmed: true, dataCategories: [...CANDIDATE_CRM_AUTOPILOT_DATA_CATEGORIES] };
}

export function parseCandidateCrmSummaryRefreshInput(value: unknown): CandidateCrmSummaryRefreshInput {
  let record: Record<string, unknown>;
  try {
    record = candidateCrmAutopilotRecord(value);
  } catch {
    throw new Error("invalid_candidate_crm_summary_refresh");
  }
  if (record.useStoredConsent === true) {
    if (Object.keys(record).length !== 1) throw new Error("invalid_candidate_crm_summary_refresh");
    return { useStoredConsent: true };
  }
  if (Object.keys(record).length !== 1 || !("consent" in record)) throw new Error("invalid_candidate_crm_summary_refresh");
  try {
    const parsed = parseCandidateCrmAutopilotControlInput({ action: "set_mode", mode: "review", consent: record.consent });
    if (parsed.action !== "set_mode" || parsed.mode === "off") throw new Error();
    return { consent: parsed.consent };
  } catch {
    throw new Error("invalid_candidate_crm_summary_refresh");
  }
}

export function parseCandidateCrmSituationQuery(value: unknown): CandidateCrmSituationQuery {
  try {
    const input = objectRecord(value);
    if (Object.keys(input).some((key) => !["range", "salaryScope", "timeZone", "companyOffset", "companyLimit", "funnelMode"].includes(key))) throw new Error();
    const rangeInput = objectRecord(input.range);
    let range: CandidateCrmSituationQuery["range"];
    if (rangeInput.kind === "preset") {
      if (!(["7d", "30d", "90d", "all"] as const).includes(rangeInput.preset as never) || Object.keys(rangeInput).some((key) => key !== "kind" && key !== "preset")) throw new Error();
      range = { kind: "preset", preset: rangeInput.preset as "7d" | "30d" | "90d" | "all" };
    } else if (rangeInput.kind === "custom") {
      if (Object.keys(rangeInput).some((key) => key !== "kind" && key !== "from" && key !== "to")) throw new Error();
      const from = strictSituationTimestamp(rangeInput.from);
      const to = strictSituationTimestamp(rangeInput.to);
      if (Date.parse(to) <= Date.parse(from)) throw new Error();
      range = { kind: "custom", from, to };
    } else throw new Error();
    if (input.salaryScope !== "good" && input.salaryScope !== "good_and_meh") throw new Error();
    if (typeof input.timeZone !== "string" || input.timeZone.length > 128) throw new Error();
    new Intl.DateTimeFormat("en-US", { timeZone: input.timeZone }).format(new Date());
    const companyOffset = situationInteger(input.companyOffset, 0, 100_000, 0);
    const companyLimit = situationInteger(input.companyLimit, 1, 5_000, 100);
    if (input.funnelMode !== undefined && input.funnelMode !== "cohort" && input.funnelMode !== "events") throw new Error();
    const funnelMode = input.funnelMode === "events" ? "events" as const : "cohort" as const;
    return { range, salaryScope: input.salaryScope, timeZone: input.timeZone, companyOffset, companyLimit, funnelMode };
  } catch {
    throw new Error("invalid_candidate_crm_situation_query");
  }
}

export function parseCandidateCrmSituationTimelineQuery(value: unknown): CandidateCrmSituationTimelineQuery {
  try {
    const input = objectRecord(value);
    if (Object.keys(input).some((key) => !["from", "to", "bucketMinutes"].includes(key))) throw new Error();
    const from = strictSituationTimestamp(input.from);
    const to = strictSituationTimestamp(input.to);
    if (Date.parse(to) <= Date.parse(from) || Date.parse(to) - Date.parse(from) > 20 * 365 * 86_400_000) throw new Error();
    const bucketMinutes = situationInteger(input.bucketMinutes, 60, 1_440, 1_440);
    return { from, to, bucketMinutes };
  } catch {
    throw new Error("invalid_candidate_crm_situation_timeline_query");
  }
}

const FUNNEL_STAGE_IDS = new Set(["taken_into_work", "eligible", "applied", "seen", "replied", "interest", "negotiations", "offer"]);

export function parseCandidateCrmFunnelStageQuery(value: unknown): CandidateCrmFunnelStageQuery {
  try {
    const input = objectRecord(value);
    if (Object.keys(input).some((key) => !["from", "to", "stage", "mode", "limit"].includes(key))) throw new Error();
    const from = strictSituationTimestamp(input.from);
    const to = strictSituationTimestamp(input.to);
    if (Date.parse(to) <= Date.parse(from) || Date.parse(to) - Date.parse(from) > 20 * 365 * 86_400_000) throw new Error();
    if (typeof input.stage !== "string" || !FUNNEL_STAGE_IDS.has(input.stage)) throw new Error();
    if (input.mode !== "cohort" && input.mode !== "events") throw new Error();
    const limit = situationInteger(input.limit, 1, 1_000, 300);
    return { from, to, stage: input.stage as CandidateCrmFunnelStageQuery["stage"], mode: input.mode, limit };
  } catch {
    throw new Error("invalid_candidate_crm_funnel_stage_query");
  }
}

export function parseCandidateCrmResumeViewTimelineQuery(value: unknown): CandidateCrmResumeViewTimelineQuery {
  try {
    const input = objectRecord(value);
    if (Object.keys(input).some((key) => !["from", "to", "after", "limit"].includes(key))) throw new Error();
    const from = strictSituationTimestamp(input.from);
    const to = strictSituationTimestamp(input.to);
    if (Date.parse(to) <= Date.parse(from) || Date.parse(to) - Date.parse(from) > 20 * 365 * 86_400_000) throw new Error();
    const limit = situationInteger(input.limit, 1, 5_000, 500);
    if (input.after === undefined) return { from, to, limit };
    const afterInput = objectRecord(input.after);
    if (Object.keys(afterInput).some((key) => key !== "occurredAt" && key !== "eventKey")) throw new Error();
    const occurredAt = strictSituationTimestamp(afterInput.occurredAt);
    if (Date.parse(occurredAt) < Date.parse(from) || Date.parse(occurredAt) >= Date.parse(to)
      || typeof afterInput.eventKey !== "string" || !/^[a-f0-9]{64}$/u.test(afterInput.eventKey)) throw new Error();
    return { from, to, limit, after: { occurredAt, eventKey: afterInput.eventKey } };
  } catch {
    throw new Error("invalid_candidate_crm_resume_view_timeline_query");
  }
}

export function parseCandidateCrmVacancyEvaluationPageQuery(value: unknown): CandidateCrmVacancyEvaluationPageQuery {
  try {
    const input = objectRecord(value);
    if (Object.keys(input).some((key) => key !== "after" && key !== "limit")) throw new Error();
    const limit = situationInteger(input.limit, 1, 250, 250);
    if (input.after === undefined) return { limit };
    const after = objectRecord(input.after);
    if (Object.keys(after).some((key) => key !== "evaluatedAt" && key !== "evaluationId")) throw new Error();
    const evaluatedAt = strictSituationTimestamp(after.evaluatedAt);
    if (typeof after.evaluationId !== "string" || !after.evaluationId || after.evaluationId.length > 512 || CONTROL_CHARACTER_PATTERN.test(after.evaluationId)) throw new Error();
    return { limit, after: { evaluatedAt, evaluationId: after.evaluationId } };
  } catch {
    throw new Error("invalid_candidate_crm_vacancy_evaluation_page_query");
  }
}

export function parseCandidateCrmCompanyEvaluationPageQuery(value: unknown): CandidateCrmCompanyEvaluationPageQuery {
  try {
    const input = objectRecord(value);
    if (Object.keys(input).some((key) => key !== "after" && key !== "limit")) throw new Error();
    const limit = situationInteger(input.limit, 1, 250, 250);
    if (input.after === undefined) return { limit };
    const after = objectRecord(input.after);
    if (Object.keys(after).some((key) => key !== "evaluatedAt" && key !== "evaluationId")) throw new Error();
    const evaluatedAt = strictSituationTimestamp(after.evaluatedAt);
    if (typeof after.evaluationId !== "string" || !after.evaluationId || after.evaluationId.length > 512 || CONTROL_CHARACTER_PATTERN.test(after.evaluationId)) throw new Error();
    return { limit, after: { evaluatedAt, evaluationId: after.evaluationId } };
  } catch {
    throw new Error("invalid_candidate_crm_company_evaluation_page_query");
  }
}

export function parseCandidateCrmCompanyActivityQuery(value: unknown): CandidateCrmCompanyActivityQuery {
  try {
    const input = objectRecord(value);
    if (Object.keys(input).some((key) => key !== "companyId" && key !== "after" && key !== "limit")) throw new Error();
    if (typeof input.companyId !== "string" || !input.companyId || input.companyId.length > 512 || CONTROL_CHARACTER_PATTERN.test(input.companyId)) throw new Error();
    const limit = situationInteger(input.limit, 1, 500, 200);
    if (input.after === undefined) return { companyId: input.companyId, limit };
    const after = objectRecord(input.after);
    if (Object.keys(after).some((key) => key !== "occurredAt" && key !== "eventId")) throw new Error();
    const occurredAt = strictSituationTimestamp(after.occurredAt);
    if (typeof after.eventId !== "string" || !after.eventId || after.eventId.length > 512 || CONTROL_CHARACTER_PATTERN.test(after.eventId)) throw new Error();
    return { companyId: input.companyId, limit, after: { occurredAt, eventId: after.eventId } };
  } catch {
    throw new Error("invalid_candidate_crm_company_activity_query");
  }
}

function strictSituationTimestamp(value: unknown): string {
  if (typeof value !== "string") throw new Error();
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) throw new Error();
  return new Date(parsed).toISOString();
}

function situationInteger(value: unknown, minimum: number, maximum: number, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > maximum) throw new Error();
  return value;
}

export function parseCandidateCrmCompanyRef(value: unknown): CandidateCrmCompanyRef {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_candidate_crm_company_ref");
  const input = value as Record<string, unknown>;
  if (typeof input.accountSpaceId !== "string" || !input.accountSpaceId || input.accountSpaceId.length > 128
    || typeof input.employerId !== "string" || !/^\d{1,32}$/u.test(input.employerId)
    || Object.keys(input).some((key) => key !== "accountSpaceId" && key !== "employerId")) throw new Error("invalid_candidate_crm_company_ref");
  return { accountSpaceId: input.accountSpaceId, employerId: input.employerId };
}

export function parseCandidateCrmCompanyWatchInput(value: unknown): CandidateCrmCompanyWatchInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_candidate_crm_company_watch");
  const input = value as Record<string, unknown>;
  const reference = parseCandidateCrmCompanyRef({ accountSpaceId: input.accountSpaceId, employerId: input.employerId });
  if (typeof input.enabled !== "boolean" || Object.keys(input).some((key) => key !== "accountSpaceId" && key !== "employerId" && key !== "enabled")) throw new Error("invalid_candidate_crm_company_watch");
  return { ...reference, enabled: input.enabled };
}

export function parseCandidateCrmCompanyResearchInput(value: unknown): CandidateCrmCompanyResearchInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_candidate_crm_company_research");
  const input = value as Record<string, unknown>;
  const reference = parseCandidateCrmCompanyRef({ accountSpaceId: input.accountSpaceId, employerId: input.employerId });
  if (Object.keys(input).some((key) => key !== "accountSpaceId" && key !== "employerId" && key !== "consent")) throw new Error("invalid_candidate_crm_company_research");
  return { ...reference, consent: parseCandidateCrmConsent(input.consent) };
}

export function parseCandidateCrmCompanyRepresentativeMutationInput(value: unknown): CandidateCrmCompanyRepresentativeMutationInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_candidate_crm_company_representative");
  const input = value as Record<string, unknown>;
  const reference = parseCandidateCrmCompanyRef({ accountSpaceId: input.accountSpaceId, employerId: input.employerId });
  const representativeId = input.representativeId === undefined ? undefined : representativeText(input.representativeId, 128, true);
  if (input.action === "delete") {
    if (!representativeId || Object.keys(input).some((key) => key !== "accountSpaceId" && key !== "employerId" && key !== "action" && key !== "representativeId")) throw new Error("invalid_candidate_crm_company_representative");
    return { ...reference, action: "delete", representativeId };
  }
  if (input.action !== "upsert" || Object.keys(input).some((key) => !["accountSpaceId", "employerId", "action", "representativeId", "name", "role", "contacts"].includes(key))) throw new Error("invalid_candidate_crm_company_representative");
  const name = representativeText(input.name, 200, true);
  const role = representativeText(input.role, 300, false);
  const contacts = representativeText(input.contacts, 2_000, false);
  if (!name) throw new Error("invalid_candidate_crm_company_representative");
  return { ...reference, action: "upsert", ...(representativeId ? { representativeId } : {}), name, role, contacts };
}

export function parseCandidateCrmOpportunityStageEvidenceMutationInput(value: unknown): CandidateCrmOpportunityStageEvidenceMutationInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_candidate_crm_opportunity_stage_evidence");
  const input = value as Record<string, unknown>;
  const allowed = new Set(["accountSpaceId", "vacancyId", "stage", "source", "action", "occurredAt", "evidenceRefs", "classifier"]);
  if (Object.keys(input).some((key) => !allowed.has(key))
    || typeof input.accountSpaceId !== "string"
    || !input.accountSpaceId
    || input.accountSpaceId.length > 128
    || CONTROL_CHARACTER_PATTERN.test(input.accountSpaceId)
    || typeof input.vacancyId !== "string"
    || !/^\d{1,32}$/u.test(input.vacancyId)
    || (input.stage !== "negotiations" && input.stage !== "offer")
    || (input.source !== "user" && input.source !== "ai")
    || (input.action !== "set" && input.action !== "clear")) {
    throw new Error("invalid_candidate_crm_opportunity_stage_evidence");
  }
  const occurredAt = input.occurredAt === undefined ? undefined : strictSituationTimestamp(input.occurredAt);
  const evidenceRefs = input.evidenceRefs === undefined ? undefined : boundedEvidenceRefs(input.evidenceRefs);
  let classifier: CandidateCrmOpportunityStageEvidenceMutationInput["classifier"];
  if (input.classifier !== undefined) {
    if (!input.classifier || typeof input.classifier !== "object" || Array.isArray(input.classifier)) throw new Error("invalid_candidate_crm_opportunity_stage_evidence");
    const raw = input.classifier as Record<string, unknown>;
    if (Object.keys(raw).some((key) => !["model", "promptVersion", "taxonomyVersion"].includes(key))) throw new Error("invalid_candidate_crm_opportunity_stage_evidence");
    const model = stageEvidenceText(raw.model, 200);
    const promptVersion = stageEvidenceText(raw.promptVersion, 200);
    const taxonomyVersion = stageEvidenceText(raw.taxonomyVersion, 200);
    classifier = { model, promptVersion, taxonomyVersion };
  }
  if (input.source === "ai" && input.action === "set" && (!classifier || !evidenceRefs?.length)) throw new Error("invalid_candidate_crm_opportunity_stage_evidence");
  return {
    accountSpaceId: input.accountSpaceId,
    vacancyId: input.vacancyId,
    stage: input.stage,
    source: input.source,
    action: input.action,
    ...(occurredAt ? { occurredAt } : {}),
    ...(evidenceRefs ? { evidenceRefs } : {}),
    ...(classifier ? { classifier } : {}),
  };
}

function boundedEvidenceRefs(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 100) throw new Error("invalid_candidate_crm_opportunity_stage_evidence");
  return value.map((item) => stageEvidenceText(item, 500));
}

function stageEvidenceText(value: unknown, maximum: number): string {
  if (typeof value !== "string") throw new Error("invalid_candidate_crm_opportunity_stage_evidence");
  const normalized = value.trim();
  if (!normalized || normalized.length > maximum || CONTROL_CHARACTER_PATTERN.test(normalized)) throw new Error("invalid_candidate_crm_opportunity_stage_evidence");
  return normalized;
}

function representativeText(value: unknown, maxLength: number, required: boolean): string {
  if (typeof value !== "string") throw new Error("invalid_candidate_crm_company_representative");
  const normalized = value.trim().replace(/\s+/gu, " ");
  if ((required && !normalized) || normalized.length > maxLength || CONTROL_CHARACTER_PATTERN.test(normalized)) throw new Error("invalid_candidate_crm_company_representative");
  return normalized;
}

function candidateCrmAutopilotRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_candidate_crm_autopilot_control");
  return value as Record<string, unknown>;
}

export function parseCandidateCrmConversationAutopilotInput(value: unknown): { conversationId: string; enabled: boolean } {
  const record = objectRecord(value);
  if (Object.keys(record).some((key) => key !== "conversationId" && key !== "enabled")) throw new Error("invalid_candidate_crm_conversation_autopilot");
  if (typeof record.conversationId !== "string" || !record.conversationId || record.conversationId.length > 512 || CONTROL_CHARACTER_PATTERN.test(record.conversationId)) throw new Error("invalid_candidate_crm_conversation_autopilot");
  if (typeof record.enabled !== "boolean") throw new Error("invalid_candidate_crm_conversation_autopilot");
  return { conversationId: record.conversationId, enabled: record.enabled };
}

export function parseCandidateCrmOpportunityAutopilotInput(value: unknown): { opportunityId: string; enabled: boolean } {
  const record = objectRecord(value);
  if (Object.keys(record).some((key) => key !== "opportunityId" && key !== "enabled")) throw new Error("invalid_candidate_crm_opportunity_autopilot");
  if (typeof record.opportunityId !== "string" || !record.opportunityId || record.opportunityId.length > 480 || CONTROL_CHARACTER_PATTERN.test(record.opportunityId)) throw new Error("invalid_candidate_crm_opportunity_autopilot");
  if (typeof record.enabled !== "boolean") throw new Error("invalid_candidate_crm_opportunity_autopilot");
  return { opportunityId: record.opportunityId, enabled: record.enabled };
}

export function parseQuestionnaireTaskId(value: unknown): string {
  if (typeof value !== "string" || !/^questionnaire_[a-f0-9]{24}$/u.test(value)) throw new Error("invalid_candidate_crm_questionnaire_id");
  return value;
}

export function parseCandidateCrmRetryTaskId(value: unknown): string {
  if (typeof value !== "string" || !/^(?:questionnaire|chat_reply)_[a-f0-9]{24}$/u.test(value)) throw new Error("invalid_candidate_crm_work_item_id");
  return value;
}

export function parseCandidateCrmReplyResolution(value: unknown): CandidateCrmReplyResolutionInput {
  const record = objectRecord(value);
  if (typeof record.taskId !== "string" || !/^chat_reply_[a-f0-9]{24}$/u.test(record.taskId)) throw new Error("invalid_candidate_crm_reply_id");
  if (record.action === "approve") {
    if (Object.keys(record).length !== 3 || typeof record.actionHash !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(record.actionHash)) throw new Error("invalid_candidate_crm_reply_resolution");
    return { taskId: record.taskId, action: "approve", actionHash: record.actionHash as `sha256:${string}` };
  }
  if ((record.action !== "recheck" && record.action !== "dismiss") || Object.keys(record).length !== 2) throw new Error("invalid_candidate_crm_reply_resolution");
  return { taskId: record.taskId, action: record.action };
}

export function parseCandidateCrmExportKind(value: unknown): CandidateCrmExportKind {
  if (value !== "personal_archive" && value !== "support_bundle") throw new Error("invalid_candidate_crm_export_kind");
  return value;
}

export function parseNavigationAction(value: unknown): NavigationAction {
  if (value === "back" || value === "forward" || value === "reload" || value === "force-reload" || value === "stop" || value === "retry" || value === "home") return value;
  throw new Error("invalid_navigation_action");
}

export function parseNavigationUrl(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 2_048 || CONTROL_CHARACTER_PATTERN.test(value)) throw new Error("invalid_navigation_url");
  try {
    const url = new URL(value);
    if (!isAllowedSpaceUrl(url.href)) throw new Error("invalid_navigation_url");
    return url.href;
  } catch {
    throw new Error("invalid_navigation_url");
  }
}

export function resolveOmniboxInput(value: string): string | null {
  const input = value.trim();
  if (!input || input.length > 2_048 || CONTROL_CHARACTER_PATTERN.test(input)) return null;
  const navigationUrl = resolveOmniboxUrlInput(input);
  if (navigationUrl) return navigationUrl;
  if (/^[a-z][a-z\d+.-]*:/iu.test(input)) return null;
  const searchUrl = `https://www.google.com/search?${new URLSearchParams({ q: input }).toString()}`;
  return searchUrl.length <= 2_048 ? searchUrl : null;
}

export function resolveOmniboxUrlInput(value: string): string | null {
  const input = value.trim();
  if (!input || input.length > 2_048 || CONTROL_CHARACTER_PATTERN.test(input)) return null;
  const localHost = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d{1,5})?(?:[/?#]|$)/iu.test(input);
  const ipv4Host = /^(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?(?:[/?#]|$)/u.test(input);
  const explicitScheme = /^[a-z][a-z\d+.-]*:/iu.test(input);
  const looksLikeHost = /^(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]{2,}(?::\d{1,5})?(?:[/?#]|$)/iu.test(input);
  if (explicitScheme && !/^https?:\/\//iu.test(input) && !localHost && !ipv4Host && !looksLikeHost) return null;
  if (/^https?:\/\//iu.test(input) || localHost || ipv4Host || looksLikeHost) {
    try {
      const url = new URL(/^https?:\/\//iu.test(input) ? input : `${localHost || ipv4Host ? "http" : "https"}://${input}`);
      return isAllowedSpaceUrl(url.href) && url.href.length <= 2_048 ? url.href : null;
    } catch {
      return null;
    }
  }
  return null;
}

export function parseBrowserTabAction(value: unknown): BrowserTabAction {
  const record = objectRecord(value);
  if (record.type === "reopen") return { type: "reopen" };
  if (record.type === "new") {
    const spaceId = parseSpaceId(record.spaceId);
    let url: string | undefined;
    try {
      url = record.url === undefined ? undefined : parseNavigationUrl(record.url);
    } catch {
      throw new Error("invalid_browser_tab_action");
    }
    if (record.background !== undefined && typeof record.background !== "boolean") throw new Error("invalid_browser_tab_action");
    return {
      type: "new",
      spaceId,
      ...(url ? { url } : {}),
      ...(record.background === undefined ? {} : { background: record.background }),
    };
  }
  if (record.type === "move") {
    if (!Number.isInteger(record.toIndex) || Number(record.toIndex) < 0 || Number(record.toIndex) > 10_000) throw new Error("invalid_browser_tab_action");
    return { type: "move", tabId: parseSpaceId(record.tabId), toIndex: Number(record.toIndex) };
  }
  if (record.type === "select-contents") {
    if (!Number.isSafeInteger(record.webContentsId) || Number(record.webContentsId) <= 0) throw new Error("invalid_browser_tab_action");
    return { type: "select-contents", webContentsId: Number(record.webContentsId) };
  }
  if (record.type === "select" || record.type === "close" || record.type === "reload" || record.type === "duplicate" || record.type === "toggle-muted" || record.type === "close-other" || record.type === "close-right") {
    return { type: record.type, tabId: parseSpaceId(record.tabId) };
  }
  throw new Error("invalid_browser_tab_action");
}

export function parseUpdateAction(value: unknown): UpdateAction {
  if (value === "check" || value === "download" || value === "install") return value;
  throw new Error("invalid_update_action");
}

export function parseBrowserAction(value: unknown): BrowserAction {
  const record = objectRecord(value);
  if (record.type === "zoom" && (record.direction === "in" || record.direction === "out" || record.direction === "reset")) {
    return { type: "zoom", direction: record.direction };
  }
  if (record.type === "find"
    && typeof record.query === "string"
    && record.query.length > 0
    && record.query.length <= 256
    && !CONTROL_CHARACTER_PATTERN.test(record.query)
    && typeof record.forward === "boolean"
    && typeof record.findNext === "boolean") {
    return { type: "find", query: record.query, forward: record.forward, findNext: record.findNext };
  }
  if (record.type === "history" && Number.isInteger(record.index) && Number(record.index) >= 0 && Number(record.index) <= 10_000) {
    return { type: "history", index: Number(record.index) };
  }
  if (record.type === "theme" && (record.source === "system" || record.source === "light" || record.source === "dark")) {
    return { type: "theme", source: record.source };
  }
  if (record.type === "stop-find" || record.type === "print" || record.type === "save-page" || record.type === "screenshot" || record.type === "fullscreen" || record.type === "toggle-devtools" || record.type === "open-downloads" || record.type === "clear-data") {
    return { type: record.type };
  }
  throw new Error("invalid_browser_action");
}

export function parseBrowserLibraryAction(value: unknown): BrowserLibraryAction {
  const record = objectRecord(value);
  if (record.type === "list"
    && (record.section === "history" || record.section === "bookmarks" || record.section === "downloads")
    && typeof record.query === "string" && record.query.length <= 256 && !CONTROL_CHARACTER_PATTERN.test(record.query)
    && Number.isInteger(record.offset) && Number(record.offset) >= 0 && Number(record.offset) <= 10_500
    && Number.isInteger(record.limit) && Number(record.limit) >= 1 && Number(record.limit) <= 100) {
    return { type: "list", section: record.section, query: record.query, offset: Number(record.offset), limit: Number(record.limit) };
  }
  if (record.type === "toggle-bookmark" || record.type === "clear-history") return { type: record.type };
  if (record.type === "remove-history") return { type: record.type, visitId: parseSpaceId(record.visitId) };
  if (record.type === "remove-bookmark") return { type: record.type, bookmarkId: parseSpaceId(record.bookmarkId) };
  if (record.type === "download" && (record.action === "pause" || record.action === "resume" || record.action === "cancel")) {
    return { type: record.type, downloadId: parseSpaceId(record.downloadId), action: record.action };
  }
  if (record.type === "open-download" || record.type === "show-download" || record.type === "remove-download") {
    return { type: record.type, downloadId: parseSpaceId(record.downloadId) };
  }
  throw new Error("invalid_browser_library_action");
}

export function parsePasswordVaultAction(value: unknown): PasswordVaultAction {
  const record = objectRecord(value);
  if (record.type === "list") return { type: "list" };
  if (record.type === "save") {
    if (typeof record.username !== "string" || typeof record.password !== "string") throw new Error("invalid_password_vault_action");
    const username = record.username.trim();
    if (!username || username.length > 512 || CONTROL_CHARACTER_PATTERN.test(username)) throw new Error("invalid_password_vault_action");
    if (!record.password || record.password.length > 4_096 || CONTROL_CHARACTER_PATTERN.test(record.password)) throw new Error("invalid_password_vault_action");
    return { type: "save", username, password: record.password };
  }
  if ((record.type === "fill" || record.type === "delete") && typeof record.credentialId === "string") {
    return { type: record.type, credentialId: parseSpaceId(record.credentialId) };
  }
  throw new Error("invalid_password_vault_action");
}

export function parseBrowserBounds(value: unknown): BrowserBounds {
  const record = objectRecord(value);
  return {
    x: boundedInteger(record.x),
    y: boundedInteger(record.y),
    width: boundedInteger(record.width),
    height: boundedInteger(record.height),
  };
}

export function parseBrowserPopupPoint(value: unknown): BrowserPopupPoint {
  const record = objectRecord(value);
  return { x: boundedInteger(record.x), y: boundedInteger(record.y) };
}

export function parseRegistryDocument(value: unknown): CurrentAccountSpaceRegistryDocument {
  const record = objectRecord(value);
  if ((record.schemaVersion !== 1 && record.schemaVersion !== 2) || !Array.isArray(record.spaces)) throw new Error("unsupported_space_registry");

  const ids = new Set<string>();
  const spaces = record.spaces.map((candidate) => {
    const space = parseStoredSpace(candidate);
    if (ids.has(space.id)) throw new Error("duplicate_space_id");
    ids.add(space.id);
    return space;
  });

  const bindingsRecord = objectRecord(record.runtimeBindings);
  const runtimeBindings: RuntimeSpaceBindings = {
    hhSpaceId: nullableStoredBinding(bindingsRecord.hhSpaceId, "hh", spaces),
    deepseekSpaceId: nullableStoredBinding(bindingsRecord.deepseekSpaceId, "deepseek", spaces),
  };

  const operationalRoster = record.schemaVersion === 1
    ? {
        hhSpaceIds: runtimeBindings.hhSpaceId ? [runtimeBindings.hhSpaceId] : [],
        deepseekSpaceIds: runtimeBindings.deepseekSpaceId ? [runtimeBindings.deepseekSpaceId] : [],
      }
    : parseOperationalRosterInput(record.operationalRoster, spaces);

  const deepSeekHealthBySpaceId = parseDeepSeekHealthBySpaceId(record.deepSeekHealthBySpaceId, spaces);
  const hhSubjectBySpaceId = parseHhSubjectBySpaceId(record.hhSubjectBySpaceId, spaces);

  return { schemaVersion: 2, spaces, operationalRoster, runtimeBindings, deepSeekHealthBySpaceId, hhSubjectBySpaceId };
}

export function normalizeSpaceLabel(value: unknown): string {
  if (typeof value !== "string") throw new Error("invalid_space_label");
  if (CONTROL_CHARACTER_PATTERN.test(value)) throw new Error("invalid_space_label");
  const label = value.trim().replace(/\s+/gu, " ");
  if (!label || label.length > MAX_LABEL_LENGTH) throw new Error("invalid_space_label");
  return label;
}

export function parseSpaceId(value: unknown): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) throw new Error("invalid_space_id");
  return value.toLowerCase();
}

export function partitionForSpace(spaceId: string): string {
  return `persist:nn-space-${parseSpaceId(spaceId)}`;
}

export function homeUrlForSpace(kind: AccountSpaceKind): string {
  return kind === "hh" ? "https://hh.ru/" : "https://chat.deepseek.com/";
}

export function isAllowedSpaceUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function defaultSpaceLabel(kind: AccountSpaceKind, spaces: readonly AccountSpace[]): string {
  const number = spaces.filter((space) => space.kind === kind).length + 1;
  return `${kind === "hh" ? "HH" : "DeepSeek"} — аккаунт ${number}`;
}

export function nextOpenSpaceIdAfterClose(openSpaceIds: readonly string[], closingSpaceId: string): string | null {
  const closingIndex = openSpaceIds.indexOf(closingSpaceId);
  if (closingIndex < 0) return openSpaceIds.find((spaceId) => spaceId !== closingSpaceId) ?? null;
  return openSpaceIds[closingIndex + 1] ?? openSpaceIds[closingIndex - 1] ?? null;
}

export function initialSpaceFocus(document: AccountSpaceRegistryDocument): SpaceFocusState {
  return {
    ...document.runtimeBindings,
    selectedSpaceId: null,
    executionSpaceId: null,
  };
}

export function selectVisibleSpace(state: SpaceFocusState, spaceId: string | null, spaces: readonly AccountSpace[]): SpaceFocusState {
  if (spaceId) requireSpace(spaceId, spaces);
  return { ...state, selectedSpaceId: spaceId };
}

export function bindRuntimeSpace(state: SpaceFocusState, input: RuntimeBindingInput, spaces: readonly AccountSpace[]): SpaceFocusState {
  if (input.spaceId) {
    const space = requireSpace(input.spaceId, spaces);
    if (space.kind !== input.kind) throw new Error("space_kind_mismatch");
  }
  return input.kind === "hh"
    ? { ...state, hhSpaceId: input.spaceId }
    : { ...state, deepseekSpaceId: input.spaceId };
}

export function activateExecutionSpace(state: SpaceFocusState, spaceId: string, spaces: readonly AccountSpace[]): SpaceFocusState {
  requireSpace(spaceId, spaces);
  if (state.executionSpaceId) throw new Error("browser_execution_busy");
  return { ...state, executionSpaceId: spaceId };
}

export function finishExecution(state: SpaceFocusState, spaceId: string): SpaceFocusState {
  return state.executionSpaceId === spaceId ? { ...state, executionSpaceId: null } : state;
}

function parseStoredSpace(value: unknown): AccountSpace {
  const record = objectRecord(value);
  return {
    id: parseSpaceId(record.id),
    kind: parseSpaceKind(record.kind),
    label: normalizeSpaceLabel(record.label),
    createdAt: canonicalIsoTimestamp(record.createdAt),
    lastUsedAt: canonicalIsoTimestamp(record.lastUsedAt),
  };
}

function nullableStoredBinding(value: unknown, kind: AccountSpaceKind, spaces: readonly AccountSpace[]): string | null {
  if (value === null) return null;
  const id = parseSpaceId(value);
  const space = requireSpace(id, spaces);
  if (space.kind !== kind) throw new Error("space_binding_kind_mismatch");
  return id;
}

function parseRosterSpaceIds(value: unknown, kind: AccountSpaceKind, spaces: readonly AccountSpace[]): string[] {
  if (!Array.isArray(value) || value.length > 10_000) throw new Error("invalid_operational_roster");
  const ids = new Set<string>();
  return value.map((candidate) => {
    const id = parseSpaceId(candidate);
    if (ids.has(id)) throw new Error("duplicate_roster_space_id");
    ids.add(id);
    const space = requireSpace(id, spaces);
    if (space.kind !== kind) throw new Error("space_roster_kind_mismatch");
    return id;
  });
}

function requireSpace(spaceId: string, spaces: readonly AccountSpace[]): AccountSpace {
  const parsedId = parseSpaceId(spaceId);
  const space = spaces.find((candidate) => candidate.id === parsedId);
  if (!space) throw new Error("space_not_found");
  return space;
}

function parseSpaceKind(value: unknown): AccountSpaceKind {
  if (value === "hh" || value === "deepseek") return value;
  throw new Error("invalid_space_kind");
}

function canonicalIsoTimestamp(value: unknown): string {
  if (typeof value !== "string") throw new Error("invalid_space_timestamp");
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString() !== value) throw new Error("invalid_space_timestamp");
  return value;
}

function parseHhSubjectBySpaceId(value: unknown, spaces: readonly AccountSpace[]): Record<string, HhAccountSubject> {
  if (value === undefined) return {};
  const source = objectRecord(value);
  const hhIds = new Set(spaces.filter((space) => space.kind === "hh").map((space) => space.id));
  const result: Record<string, HhAccountSubject> = {};
  for (const [spaceId, candidate] of Object.entries(source)) {
    if (!hhIds.has(spaceId)) continue;
    const record = objectRecord(candidate);
    const subjectKey = record.subjectKey;
    const accountFingerprint = record.accountFingerprint;
    if (typeof subjectKey !== "string" || !/^hh_subject_v2_[a-f0-9]{64}$/u.test(subjectKey)) throw new Error("invalid_hh_subject");
    if (typeof accountFingerprint !== "string" || !/^[a-f0-9]{64}$/u.test(accountFingerprint)) throw new Error("invalid_hh_subject");
    result[spaceId] = { subjectKey, accountFingerprint, confirmedAt: canonicalIsoTimestamp(record.confirmedAt) };
  }
  return result;
}

function parseDeepSeekHealthBySpaceId(value: unknown, spaces: readonly AccountSpace[]): Record<string, DeepSeekAccountHealth> {
  if (value === undefined) return {};
  const source = objectRecord(value);
  const deepSeekIds = new Set(spaces.filter((space) => space.kind === "deepseek").map((space) => space.id));
  const result: Record<string, DeepSeekAccountHealth> = {};
  for (const [spaceId, candidate] of Object.entries(source)) {
    if (!deepSeekIds.has(spaceId)) continue;
    const record = objectRecord(candidate);
    if (record.state !== "ready" && record.state !== "login_required" && record.state !== "cooldown") throw new Error("invalid_deepseek_health");
    const changedAt = canonicalIsoTimestamp(record.changedAt);
    const retryAt = record.retryAt === undefined ? undefined : canonicalIsoTimestamp(record.retryAt);
    const lastReadyAt = record.lastReadyAt === undefined ? undefined : canonicalIsoTimestamp(record.lastReadyAt);
    if (record.state === "cooldown" && !retryAt) throw new Error("invalid_deepseek_health");
    const reason = record.reason === undefined ? undefined : typeof record.reason === "string" && record.reason.length <= 160 && !CONTROL_CHARACTER_PATTERN.test(record.reason) ? record.reason : (() => { throw new Error("invalid_deepseek_health"); })();
    result[spaceId] = { state: record.state, changedAt, ...(reason ? { reason } : {}), ...(retryAt ? { retryAt } : {}), ...(lastReadyAt ? { lastReadyAt } : {}) };
  }
  return result;
}

function boundedInteger(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("invalid_browser_bounds");
  const integer = Math.round(value);
  if (integer < 0 || integer > MAX_VIEW_COORDINATE) throw new Error("invalid_browser_bounds");
  return integer;
}

function objectRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_input");
  return value as Record<string, unknown>;
}
