import { randomUUID } from "node:crypto";
import { BaseWindow, BrowserWindow, WebContentsView, dialog, ipcMain, screen, session, type IpcMainEvent, type MediaAccessPermissionRequest, type PermissionRequest, type Session, type WebContents, type WebFrameMain } from "electron";
import { candidateProfileRevision } from "../../interface/external-surfaces/start-modal-shared/candidateProfileRevision";
import { isDeepSeekBrowserUrl } from "../src/adapters/deepseek/browser-surface/deepSeekBrowserSurface";
import { deepSeekAccountHealthTransition } from "../src/adapters/deepseek/contracts/deepSeekProviderInterruptionPolicy";
import { DEEPSEEK_READINESS_PROBE, parseDeepSeekReadinessProbe } from "../src/adapters/deepseek/page-recognition/probes/deepSeekReadinessProbe";
import { isHhBrowserUrl } from "../src/adapters/hh/browser-surface/hhBrowserSurface";
import { googleFormIdFromUrl, isGoogleFormsBrowserUrl } from "../src/adapters/google-forms/googleFormsPage";
import { normalizeHhSearchUrl } from "../src/adapters/hh/url/normalizeHhSearchUrl";
import { normalizeHhVacancyUrl } from "../src/adapters/hh/url/normalizeHhVacancyUrl";
import { HH_CANONICAL_IDENTITY_PROBE, parseHhCanonicalIdentityProbe, type HhCanonicalIdentityInspection } from "../src/adapters/hh/page-recognition/probes/hhCanonicalIdentityProbe";
import type { AdBlockRequestFilter } from "../src/desktop/adBlockPolicy";
import type { CandidateProfile } from "../src/domain/profile/CandidateProfile";
import type { BridgeJobEnvelope } from "../src/runtime/contracts/BridgeJobEnvelope";
import type { BridgeJobResultRecord } from "../src/runtime/contracts/BridgeJobResultRecord";
import {
  PAGE_AGENT_IPC,
  type PageAgentTarget,
} from "../src/desktop/pageAgentProtocol";
import {
  bindRuntimeSpace,
  defaultSpaceLabel,
  homeUrlForSpace,
  initialSpaceFocus,
  isAllowedSpaceUrl,
  partitionForSpace,
  parseSpaceId,
  selectVisibleSpace,
  type AccountSpace,
  type AccountSpaceHealth,
  type AccountSpaceKind,
  type CurrentAccountSpaceRegistryDocument,
  type BrowserBounds,
  type BrowserAction,
  type BrowserCommand,
  type BrowserTab,
  type BrowserTabAction,
  type BrowserExecutionActivity,
  type DeepSeekSpaceInspection,
  type DeepSeekAccountHealth,
  type CreateAccountSpaceInput,
  type DesktopNavigationState,
  type NavigationAction,
  type OperationalRoster,
  type OperationalRosterInput,
  type RuntimeBindingInput,
  type SpaceFocusState,
} from "../src/desktop/contracts";
import { AccountSpaceRegistry } from "./accountSpaceRegistry";
import { installBrowserShortcuts } from "./browserShortcuts";
import { nextZoomFactor } from "./browserShortcuts";
import { installPageContextMenu } from "./browserContextMenu";
import { browserPermissionDecision } from "./browserPermissions";
import { applyChromeCompatibility, chromeCompatibleRequestHeaders, type ChromeCompatibilityProfile } from "./chromeCompatibility";
import { BrowserFailureController, type BrowserFailureState } from "./browserFailureState";
import { resolveBrowserFavicon } from "./browserFavicon";
import { SitePermissionStore, type SitePermissionScope } from "./sitePermissionStore";
import { PageAgentJobController } from "./pageAgentJobController";

const MAX_RESIDENT_VIEWS = 3;
const HH_IDENTITY_URL = "https://hh.ru/";
const HH_IDENTITY_PROBE_TIMEOUT_MS = 12_000;
const HH_IDENTITY_SETTLE_TIMEOUT_MS = 8_000;
const HH_IDENTITY_CACHE_MS = 30_000;
const DEEPSEEK_READINESS_SETTLE_TIMEOUT_MS = 3_000;
const VIRTUAL_PAGE_BOUNDS = { x: 0, y: 0, width: 1440, height: 900 } as const;
const BACKGROUND_WORKER_OPACITY = 0.01;

export type BrowserVisibleWorkSlot = "candidate-crm-hh" | "candidate-crm-deepseek" | "candidate-crm-form";

type ResidentView = {
  tabId: string;
  spaceId: string;
  view: WebContentsView;
  lastTouchedAt: number;
  removeShortcuts?: () => void;
  removeContextMenu?: () => void;
  findResult: { activeMatchOrdinal: number; matches: number } | null;
  crashed: boolean;
  failure: BrowserFailureState | null;
  failureController?: BrowserFailureController;
  faviconDataUrl?: string;
  faviconRequest: number;
  faviconAbort?: AbortController;
  workSlot?: BrowserVisibleWorkSlot;
};

type ClosedTab = { spaceId: string; url: string };

type RuntimeOwnedView = {
  ownerKey: string;
  sessionId: string;
  spaceId: string;
  controlEpoch?: number;
  view: WebContentsView;
};

type BrowserHostHooks = {
  adBlock?: AdBlockRequestFilter;
  allowDevTools?: boolean;
  authenticationPreloadPath?: string;
  authenticationUserAgent?: string;
  chromeCompatibility?: ChromeCompatibilityProfile;
  onAccountStateMayHaveChanged?: (spaceId: string) => void;
  onHistoryVisit?: (visit: { spaceId: string; url: string; title: string }) => void;
  onSessionConfigured?: (persistentSession: Session) => void;
  readCandidateProfileSnapshot?: () => Promise<unknown>;
  permissionStore?: SitePermissionStore;
};

export type BrowserSiteInfo = {
  origin: string;
  hostname: string;
  usesEncryptedTransport: boolean;
  permissions: Array<{ label: string; allowed: boolean }>;
};

export class BrowserHost {
  readonly #window: BrowserWindow;
  readonly #registry: AccountSpaceRegistry;
  readonly #onChange: () => void;
  readonly #onBrowserCommand: (command: BrowserCommand) => void;
  readonly #adBlock?: AdBlockRequestFilter;
  readonly #allowDevTools: boolean;
  readonly #authenticationPreloadPath?: string;
  readonly #authenticationUserAgent?: string;
  readonly #chromeCompatibility?: ChromeCompatibilityProfile;
  readonly #onAccountStateMayHaveChanged: NonNullable<BrowserHostHooks["onAccountStateMayHaveChanged"]>;
  readonly #onHistoryVisit: NonNullable<BrowserHostHooks["onHistoryVisit"]>;
  readonly #onSessionConfigured: NonNullable<BrowserHostHooks["onSessionConfigured"]>;
  readonly #readCandidateProfileSnapshot: NonNullable<BrowserHostHooks["readCandidateProfileSnapshot"]>;
  readonly #pageAgentPreloadPath?: string;
  readonly #permissionStore?: SitePermissionStore;
  #document: CurrentAccountSpaceRegistryDocument = { schemaVersion: 2, spaces: [], operationalRoster: { hhSpaceIds: [], deepseekSpaceIds: [] }, runtimeBindings: { hhSpaceId: null, deepseekSpaceId: null }, deepSeekHealthBySpaceId: {}, hhSubjectBySpaceId: {} };
  #focus: SpaceFocusState = { selectedSpaceId: null, executionSpaceId: null, hhSpaceId: null, deepseekSpaceId: null };
  #bounds: BrowserBounds = { x: 0, y: 0, width: 0, height: 0 };
  #attachedTabId: string | null = null;
  #selectedTabId: string | null = null;
  readonly #executingSpaceIds = new Set<string>();
  readonly #executingResidentTabIds = new Set<string>();
  #exclusiveExecutionSpaceId: string | null = null;
  #executionActivity: BrowserExecutionActivity | null = null;
  readonly #views = new Map<string, ResidentView>();
  #tabOrder: string[] = [];
  readonly #closedTabs: ClosedTab[] = [];
  readonly #runtimeViews = new Set<WebContentsView>();
  readonly #runtimeViewWindows = new Map<WebContentsView, BaseWindow>();
  readonly #runtimeViewSpaceIds = new Map<WebContentsView, string>();
  readonly #runtimeOwnedViews = new Map<string, RuntimeOwnedView>();
  readonly #childWindows = new Map<string, Set<BrowserWindow>>();
  readonly #authenticationWebContentsIds = new Set<number>();
  readonly #runtimeWebContentsIds = new Set<number>();
  readonly #runtimeViewContentsIds = new WeakMap<WebContentsView, number>();
  readonly #configuredPartitions = new Set<string>();
  readonly #permissionDecisions = new Map<string, boolean>();
  readonly #pendingPermissionPrompts = new Map<string, Promise<boolean>>();
  #permissionPromptTail: Promise<void> = Promise.resolve();
  #permissionGeneration = 0;
  readonly #permissionSpaceGenerations = new Map<string, number>();
  readonly #permissionOriginGenerations = new Map<string, number>();
  readonly #healthProbeCounts = new Map<string, number>();
  readonly #lastDeepSeekInspections = new Map<string, AccountSpaceHealth>();
  #healthInspectionGeneration = 0;
  readonly #hhIdentityProbes = new Map<string, Promise<HhCanonicalIdentityInspection>>();
  readonly #lastHhIdentityInspections = new Map<string, { checkedAt: number; inspection: HhCanonicalIdentityInspection }>();
  #disposed = false;
  #backgroundWorkSuspended = false;
  #terminalSafeMode = false;
  readonly #pageAgentJobs = new PageAgentJobController();

  constructor(
    window: BrowserWindow,
    registry: AccountSpaceRegistry,
    onChange: () => void,
    onBrowserCommand: (command: BrowserCommand) => void = () => undefined,
    pageAgentPreloadPath?: string,
    hooks: BrowserHostHooks = {},
  ) {
    this.#window = window;
    this.#registry = registry;
    this.#onChange = onChange;
    this.#onBrowserCommand = onBrowserCommand;
    this.#adBlock = hooks.adBlock;
    this.#allowDevTools = hooks.allowDevTools === true;
    this.#authenticationPreloadPath = hooks.authenticationPreloadPath;
    this.#authenticationUserAgent = hooks.authenticationUserAgent;
    this.#chromeCompatibility = hooks.chromeCompatibility;
    this.#onAccountStateMayHaveChanged = hooks.onAccountStateMayHaveChanged ?? (() => undefined);
    this.#onHistoryVisit = hooks.onHistoryVisit ?? (() => undefined);
    this.#onSessionConfigured = hooks.onSessionConfigured ?? (() => undefined);
    this.#readCandidateProfileSnapshot = hooks.readCandidateProfileSnapshot ?? (() => Promise.resolve(null));
    this.#permissionStore = hooks.permissionStore;
    this.#pageAgentPreloadPath = pageAgentPreloadPath;
    ipcMain.on(PAGE_AGENT_IPC.response, this.#onPageAgentResponse);
  }

  async initialize(): Promise<void> {
    this.#document = await this.#registry.read();
    this.#focus = initialSpaceFocus(this.#document);
    if (this.#permissionStore) {
      const liveSpaceIds = new Set(this.#document.spaces.map((space) => space.id));
      const stored = await this.#permissionStore.read();
      for (const entry of stored.entries) {
        if (!liveSpaceIds.has(entry.spaceId)) continue;
        this.#permissionDecisions.set(permissionKey(partitionForSpace(entry.spaceId), entry.scope, entry.origin), entry.allowed);
      }
    }
    this.#onChange();
  }

  spaces(): readonly AccountSpace[] {
    return this.#document.spaces;
  }

  operationalRoster(): OperationalRoster {
    return {
      hhSpaceIds: [...this.#document.operationalRoster.hhSpaceIds],
      deepseekSpaceIds: [...this.#document.operationalRoster.deepseekSpaceIds],
    };
  }

  async readSavedCandidateProfile(): Promise<CandidateProfile | null> {
    return parseSavedCandidateProfile(await this.#readCandidateProfileSnapshot());
  }

  focus(): SpaceFocusState {
    return this.#focus;
  }

  userVisibleSpaceId(): string | null {
    if (this.#bounds.width <= 0 || this.#bounds.height <= 0) return null;
    const resident = this.#selectedTabId ? this.#views.get(this.#selectedTabId) : undefined;
    return resident && !resident.view.webContents.isDestroyed() ? resident.spaceId : null;
  }

  cancelAccountSpaceInspections(): void {
    this.#healthInspectionGeneration += 1;
    this.#hhIdentityProbes.clear();
  }

  async hhSubjectKey(spaceId: string): Promise<string | null> {
    this.#assertBackgroundWorkAvailable();
    const space = this.#space(spaceId);
    if (space.kind !== "hh") return null;
    const generation = this.#healthInspectionGeneration;
    return (await this.#inspectHhIdentity(space, generation)).subjectKey;
  }

  residentSpaceIds(): string[] {
    return [...new Set([...this.#views.values()].map((resident) => resident.spaceId))];
  }

  openSpaceIds(): string[] {
    return [...new Set(this.#tabOrder.map((tabId) => this.#views.get(tabId)?.spaceId).filter((spaceId): spaceId is string => Boolean(spaceId)))];
  }

  tabs(): BrowserTab[] {
    return this.#tabOrder.map((tabId) => this.#tab(tabId));
  }

  async showRuntimeTarget(kind: AccountSpaceKind, spaceId: string, url: string, pageTarget: PageAgentTarget = kind): Promise<number> {
    const space = this.#runtimeSpace(kind, spaceId);
    if (!isRuntimeTarget(kind, url, pageTarget)) throw new Error("runtime_target_blocked");
    let resident = [...this.#views.values()].find((candidate) => candidate.spaceId === space.id
      && !candidate.view.webContents.isDestroyed()
      && (sameDocumentUrl(candidate.view.webContents.getURL(), url)
        || (pageTarget === "google_forms" && googleFormIdFromUrl(candidate.view.webContents.getURL()) === googleFormIdFromUrl(url))));
    resident ??= await this.#createTab(space, url, true);
    if (this.#selectedTabId !== resident.tabId) await this.#selectTab(resident.tabId);
    resident.view.webContents.focus();
    await waitForRuntimeTarget(resident.view.webContents, kind, pageTarget, 30_000);
    return resident.view.webContents.id;
  }

  async showRuntimeContents(webContentsId: number): Promise<void> {
    const resident = [...this.#views.values()].find((candidate) => !candidate.view.webContents.isDestroyed() && candidate.view.webContents.id === webContentsId);
    if (!resident) throw new Error("runtime_page_unavailable");
    if (this.#selectedTabId !== resident.tabId) await this.#selectTab(resident.tabId);
    resident.view.webContents.focus();
  }

  selectedTabId(): string | null {
    return this.#selectedTabId;
  }

  execution(): BrowserExecutionActivity | null {
    return this.#executionActivity ? { ...this.#executionActivity } : null;
  }

  recentlyClosedTabs(): number {
    return this.#closedTabs.length;
  }

  spaceIdForWebContents(webContents: WebContents): string | null {
    for (const resident of this.#views.values()) if (resident.view.webContents.id === webContents.id) return resident.spaceId;
    for (const owned of this.#runtimeOwnedViews.values()) if (owned.view.webContents.id === webContents.id) return owned.spaceId;
    for (const [spaceId, windows] of this.#childWindows) {
      for (const window of windows) if (window.webContents.id === webContents.id) return spaceId;
    }
    return null;
  }

  navigation(): DesktopNavigationState | null {
    const resident = this.#selectedTabId ? this.#views.get(this.#selectedTabId) : undefined;
    if (!resident || resident.view.webContents.isDestroyed()) return null;
    const webContents = resident.view.webContents;
    const history = webContents.navigationHistory;
    const activeIndex = history.getActiveIndex();
    const historyEntries = history.getAllEntries();
    const historyStart = Math.max(0, activeIndex - 20);
    const historyEnd = Math.min(historyEntries.length, activeIndex + 21);
    return {
      canGoBack: history.canGoBack(),
      canGoForward: history.canGoForward(),
      isLoading: webContents.isLoadingMainFrame(),
      title: webContents.getTitle() || this.#space(resident.spaceId).label,
      url: webContents.getURL(),
      zoomFactor: webContents.getZoomFactor(),
      history: historyEntries.slice(historyStart, historyEnd).map((entry, offset) => {
        const index = historyStart + offset;
        return { index, title: entry.title || entry.url, url: entry.url, current: index === activeIndex };
      }),
      find: resident.findResult,
      ...(resident.failure ? { failure: projectFailure(resident.failure) } : {}),
    };
  }

  selectedCredentialContext(): { spaceId: string; origin: string } {
    const resident = this.#selectedTabId ? this.#views.get(this.#selectedTabId) : undefined;
    if (!resident || resident.view.webContents.isDestroyed()) throw new Error("space_not_found");
    const url = new URL(resident.view.webContents.getURL());
    if ((url.protocol !== "https:" && url.protocol !== "http:") || !isAllowedSpaceUrl(url.href)) throw new Error("credential_origin_unavailable");
    return { spaceId: resident.spaceId, origin: url.origin };
  }

  selectedSiteInfo(): BrowserSiteInfo {
    const resident = this.#selectedTabId ? this.#views.get(this.#selectedTabId) : undefined;
    if (!resident || resident.view.webContents.isDestroyed()) throw new Error("space_not_found");
    const url = new URL(resident.view.webContents.getURL());
    if (!isAllowedSpaceUrl(url.href)) throw new Error("navigation_blocked");
    const prefix = `${partitionForSpace(resident.spaceId)}|${url.origin}|`;
    const permissions = [...this.#permissionDecisions.entries()]
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, allowed]) => ({ label: permissionScopeLabel(key.slice(prefix.length)), allowed }))
      .sort((left, right) => left.label.localeCompare(right.label, "ru"));
    return {
      origin: url.origin,
      hostname: url.hostname,
      usesEncryptedTransport: url.protocol === "https:",
      permissions,
    };
  }

  async resetSelectedSitePermissions(): Promise<void> {
    const info = this.selectedSiteInfo();
    const resident = this.#requireTab(this.#selectedTabId!);
    const prefix = `${partitionForSpace(resident.spaceId)}|${info.origin}|`;
    this.#invalidatePermissionPrompts(resident.spaceId, info.origin);
    await this.#permissionStore?.deleteOrigin(resident.spaceId, info.origin);
    for (const key of this.#permissionDecisions.keys()) if (key.startsWith(prefix)) this.#permissionDecisions.delete(key);
    this.#onChange();
  }

  async clearSelectedSiteData(): Promise<void> {
    const info = this.selectedSiteInfo();
    const resident = this.#requireTab(this.#selectedTabId!);
    await resident.view.webContents.session.clearData({
      origins: [info.origin],
      originMatchingMode: "origin-in-all-contexts",
      dataTypes: ["backgroundFetch", "cache", "cookies", "fileSystems", "indexedDB", "localStorage", "serviceWorkers", "webSQL"],
    });
    await this.resetSelectedSitePermissions();
    resident.view.webContents.reload();
  }

  async fillCredential(expected: { spaceId: string; origin: string }, credential: { username: string; password: string }): Promise<void> {
    const context = this.selectedCredentialContext();
    if (context.spaceId !== expected.spaceId || context.origin !== expected.origin) throw new Error("credential_origin_changed");
    const resident = this.#selectedTabId ? this.#views.get(this.#selectedTabId) : undefined;
    if (!resident || resident.view.webContents.isDestroyed()) throw new Error("space_not_found");
    const result = await resident.view.webContents.executeJavaScript(credentialFillScript(expected.origin, credential), true) as { filled?: unknown };
    if (result?.filled !== true) throw new Error("credential_fields_not_found");
  }

  async createSpace(input: CreateAccountSpaceInput, { bindRuntimeIfEmpty = true }: { bindRuntimeIfEmpty?: boolean } = {}): Promise<void> {
    const now = new Date().toISOString();
    const space: AccountSpace = {
      id: randomUUID(),
      kind: input.kind,
      label: input.label ?? defaultSpaceLabel(input.kind, this.#document.spaces),
      createdAt: now,
      lastUsedAt: now,
    };
    this.#document = { ...this.#document, spaces: [...this.#document.spaces, space] };
    this.#focus = selectVisibleSpace(this.#focus, space.id, this.#document.spaces);
    if (bindRuntimeIfEmpty && space.kind === "hh" && !this.#focus.hhSpaceId) this.#focus = bindRuntimeSpace(this.#focus, { kind: "hh", spaceId: space.id }, this.#document.spaces);
    if (bindRuntimeIfEmpty && space.kind === "deepseek" && !this.#focus.deepseekSpaceId) this.#focus = bindRuntimeSpace(this.#focus, { kind: "deepseek", spaceId: space.id }, this.#document.spaces);
    await this.#persist();
    try {
      await this.#createTab(space, homeUrlForSpace(space.kind), true);
    } catch (error) {
      this.#focus = selectVisibleSpace(this.#focus, null, this.#document.spaces);
      throw error;
    }
  }

  async selectSpace(spaceId: string | null): Promise<void> {
    if (!spaceId) {
      await this.#selectTab(null);
      return;
    }
    const space = this.#space(spaceId);
    await this.#touchSpace(space.id);
    const existing = [...this.#views.values()]
      .filter((resident) => resident.spaceId === space.id && !resident.view.webContents.isDestroyed())
      .sort((left, right) => right.lastTouchedAt - left.lastTouchedAt)[0];
    if (existing) {
      if (!this.#tabOrder.includes(existing.tabId)) this.#tabOrder.push(existing.tabId);
      await this.#selectTab(existing.tabId);
    }
    else await this.#createTab(space, homeUrlForSpace(space.kind), true);
  }

  async manageTabs(action: BrowserTabAction): Promise<void> {
    if (action.type === "select-contents") {
      await this.showRuntimeContents(action.webContentsId);
      return;
    }
    if (action.type === "new") {
      const space = this.#space(action.spaceId);
      await this.#createTab(space, action.url ?? homeUrlForSpace(space.kind), action.background !== true);
      return;
    }
    if (action.type === "reopen") {
      const closed = this.#closedTabs.pop();
      if (!closed) return;
      const space = this.#space(closed.spaceId);
      await this.#createTab(space, closed.url, true);
      return;
    }
    const resident = this.#requireTab(action.tabId);
    if (action.type === "select") await this.#selectTab(resident.tabId);
    if (action.type === "close") await this.#closeTab(resident.tabId, true);
    if (action.type === "reload") {
      if (this.#executingResidentTabIds.has(resident.tabId)) throw new Error("browser_execution_busy");
      resident.view.webContents.reload();
    }
    if (action.type === "duplicate") await this.#createTab(this.#space(resident.spaceId), resident.view.webContents.getURL(), true);
    if (action.type === "toggle-muted") resident.view.webContents.setAudioMuted(!resident.view.webContents.isAudioMuted());
    if (action.type === "move") this.#moveTab(resident.tabId, action.toIndex);
    if (action.type === "close-other") {
      for (const tabId of [...this.#tabOrder]) if (tabId !== resident.tabId) await this.#closeTab(tabId, true);
      await this.#selectTab(resident.tabId);
    }
    if (action.type === "close-right") {
      const index = this.#tabOrder.indexOf(resident.tabId);
      for (const tabId of this.#tabOrder.slice(index + 1)) await this.#closeTab(tabId, true);
    }
    resident.lastTouchedAt = Date.now();
    this.#onChange();
  }

  async setRuntimeBinding(input: RuntimeBindingInput): Promise<void> {
    this.#focus = bindRuntimeSpace(this.#focus, input, this.#document.spaces);
    await this.#persist();
    this.#onChange();
  }

  async setOperationalRoster(input: OperationalRosterInput, syncRuntimeBindings: boolean): Promise<void> {
    this.#document = {
      ...this.#document,
      operationalRoster: { hhSpaceIds: [...input.hhSpaceIds], deepseekSpaceIds: [...input.deepseekSpaceIds] },
    };
    if (syncRuntimeBindings) this.#syncPrimaryRuntimeBindings();
    await this.#persist();
    this.#onChange();
  }

  async applyOperationalRosterBindings(): Promise<void> {
    const before = `${this.#focus.hhSpaceId ?? ""}|${this.#focus.deepseekSpaceId ?? ""}`;
    this.#syncPrimaryRuntimeBindings();
    if (`${this.#focus.hhSpaceId ?? ""}|${this.#focus.deepseekSpaceId ?? ""}` === before) return;
    await this.#persist();
    this.#onChange();
  }

  async closeSpace(spaceId: string): Promise<void> {
    const space = this.#space(spaceId);
    const tabId = this.#focus.selectedSpaceId === space.id
      ? this.#selectedTabId
      : this.#tabOrder.find((candidate) => this.#views.get(candidate)?.spaceId === space.id) ?? null;
    if (tabId) await this.#closeTab(tabId, true);
  }

  async deleteSpace(spaceId: string): Promise<void> {
    const parsedSpaceId = parseSpaceId(spaceId);
    if (this.#isSpaceExecuting(parsedSpaceId)) throw new Error("browser_execution_busy");
    this.#invalidatePermissionPrompts(parsedSpaceId);
    this.#healthInspectionGeneration += 1;
    this.#hhIdentityProbes.clear();
    this.#lastDeepSeekInspections.delete(parsedSpaceId);
    for (const resident of [...this.#views.values()]) if (resident.spaceId === parsedSpaceId) this.#teardownView(resident);
    this.#tabOrder = this.#tabOrder.filter((tabId) => this.#views.has(tabId));
    if (this.#focus.selectedSpaceId === parsedSpaceId) {
      this.#selectedTabId = null;
      this.#focus = selectVisibleSpace(this.#focus, null, this.#document.spaces);
    }
    this.#destroyChildWindows(parsedSpaceId);
    this.#releaseRuntimeOwners((owned) => owned.spaceId === parsedSpaceId);
    for (const [view, runtimeSpaceId] of [...this.#runtimeViewSpaceIds]) if (runtimeSpaceId === parsedSpaceId) this.#closeRuntimeView(view);
    await session.fromPartition(partitionForSpace(parsedSpaceId), { cache: true }).clearData();
    await this.#permissionStore?.deleteSpace(parsedSpaceId);
    const partitionPrefix = `${partitionForSpace(parsedSpaceId)}|`;
    for (const key of this.#permissionDecisions.keys()) if (key.startsWith(partitionPrefix)) this.#permissionDecisions.delete(key);
    this.#document = {
      ...this.#document,
      spaces: this.#document.spaces.filter((candidate) => candidate.id !== parsedSpaceId),
      operationalRoster: {
        hhSpaceIds: this.#document.operationalRoster.hhSpaceIds.filter((id) => id !== parsedSpaceId),
        deepseekSpaceIds: this.#document.operationalRoster.deepseekSpaceIds.filter((id) => id !== parsedSpaceId),
      },
      deepSeekHealthBySpaceId: Object.fromEntries(Object.entries(this.#document.deepSeekHealthBySpaceId).filter(([id]) => id !== parsedSpaceId)),
    };
    if (this.#focus.hhSpaceId === parsedSpaceId) this.#focus = bindRuntimeSpace(this.#focus, { kind: "hh", spaceId: null }, this.#document.spaces);
    if (this.#focus.deepseekSpaceId === parsedSpaceId) this.#focus = bindRuntimeSpace(this.#focus, { kind: "deepseek", spaceId: null }, this.#document.spaces);
    await this.#persist({ mirrorBackup: true });
    this.#onChange();
  }

  focusSelectedPage(): void {
    const resident = this.#selectedTabId ? this.#views.get(this.#selectedTabId) : undefined;
    resident?.view.webContents.focus();
  }

  repaintSelectedPage(): void {
    const resident = this.#selectedTabId ? this.#views.get(this.#selectedTabId) : undefined;
    if (!resident || resident.view.webContents.isDestroyed()) return;
    this.#applyBounds();
    resident.view.webContents.invalidate();
  }

  toggleSelectedDevTools(): void {
    const resident = this.#selectedTabId ? this.#views.get(this.#selectedTabId) : undefined;
    if (!resident || resident.view.webContents.isDestroyed()) throw new Error("space_not_found");
    resident.view.webContents.toggleDevTools();
  }

  setBounds(bounds: BrowserBounds): void {
    const [windowWidth, windowHeight] = this.#window.getContentSize();
    const x = Math.min(bounds.x, windowWidth);
    const y = Math.min(bounds.y, windowHeight);
    this.#bounds = {
      x,
      y,
      width: Math.min(bounds.width, Math.max(0, windowWidth - x)),
      height: Math.min(bounds.height, Math.max(0, windowHeight - y)),
    };
    this.#applyBounds();
  }

  async navigate(action: NavigationAction): Promise<void> {
    const resident = this.#selectedTabId ? this.#views.get(this.#selectedTabId) : undefined;
    if (!resident) throw new Error("space_not_found");
    if (this.#executingResidentTabIds.has(resident.tabId)) throw new Error("browser_execution_busy");
    const webContents = resident.view.webContents;
    if (action === "back" && webContents.navigationHistory.canGoBack()) webContents.navigationHistory.goBack();
    if (action === "forward" && webContents.navigationHistory.canGoForward()) webContents.navigationHistory.goForward();
    if (action === "reload") webContents.reload();
    if (action === "force-reload") webContents.reloadIgnoringCache();
    if (action === "stop") webContents.stop();
    if (action === "retry" && !resident.failureController?.retry()) webContents.reload();
    if (action === "home") await webContents.loadURL(homeUrlForSpace(this.#space(resident.spaceId).kind));
    resident.lastTouchedAt = Date.now();
    this.#onChange();
  }

  async navigateTo(url: string): Promise<void> {
    const resident = this.#selectedTabId ? this.#views.get(this.#selectedTabId) : undefined;
    if (!resident) throw new Error("space_not_found");
    if (this.#executingResidentTabIds.has(resident.tabId)) throw new Error("browser_execution_busy");
    if (!isAllowedSpaceUrl(url)) throw new Error("navigation_blocked");
    await resident.view.webContents.loadURL(url);
    resident.lastTouchedAt = Date.now();
    this.#onChange();
  }

  async performBrowserAction(action: Exclude<BrowserAction, { type: "open-downloads" | "theme" | "screenshot" | "fullscreen" | "toggle-devtools" }>): Promise<void> {
    const resident = this.#selectedTabId ? this.#views.get(this.#selectedTabId) : undefined;
    if (!resident || resident.view.webContents.isDestroyed()) throw new Error("space_not_found");
    if (this.#executingResidentTabIds.has(resident.tabId) || (action.type === "clear-data" && this.#isSpaceExecuting(resident.spaceId))) throw new Error("browser_execution_busy");
    const webContents = resident.view.webContents;
    if (action.type === "zoom") {
      webContents.setZoomFactor(action.direction === "reset" ? 1 : nextZoomFactor(webContents.getZoomFactor(), action.direction === "in" ? 1 : -1));
    } else if (action.type === "find") {
      webContents.findInPage(action.query, { forward: action.forward, findNext: action.findNext });
    } else if (action.type === "stop-find") {
      webContents.stopFindInPage("clearSelection");
      resident.findResult = null;
    } else if (action.type === "history") {
      if (action.index >= webContents.navigationHistory.length()) throw new Error("invalid_browser_action");
      await webContents.navigationHistory.goToIndex(action.index);
    } else if (action.type === "print") {
      await printPage(webContents);
    } else if (action.type === "save-page") {
      await this.#savePage(webContents);
    } else if (action.type === "clear-data") {
      this.#invalidatePermissionPrompts(resident.spaceId);
      await webContents.session.clearData();
      await this.#permissionStore?.deleteSpace(resident.spaceId);
      const partitionPrefix = `${partitionForSpace(resident.spaceId)}|`;
      for (const key of this.#permissionDecisions.keys()) if (key.startsWith(partitionPrefix)) this.#permissionDecisions.delete(key);
      webContents.navigationHistory.clear();
      resident.findResult = null;
      await webContents.loadURL(homeUrlForSpace(this.#space(resident.spaceId).kind));
    }
    resident.lastTouchedAt = Date.now();
    this.#onChange();
  }

  async captureSelectedPage(): Promise<Buffer> {
    const resident = this.#selectedTabId ? this.#views.get(this.#selectedTabId) : undefined;
    if (!resident || resident.view.webContents.isDestroyed()) throw new Error("space_not_found");
    return (await resident.view.webContents.capturePage()).toPNG();
  }

  async getBoundPage(kind: AccountSpaceKind, spaceId?: string, preferredWebContentsId?: number): Promise<{ tabId: number; url: string; title: string; active: boolean; loading: boolean }> {
    if (kind === "hh" && !spaceId) await this.#adoptHhSpaceForRuntime();
    const space = this.#runtimeSpace(kind, spaceId);
    const preferred = preferredWebContentsId === undefined ? undefined : [...this.#views.values()].find((candidate) => candidate.spaceId === space.id
      && !candidate.view.webContents.isDestroyed()
      && candidate.view.webContents.id === preferredWebContentsId);
    const resident = preferred ?? await this.#ensureView(space);
    return {
      tabId: resident.view.webContents.id,
      url: resident.view.webContents.getURL(),
      title: resident.view.webContents.getTitle(),
      active: this.#focus.selectedSpaceId === space.id,
      loading: resident.view.webContents.isLoadingMainFrame(),
    };
  }

  async openFreshBoundPage(kind: AccountSpaceKind, targetUrl: string, spaceId?: string): Promise<{ tabId: number; url: string; title: string; active: boolean; loading: boolean }> {
    if (kind === "hh" && !spaceId) await this.#adoptHhSpaceForRuntime();
    const space = this.#runtimeSpace(kind, spaceId);
    const resident = await this.#createTab(space, targetUrl, false);
    return {
      tabId: resident.view.webContents.id,
      url: resident.view.webContents.getURL(),
      title: resident.view.webContents.getTitle(),
      active: false,
      loading: resident.view.webContents.isLoadingMainFrame(),
    };
  }

  async closeBoundPage(kind: AccountSpaceKind, webContentsId: number, spaceId?: string): Promise<void> {
    const space = this.#runtimeSpace(kind, spaceId);
    const resident = [...this.#views.values()].find((candidate) => candidate.spaceId === space.id
      && !candidate.view.webContents.isDestroyed()
      && candidate.view.webContents.id === webContentsId);
    if (resident) await this.#closeTab(resident.tabId, false);
  }

  async getBoundPages(kind: AccountSpaceKind, spaceId?: string): Promise<Array<{ tabId: number; url: string; title: string; active: boolean; loading: boolean }>> {
    if (kind === "hh" && !spaceId) await this.#adoptHhSpaceForRuntime();
    const space = this.#runtimeSpace(kind, spaceId);
    await this.#ensureView(space);
    return this.#tabOrder
      .map((tabId) => this.#views.get(tabId))
      .filter((resident): resident is ResidentView => Boolean(resident?.spaceId === space.id && !resident.view.webContents.isDestroyed()))
      .map((resident) => ({
        tabId: resident.view.webContents.id,
        url: resident.view.webContents.getURL(),
        title: resident.view.webContents.getTitle(),
        active: resident.tabId === this.#selectedTabId,
        loading: resident.view.webContents.isLoadingMainFrame(),
      }));
  }

  async showBoundSpace(kind: AccountSpaceKind, spaceId?: string): Promise<void> {
    await this.selectSpace(this.#runtimeSpace(kind, spaceId).id);
  }

  async showBoundPage(kind: AccountSpaceKind, webContentsId: number, spaceId?: string): Promise<void> {
    const space = this.#runtimeSpace(kind, spaceId);
    const resident = [...this.#views.values()].find((candidate) => candidate.spaceId === space.id
      && !candidate.view.webContents.isDestroyed()
      && candidate.view.webContents.id === webContentsId);
    if (!resident) throw new Error("runtime_bound_page_missing");
    if (!this.#tabOrder.includes(resident.tabId)) this.#tabOrder.push(resident.tabId);
    await this.#selectTab(resident.tabId);
  }

  async inspectAccountSpaces(onProgress?: (health: AccountSpaceHealth) => void): Promise<AccountSpaceHealth[]> {
    return this.#inspectSpaces(this.#document.spaces, onProgress);
  }

  cachedDeepSeekSpaces(maxAgeMs: number): DeepSeekSpaceInspection[] {
    if (!Number.isFinite(maxAgeMs) || maxAgeMs < 0) return [];
    const now = Date.now();
    return this.#document.spaces
      .filter((space) => space.kind === "deepseek")
      .flatMap((space): DeepSeekSpaceInspection[] => {
        if ([...this.#runtimeOwnedViews.values()].some((owned) => {
            const contents = (owned.view as WebContentsView & { webContents?: WebContents }).webContents;
            return owned.spaceId === space.id && Boolean(contents && !contents.isDestroyed());
          })) {
          return [{ spaceId: space.id, label: space.label, status: "busy", reason: "generation_in_progress" }];
        }
        const persisted = this.#document.deepSeekHealthBySpaceId[space.id];
        const live = this.#lastDeepSeekInspections.get(space.id);
        const liveCheckedAt = live?.checkedAt ? Date.parse(live.checkedAt) : Number.NaN;
        const persistedChangedAt = persisted ? Date.parse(persisted.changedAt) : Number.NaN;
        if (live && Number.isFinite(liveCheckedAt) && liveCheckedAt <= now && (!persisted || liveCheckedAt >= persistedChangedAt)) {
          if (now - liveCheckedAt > maxAgeMs) return [];
          return [{ spaceId: space.id, label: space.label, ...deepSeekInspectionStatus(live) }];
        }
        if (!persisted) return [];
        if (!Number.isFinite(persistedChangedAt) || persistedChangedAt > now) return [];
        if (persisted.state === "cooldown") {
          if (!persisted.retryAt || Date.parse(persisted.retryAt) <= now) return [];
        } else if (now - persistedChangedAt > maxAgeMs) {
          return [];
        }
        return [{
          spaceId: space.id,
          label: space.label,
          ...deepSeekInspectionStatus(healthWithPersisted(space, persisted, persisted.changedAt)),
        }];
      });
  }

  async inspectDeepSeekSpaces(): Promise<DeepSeekSpaceInspection[]> {
    const spaces = this.#document.spaces.filter((candidate) => candidate.kind === "deepseek");
    const health = await this.#inspectSpaces(spaces);
    return health.map((inspection) => ({
      spaceId: inspection.spaceId,
      label: this.#space(inspection.spaceId).label,
      ...deepSeekInspectionStatus(inspection),
    }));
  }

  async cancelPageAgentJobs(input: {
    sessionId: string;
    controlEpoch: number;
    cancellationKeys?: string[];
    reason: "pause_session" | "restart_session";
  }): Promise<void> {
    this.#pageAgentJobs.cancelSession(input);
    this.#releaseRuntimeOwners((owned) => owned.sessionId === input.sessionId && (
      input.controlEpoch === Number.MAX_SAFE_INTEGER
      || owned.controlEpoch === undefined
      || owned.controlEpoch < input.controlEpoch
    ));
    await Promise.resolve();
  }

  suspendBackgroundWork(): void {
    this.#backgroundWorkSuspended = true;
    this.#healthInspectionGeneration += 1;
    this.#hhIdentityProbes.clear();
    this.#pageAgentJobs.cancelAll("pause_session");
    this.#releaseRuntimeOwners(() => true);
    for (const view of [...this.#runtimeViews]) this.#closeRuntimeView(view);
  }

  resumeBackgroundWork(): void {
    if (this.#disposed || this.#terminalSafeMode) return;
    this.#backgroundWorkSuspended = false;
  }

  enterTerminalSafeMode(): void {
    if (this.#terminalSafeMode) return;
    this.#terminalSafeMode = true;
    this.#invalidatePermissionPrompts();
    this.suspendBackgroundWork();
    for (const resident of [...this.#views.values()]) this.#teardownView(resident);
    this.#tabOrder = [];
    this.#selectedTabId = null;
    this.#attachedTabId = null;
    for (const spaceId of [...this.#childWindows.keys()]) this.#destroyChildWindows(spaceId);
  }

  runBridge(kind: AccountSpaceKind, targetUrl: string | null, envelope: BridgeJobEnvelope, ownerKey?: string, spaceId?: string, pageTarget: PageAgentTarget = kind, passive = false): Promise<BridgeJobResultRecord> {
    return this.#runBridge(kind, targetUrl, envelope, ownerKey, spaceId, pageTarget, false, undefined, passive);
  }

  runVisibleBridge(kind: AccountSpaceKind, targetUrl: string | null, envelope: BridgeJobEnvelope, spaceId?: string, pageTarget: PageAgentTarget = kind, workSlot?: BrowserVisibleWorkSlot): Promise<BridgeJobResultRecord> {
    return this.#runBridge(kind, targetUrl, envelope, undefined, spaceId, pageTarget, true, workSlot);
  }

  detachVisibleWorkSlot(webContentsId: number): void {
    const resident = [...this.#views.values()].find((candidate) => !candidate.view.webContents.isDestroyed() && candidate.view.webContents.id === webContentsId);
    if (resident) resident.workSlot = undefined;
  }

  async #runBridge(kind: AccountSpaceKind, targetUrl: string | null, envelope: BridgeJobEnvelope, ownerKey: string | undefined, spaceId: string | undefined, pageTarget: PageAgentTarget, visible: boolean, workSlot?: BrowserVisibleWorkSlot, passive = false): Promise<BridgeJobResultRecord> {
    if (this.#disposed) throw new Error("page_agent_disposed");
    if (this.#terminalSafeMode) throw new Error("browser_terminal_safe_mode");
    if (this.#backgroundWorkSuspended) throw new Error("browser_background_work_suspended");
    this.#pageAgentJobs.assertCanStart(envelope);
    if (!this.#pageAgentPreloadPath) throw new Error("page_agent_unavailable");
    if (passive && !ownerKey) throw new Error("runtime_passive_owner_required");
    const space = this.#runtimeSpace(kind, spaceId);
    let executionStarted = false;
    let resident: ResidentView | undefined;
    let runtimeView: WebContentsView | undefined;
    let executionContents: WebContents | undefined;
    let visibleActivity: BrowserExecutionActivity | null = null;
    const deadline = Date.now() + Math.max(1, envelope.timeoutMs);
    const preparation = this.#pageAgentJobs.prepare(
      envelope,
      () => executionContents?.id ?? resident?.view.webContents.id ?? null,
      () => {
      const contents = executionContents ?? resident?.view.webContents;
      if (contents && !contents.isDestroyed()) contents.stop();
      },
    );
    try {
      if (!passive) {
        this.#beginSpaceExecution(space.id, visible);
        executionStarted = true;
        this.#onChange();
      }
      const scopedOwnerKey = !visible && ownerKey ? `${space.id}:${ownerKey}` : null;
      const existingOwned = scopedOwnerKey ? this.#runtimeOwnedViews.get(scopedOwnerKey) : undefined;
      resident = [...this.#views.values()].find((candidate) => candidate.spaceId === space.id
        && !candidate.view.webContents.isDestroyed()
        && candidate.view.webContents.id === envelope.tabId);
      // Stateful hidden workers deliberately have a different WebContents id
      // from the visible account tab cached by the runtime adapter. The owner,
      // not that stale visible tab id, is the identity of the active workflow page.
      if (!targetUrl && envelope.tabId > 0 && !resident && !existingOwned) throw new Error("page_agent_tab_not_found");
      if (visible && targetUrl) {
        resident ??= workSlot
          ? [...this.#views.values()].find((candidate) => candidate.spaceId === space.id && candidate.workSlot === workSlot && !candidate.view.webContents.isDestroyed())
          : [...this.#views.values()].find((candidate) => candidate.spaceId === space.id
            && !candidate.view.webContents.isDestroyed()
            && (sameDocumentUrl(candidate.view.webContents.getURL(), targetUrl)
              || (pageTarget === "google_forms" && googleFormIdFromUrl(candidate.view.webContents.getURL()) === googleFormIdFromUrl(targetUrl))));
        if (!resident) {
          resident = await this.#createTab(space, targetUrl, true);
          resident.workSlot = workSlot;
        }
        if (!this.#tabOrder.includes(resident.tabId)) this.#tabOrder.push(resident.tabId);
        if (this.#selectedTabId !== resident.tabId) await this.#selectTab(resident.tabId);
      }
      resident ??= targetUrl
        ? [...this.#views.values()].find((candidate) => candidate.spaceId === space.id && !candidate.view.webContents.isDestroyed() && sameDocumentUrl(candidate.view.webContents.getURL(), targetUrl))
        : undefined;
      if (scopedOwnerKey) resident = undefined;
      if (!passive && resident) this.#setExecutingResident(resident, true);
      if (!scopedOwnerKey) {
        resident ??= await this.#ensureView(space);
        if (!passive) this.#setExecutingResident(resident, true);
      }
      if (visible) {
        if (!resident) throw new Error("runtime_page_unavailable");
        if (!this.#tabOrder.includes(resident.tabId)) this.#tabOrder.push(resident.tabId);
        if (this.#selectedTabId !== resident.tabId) await this.#selectTab(resident.tabId);
      }
      if (resident) resident.lastTouchedAt = Date.now();
      if (targetUrl && !isRuntimeTarget(kind, targetUrl, pageTarget)) throw new Error("runtime_target_blocked");
      if (visible) {
        if (!resident) throw new Error("runtime_page_unavailable");
        visibleActivity = {
          tabId: resident.tabId,
          spaceId: space.id,
          target: pageTarget,
          workItemId: envelope.cancellation.cancellationKey ?? envelope.correlationId,
          sessionId: envelope.sessionId,
          commandId: envelope.commandId,
          url: targetUrl ?? resident.view.webContents.getURL(),
          startedAt: new Date().toISOString(),
        };
        this.#executionActivity = visibleActivity;
        this.#onChange();
      }
      if (resident?.failure) {
        if (!resident.failure.retryable) throw new Error(pageTarget === "deepseek" ? "deepseek_document_unavailable" : "runtime_page_unavailable");
        const currentUrl = resident.view.webContents.getURL();
        const recoveryUrl = targetUrl ?? (isRuntimeTarget(kind, currentUrl, pageTarget) ? currentUrl : homeUrlForSpace(kind));
        if (!isRuntimeTarget(kind, recoveryUrl, pageTarget)) throw new Error(pageTarget === "deepseek" ? "deepseek_document_unavailable" : "runtime_page_unavailable");
        try {
          await preparation.waitFor(resident.view.webContents.loadURL(recoveryUrl));
        } catch (error) {
          if (preparation.isFinished()) throw error;
          throw new Error(pageTarget === "deepseek" ? "deepseek_document_unavailable" : "runtime_page_unavailable");
        }
        resident.failure = null;
        resident.crashed = false;
        if (this.#selectedTabId === resident.tabId) await this.#showSelectedSpace();
      }
      if (visible) {
        if (!resident) throw new Error("runtime_page_unavailable");
        executionContents = resident.view.webContents;
        if (targetUrl && !sameDocumentUrl(executionContents.getURL(), targetUrl)) await preparation.waitFor(executionContents.loadURL(targetUrl));
        if (this.#selectedTabId !== resident.tabId) await this.#selectTab(resident.tabId);
        executionContents.focus();
      } else if (ownerKey) {
        if (!scopedOwnerKey) throw new Error("runtime_owned_page_missing");
        let owned = existingOwned;
        if (owned?.view.webContents.isDestroyed()) {
          this.#runtimeOwnedViews.delete(scopedOwnerKey);
          this.#closeRuntimeView(owned.view, false);
          owned = undefined;
        }
        if (!owned) {
          if (!targetUrl) throw new Error("runtime_owned_page_missing");
          const persistentSession = session.fromPartition(partitionForSpace(space.id), { cache: true });
          this.#configureSession(partitionForSpace(space.id), persistentSession, space.id);
          const view = new WebContentsView({ webPreferences: hiddenWebPreferences(persistentSession, this.#pageAgentPreloadPath) });
          executionContents = view.webContents;
          view.setBounds(VIRTUAL_PAGE_BOUNDS);
          this.#runtimeViews.add(view);
          this.#hostRuntimeView(view, space.id);
          owned = { ownerKey: scopedOwnerKey, sessionId: envelope.sessionId, spaceId: space.id, controlEpoch: envelope.controlEpoch, view };
          this.#runtimeOwnedViews.set(scopedOwnerKey, owned);
          const ownedContents = view.webContents;
          const ownedContentsId = ownedContents.id;
          const failOwned = (code: string, close: boolean) => {
            this.#failPageAgentWorkForContents(ownedContentsId, code);
            this.#releaseRuntimeOwner(scopedOwnerKey, close);
          };
          ownedContents.on("render-process-gone", () => failOwned("page_agent_renderer_gone", true));
          ownedContents.on("unresponsive", () => failOwned("page_agent_renderer_unresponsive", true));
          ownedContents.on("destroyed", () => failOwned("page_agent_web_contents_destroyed", false));
          await preparation.waitFor(this.#applyChromeCompatibility(ownedContents));
          this.#secureWebNavigation(ownedContents, persistentSession, space.id);
          ownedContents.setWindowOpenHandler(() => ({ action: "deny" }));
        }
        owned.controlEpoch = envelope.controlEpoch;
        executionContents = owned.view.webContents;
        if (targetUrl && !sameDocumentUrl(executionContents.getURL(), targetUrl)) await preparation.waitFor(executionContents.loadURL(targetUrl));
      } else {
        if (!resident) throw new Error("runtime_page_unavailable");
        if (kind === "deepseek" && targetUrl && !sameDocumentUrl(resident.view.webContents.getURL(), targetUrl)) {
          executionContents = resident.view.webContents;
          await preparation.waitFor(executionContents.loadURL(targetUrl));
        } else if (targetUrl && !sameDocumentUrl(resident.view.webContents.getURL(), targetUrl)) {
          const persistentSession = session.fromPartition(partitionForSpace(space.id), { cache: true });
          this.#configureSession(partitionForSpace(space.id), persistentSession, space.id);
          runtimeView = new WebContentsView({ webPreferences: hiddenWebPreferences(persistentSession, this.#pageAgentPreloadPath) });
          executionContents = runtimeView.webContents;
          runtimeView.setBounds(VIRTUAL_PAGE_BOUNDS);
          this.#runtimeViews.add(runtimeView);
          this.#hostRuntimeView(runtimeView, space.id);
          const ephemeralView = runtimeView;
          const ephemeralContents = ephemeralView.webContents;
          const ephemeralContentsId = ephemeralContents.id;
          const failEphemeral = (code: string) => {
            this.#failPageAgentWorkForContents(ephemeralContentsId, code);
            this.#closeRuntimeView(ephemeralView);
          };
          ephemeralContents.on("render-process-gone", () => failEphemeral("page_agent_renderer_gone"));
          ephemeralContents.on("unresponsive", () => failEphemeral("page_agent_renderer_unresponsive"));
          ephemeralContents.on("destroyed", () => this.#failPageAgentWorkForContents(ephemeralContentsId, "page_agent_web_contents_destroyed"));
          await preparation.waitFor(this.#applyChromeCompatibility(ephemeralContents));
          this.#secureWebNavigation(executionContents, persistentSession, space.id);
          executionContents.setWindowOpenHandler(() => ({ action: "deny" }));
          await preparation.waitFor(executionContents.loadURL(targetUrl));
        } else executionContents = resident.view.webContents;
      }
      if (!passive && resident && executionContents !== resident.view.webContents) this.#setExecutingResident(resident, false);
      if (!isRuntimeTarget(kind, executionContents.getURL(), pageTarget) || executionContents.isLoadingMainFrame()) {
        await preparation.waitFor(waitForRuntimeTarget(executionContents, kind, pageTarget, Math.max(1, deadline - Date.now() - 100)));
      }
      const remainingMs = Math.max(1, deadline - Date.now());
      const timedEnvelope = {
        ...envelope,
        timeoutMs: remainingMs,
        payload: envelope.payload && typeof envelope.payload === "object" && Object.hasOwn(envelope.payload, "timeoutMs")
          ? { ...envelope.payload as Record<string, unknown>, timeoutMs: remainingMs }
          : envelope.payload,
      };
      const runtimeEnvelope = executionContents.id === envelope.tabId ? timedEnvelope : {
        ...timedEnvelope,
        tabId: executionContents.id,
        frameMetadata: { ...timedEnvelope.frameMetadata, tabId: executionContents.id, url: executionContents.getURL() },
      };
      preparation.finish();
      const result = await this.#pageAgentJobs.send(executionContents, pageTarget, runtimeEnvelope);
      if (kind === "deepseek" && pageTarget === "deepseek") await this.#recordDeepSeekBridgeHealth(space.id, result);
      return result;
    } finally {
      preparation.finish();
      if (visibleActivity && this.#executionActivity === visibleActivity) this.#executionActivity = null;
      if (!passive && resident) this.#setExecutingResident(resident, false);
      if (runtimeView) {
        this.#closeRuntimeView(runtimeView);
      }
      if (executionStarted) this.#finishSpaceExecution(space.id);
      this.#evictIdleViews();
      if (!passive) this.#onChange();
    }
  }

  releaseBridgeOwner(kind: AccountSpaceKind, ownerKey: string, spaceId?: string): void {
    const space = this.#runtimeSpace(kind, spaceId);
    this.#releaseRuntimeOwner(`${space.id}:${ownerKey}`);
  }

  dispose(): void {
    this.#disposed = true;
    this.#invalidatePermissionPrompts();
    ipcMain.removeListener(PAGE_AGENT_IPC.response, this.#onPageAgentResponse);
    this.#pageAgentJobs.dispose();
    for (const runtimeView of this.#runtimeViews) {
      this.#closeRuntimeView(runtimeView);
    }
    this.#runtimeViews.clear();
    this.#runtimeOwnedViews.clear();
    this.#pendingPermissionPrompts.clear();
    for (const spaceId of [...this.#childWindows.keys()]) this.#destroyChildWindows(spaceId);
    for (const resident of [...this.#views.values()]) this.#teardownView(resident);
    this.#views.clear();
    this.#tabOrder = [];
    this.#selectedTabId = null;
    this.#attachedTabId = null;
  }

  async #showSelectedSpace(): Promise<void> {
    if (this.#attachedTabId) {
      const previous = this.#views.get(this.#attachedTabId);
      if (previous) this.#window.contentView.removeChildView(previous.view);
      this.#attachedTabId = null;
    }
    if (this.#terminalSafeMode) {
      this.#onChange();
      return;
    }
    if (!this.#selectedTabId) {
      this.#evictIdleViews();
      this.#onChange();
      return;
    }
    const resident = this.#requireTab(this.#selectedTabId);
    if (resident.failure) {
      this.#evictIdleViews();
      this.#onChange();
      return;
    }
    this.#window.contentView.addChildView(resident.view);
    this.#attachedTabId = resident.tabId;
    this.#applyBounds();
    this.#evictIdleViews();
    this.#onChange();
  }

  async #ensureView(space: AccountSpace): Promise<ResidentView> {
    const existing = [...this.#views.values()]
      .filter((resident) => resident.spaceId === space.id && !resident.view.webContents.isDestroyed())
      .sort((left, right) => right.lastTouchedAt - left.lastTouchedAt)[0];
    if (existing) {
      existing.lastTouchedAt = Date.now();
      return existing;
    }

    const resident = await this.#createResident(space, homeUrlForSpace(space.kind));
    this.#evictIdleViews();
    return resident;
  }

  async #inspectSpaces(spaces: readonly AccountSpace[], onProgress?: (health: AccountSpaceHealth) => void): Promise<AccountSpaceHealth[]> {
    this.#assertBackgroundWorkAvailable();
    if (!spaces.length) return [];
    const generation = this.#healthInspectionGeneration;
    const results = new Array<AccountSpaceHealth>(spaces.length);
    let nextIndex = 0;
    const worker = async () => {
      while (nextIndex < spaces.length && generation === this.#healthInspectionGeneration && !this.#disposed) {
        const index = nextIndex++;
        this.#assertBackgroundWorkAvailable(generation, spaces[index]!.id);
        const result = await this.#inspectSpace(spaces[index]!, generation);
        try {
          this.#assertBackgroundWorkAvailable(generation, spaces[index]!.id);
        } catch {
          return;
        }
        results[index] = result;
        onProgress?.(result);
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, spaces.length) }, worker));
    this.#assertBackgroundWorkAvailable(generation);
    return results;
  }

  #inspectHhIdentity(space: AccountSpace, generation: number): Promise<HhCanonicalIdentityInspection> {
    this.#assertBackgroundWorkAvailable(generation, space.id);
    const cached = this.#lastHhIdentityInspections.get(space.id);
    if (cached && Date.now() - cached.checkedAt < HH_IDENTITY_CACHE_MS) return Promise.resolve(cached.inspection);
    const existing = this.#hhIdentityProbes.get(space.id);
    if (existing) return existing;
    const pending = (async (): Promise<HhCanonicalIdentityInspection> => {
      this.#assertBackgroundWorkAvailable(generation, space.id);
      const residentContents = [...this.#views.values()]
        .filter((candidate) => candidate.spaceId === space.id && !candidate.view.webContents.isDestroyed() && isHhBrowserUrl(candidate.view.webContents.getURL()))
        .map((candidate) => candidate.view.webContents);
      const ownedContents = [...this.#runtimeOwnedViews.values()]
        .filter((candidate) => candidate.spaceId === space.id && !candidate.view.webContents.isDestroyed() && isHhBrowserUrl(candidate.view.webContents.getURL()))
        .map((candidate) => candidate.view.webContents);
      for (const contents of [...residentContents, ...ownedContents]) {
        try {
          const inspection = parseHhCanonicalIdentityProbe(await executeJavaScriptWithin(contents, HH_CANONICAL_IDENTITY_PROBE, HH_IDENTITY_SETTLE_TIMEOUT_MS));
          this.#assertBackgroundWorkAvailable(generation, space.id);
          if (inspection.status !== "unavailable") return inspection;
        } catch {
          this.#assertBackgroundWorkAvailable(generation, space.id);
          // The owned page may be between documents; the canonical probe below remains authoritative.
        }
      }
      this.#assertBackgroundWorkAvailable(generation, space.id);
      const partition = partitionForSpace(space.id);
      const persistentSession = session.fromPartition(partition, { cache: true });
      this.#configureSession(partition, persistentSession, space.id);
      const view = new WebContentsView({
        webPreferences: hiddenWebPreferences(persistentSession, undefined, this.#allowDevTools),
      });
      view.setBounds(VIRTUAL_PAGE_BOUNDS);
      this.#runtimeViews.add(view);
      this.#hostRuntimeView(view, space.id);
      try {
        await this.#configureProbeView(view, space.id, generation);
        await loadUrlWithin(view.webContents, HH_IDENTITY_URL, HH_IDENTITY_PROBE_TIMEOUT_MS);
        this.#assertBackgroundWorkAvailable(generation, space.id);
        if (view.webContents.isDestroyed() || !isHhBrowserUrl(view.webContents.getURL())) {
          return { status: "unavailable", reason: "wrong_origin", subjectKey: null };
        }
        const settleDeadline = Date.now() + HH_IDENTITY_SETTLE_TIMEOUT_MS;
        let inspection: HhCanonicalIdentityInspection;
        do {
          inspection = parseHhCanonicalIdentityProbe(await executeJavaScriptWithin(view.webContents, HH_CANONICAL_IDENTITY_PROBE, Math.max(1, settleDeadline - Date.now())));
          this.#assertBackgroundWorkAvailable(generation, space.id);
          if (inspection.status !== "unavailable" || inspection.reason !== "identity_unavailable") return inspection;
          await new Promise((resolve) => setTimeout(resolve, 200));
          this.#assertBackgroundWorkAvailable(generation, space.id);
        } while (!view.webContents.isDestroyed() && Date.now() < settleDeadline);
        return inspection;
      } catch {
        this.#assertBackgroundWorkAvailable(generation, space.id);
        return { status: "unavailable", reason: "probe_failed", subjectKey: null };
      } finally {
        this.#closeRuntimeView(view);
      }
    })().then(async (inspection) => {
      const resolved = await this.#rememberOrReuseHhSubject(space.id, inspection);
      if (resolved.status !== "unavailable") this.#lastHhIdentityInspections.set(space.id, { checkedAt: Date.now(), inspection: resolved });
      return resolved;
    }).finally(() => {
      if (this.#hhIdentityProbes.get(space.id) === pending) this.#hhIdentityProbes.delete(space.id);
    });
    this.#hhIdentityProbes.set(space.id, pending);
    return pending;
  }

  /*
    Ключ субъекта HH складывается из двух полей страницы, и сайт перестал отдавать
    одно из них. Без ключа аккаунт никогда не становится готовым, и вся фоновая
    работа — включая поднятие резюме — молча не начинается.

    Подтверждённый ключ запоминается рядом с самим аккаунтом. Если позже поля не
    хватает, ключ переиспользуется, но только когда отпечаток номера совпал: это
    тот же аккаунт. Другой аккаунт отпечатком не совпадёт и чужой ключ не получит,
    а собранные данные остаются в своей области хранения.
  */
  async #rememberOrReuseHhSubject(spaceId: string, inspection: HhCanonicalIdentityInspection): Promise<HhCanonicalIdentityInspection> {
    const stored = this.#document.hhSubjectBySpaceId[spaceId];
    if (inspection.status === "ready" && inspection.subjectKey && inspection.accountFingerprint) {
      if (stored?.subjectKey === inspection.subjectKey && stored.accountFingerprint === inspection.accountFingerprint) return inspection;
      this.#document = {
        ...this.#document,
        hhSubjectBySpaceId: {
          ...this.#document.hhSubjectBySpaceId,
          [spaceId]: { subjectKey: inspection.subjectKey, accountFingerprint: inspection.accountFingerprint, confirmedAt: new Date().toISOString() },
        },
      };
      await this.#persist();
      return inspection;
    }
    if (inspection.reason !== "identity_unavailable" || !inspection.accountFingerprint) return inspection;
    if (!stored || stored.accountFingerprint !== inspection.accountFingerprint) return inspection;
    return { status: "ready", subjectKey: stored.subjectKey, reason: "identity_reused", observedUserType: inspection.observedUserType };
  }

  async #inspectSpace(space: AccountSpace, generation: number): Promise<AccountSpaceHealth> {
    const suspended = space.kind === "deepseek" ? this.#document.deepSeekHealthBySpaceId[space.id] : undefined;
    if (suspended?.state === "cooldown" && suspended.reason === "account_suspended" && Date.parse(suspended.retryAt ?? "") > Date.now()) {
      return healthWithPersisted(space, suspended, new Date().toISOString());
    }
    /*
      Удачная операция уже доказала все, что проверяет холостая проба: страница
      открылась на своем адресе, вход не потерян, аккаунт не заморожен, поле
      ввода на месте — иначе промпт не ушел бы и ответ не вернулся. Пока такое
      доказательство свежее, повторять пробу незачем.

      Раньше этого не учитывали, и во время сессии проверка либо гоняла лишние
      скрытые окна, либо упиралась в занятый работой аккаунт и отвечала «занят»
      — то есть кнопка проверки во время сессии не давала ответа вообще.
    */
    if (suspended?.state === "ready" && suspended.lastReadyAt && Date.now() - Date.parse(suspended.lastReadyAt) < WORK_HEALTH_PROOF_FRESH_MS) {
      return healthWithPersisted(space, suspended, new Date().toISOString());
    }
    if (this.#isSpaceExecuting(space.id) || [...this.#runtimeOwnedViews.values()].some((owned) => {
        const contents = (owned.view as WebContentsView & { webContents?: WebContents }).webContents;
        return owned.spaceId === space.id && Boolean(contents && !contents.isDestroyed());
      })) {
      return health(space, "busy", "generation_in_progress");
    }
    this.#healthProbeCounts.set(space.id, (this.#healthProbeCounts.get(space.id) ?? 0) + 1);
    let live: AccountSpaceHealth;
    try {
      if (space.kind === "hh") {
        const probe = await this.#inspectHhIdentity(space, generation);
        // К причине добавляем, кем сайт увидел страницу: без этого «аккаунт
        // недоступен» невозможно отличить от «страница открылась без входа».
        const reason = probe.status === "unavailable" && probe.reason === "identity_unavailable" && probe.observedUserType
          ? `identity_unavailable_${probe.observedUserType}_${probe.observedIdentityShape ?? "unknown_shape"}`
          : probe.reason;
        live = health(space, probe.status, reason);
      } else {
        live = await this.#inspectDeepSeekReadiness(space, generation);
      }
    } catch {
      live = health(space, "unavailable", "probe_failed");
    } finally {
      const remaining = (this.#healthProbeCounts.get(space.id) ?? 1) - 1;
      if (remaining > 0) this.#healthProbeCounts.set(space.id, remaining);
      else this.#healthProbeCounts.delete(space.id);
      this.#evictIdleViews();
    }
    this.#assertBackgroundWorkAvailable(generation, space.id);
    if (space.kind !== "deepseek") return live;
    const merged = await this.#mergeDeepSeekProbeHealth(space, live);
    this.#assertBackgroundWorkAvailable(generation, space.id);
    this.#lastDeepSeekInspections.set(space.id, merged);
    return merged;
  }

  async #inspectDeepSeekReadiness(space: AccountSpace, generation: number): Promise<AccountSpaceHealth> {
    this.#assertBackgroundWorkAvailable(generation, space.id);
    const partition = partitionForSpace(space.id);
    const persistentSession = session.fromPartition(partition, { cache: true });
    this.#configureSession(partition, persistentSession, space.id);
    const view = new WebContentsView({
      webPreferences: hiddenWebPreferences(persistentSession, undefined, this.#allowDevTools),
    });
    view.setBounds(VIRTUAL_PAGE_BOUNDS);
    this.#runtimeViews.add(view);
    this.#hostRuntimeView(view, space.id);
    try {
      await this.#configureProbeView(view, space.id, generation);
      await loadUrlWithin(view.webContents, homeUrlForSpace("deepseek"), 12_000);
      this.#assertBackgroundWorkAvailable(generation, space.id);
      if (view.webContents.isDestroyed() || view.webContents.isLoadingMainFrame()) return health(space, "unavailable", "page_loading");
      if (!isRuntimeTarget("deepseek", view.webContents.getURL())) return health(space, "unavailable", "wrong_origin");
      const deadline = Date.now() + DEEPSEEK_READINESS_SETTLE_TIMEOUT_MS;
      let probe: Pick<DeepSeekSpaceInspection, "status" | "reason" | "retryAt">;
      do {
        probe = parseDeepSeekReadinessProbe(await executeJavaScriptWithin(view.webContents, DEEPSEEK_READINESS_PROBE, Math.max(1, deadline - Date.now())));
        this.#assertBackgroundWorkAvailable(generation, space.id);
        if (probe.status !== "unavailable" || probe.reason !== "composer_missing") {
          return { ...health(space, probe.status === "loading" ? "checking" : probe.status, probe.reason), ...(probe.retryAt ? { retryAt: probe.retryAt } : {}) };
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
        this.#assertBackgroundWorkAvailable(generation, space.id);
      } while (!view.webContents.isDestroyed() && Date.now() < deadline);
      return health(space, "unavailable", probe.reason);
    } finally {
      this.#closeRuntimeView(view);
    }
  }

  async #recordDeepSeekBridgeHealth(spaceId: string, result: BridgeJobResultRecord): Promise<void> {
    const adapter = result.adapterCommandResult as { kind?: string; reason?: string; blockerClass?: string; retryAt?: string } | undefined;
    if (!adapter?.kind) return;
    const transition = deepSeekAccountHealthTransition(adapter as { kind: string; reason?: string; blockerClass?: string; retryAt?: string }, result.finishedAt || new Date().toISOString());
    if (!transition) return;
    const previous = this.#document.deepSeekHealthBySpaceId[spaceId];
    const next: DeepSeekAccountHealth = { ...transition, ...(transition.lastReadyAt ? {} : previous?.lastReadyAt ? { lastReadyAt: previous.lastReadyAt } : {}) };
    await this.#setDeepSeekAccountHealth(spaceId, next);
    const space = this.#document.spaces.find((candidate) => candidate.id === spaceId && candidate.kind === "deepseek");
    if (space) this.#lastDeepSeekInspections.set(spaceId, healthWithPersisted(space, next, next.changedAt));
  }

  async #mergeDeepSeekProbeHealth(space: AccountSpace, live: AccountSpaceHealth): Promise<AccountSpaceHealth> {
    const previous = this.#document.deepSeekHealthBySpaceId[space.id];
    const now = live.checkedAt ?? new Date().toISOString();
    if (live.status === "ready") {
      const ready: DeepSeekAccountHealth = { state: "ready", changedAt: now, lastReadyAt: now };
      await this.#setDeepSeekAccountHealth(space.id, ready);
      return { ...live, lastReadyAt: now };
    }
    if (live.status === "login_required") {
      const login: DeepSeekAccountHealth = { state: "login_required", reason: "login_gate", changedAt: now, ...(previous?.lastReadyAt ? { lastReadyAt: previous.lastReadyAt } : {}) };
      await this.#setDeepSeekAccountHealth(space.id, login);
      return { ...live, lastReadyAt: previous?.lastReadyAt };
    }
    if (live.status === "cooldown" && live.retryAt) {
      const cooldown: DeepSeekAccountHealth = { state: "cooldown", reason: live.reason ?? "provider_blocker", changedAt: now, retryAt: live.retryAt, ...(previous?.lastReadyAt ? { lastReadyAt: previous.lastReadyAt } : {}) };
      await this.#setDeepSeekAccountHealth(space.id, cooldown);
      return { ...live, lastReadyAt: previous?.lastReadyAt };
    }
    if (previous?.state === "login_required" || previous?.state === "cooldown") return healthWithPersisted(space, previous, now);
    if (previous?.state === "ready" && live.status === "unavailable" && ["composer_missing", "page_loading", "probe_failed"].includes(live.reason ?? "")) {
      return healthWithPersisted(space, previous, now);
    }
    return { ...live, ...(previous?.lastReadyAt ? { lastReadyAt: previous.lastReadyAt } : {}) };
  }

  async #setDeepSeekAccountHealth(spaceId: string, health: DeepSeekAccountHealth): Promise<void> {
    if (!this.#document.spaces.some((space) => space.id === spaceId)) return;
    const previous = this.#document.deepSeekHealthBySpaceId[spaceId];
    this.#document = { ...this.#document, deepSeekHealthBySpaceId: { ...this.#document.deepSeekHealthBySpaceId, [spaceId]: health } };
    await this.#persist();
    this.#onChange();
    /*
      Полный обход аккаунтов заказываем только на плохую новость. Работающая
      сессия отмечает здоровье после каждой операции, и раньше любая такая
      отметка — в том числе «снова готов» — запускала проверку всех аккаунтов
      подряд. Одиннадцать потоков делали это непрерывно: проверки шли одна за
      другой, хотя проверять было нечего. Успех и так уже все доказал.
    */
    const changed = previous?.state !== health.state || previous?.reason !== health.reason || previous?.retryAt !== health.retryAt;
    if (changed && health.state !== "ready") this.#onAccountStateMayHaveChanged(spaceId);
  }

  async #createResident(space: AccountSpace, url: string): Promise<ResidentView> {
    if (this.#terminalSafeMode) throw new Error("browser_terminal_safe_mode");
    const partition = partitionForSpace(space.id);
    const persistentSession = session.fromPartition(partition, { cache: true });
    this.#configureSession(partition, persistentSession, space.id);
    const view = new WebContentsView({
      webPreferences: hardenedWebPreferences(persistentSession, this.#pageAgentPreloadPath, this.#allowDevTools),
    });
    view.setBounds(VIRTUAL_PAGE_BOUNDS);
    await this.#applyChromeCompatibility(view.webContents);
    if (this.#terminalSafeMode) {
      if (!view.webContents.isDestroyed()) view.webContents.close();
      throw new Error("browser_terminal_safe_mode");
    }
    const resident: ResidentView = { tabId: randomUUID(), spaceId: space.id, view, lastTouchedAt: Date.now(), findResult: null, crashed: false, failure: null, faviconRequest: 0 };
    this.#views.set(resident.tabId, resident);
    this.#secureWebContents(resident, persistentSession);
    void view.webContents.loadURL(url).catch(() => undefined);
    return resident;
  }

  async #createTab(space: AccountSpace, url: string, select: boolean): Promise<ResidentView> {
    if (!isAllowedSpaceUrl(url)) throw new Error("navigation_blocked");
    const resident = await this.#createResident(space, url);
    this.#tabOrder.push(resident.tabId);
    this.#evictIdleViews();
    if (select) {
      await this.#selectTab(resident.tabId);
      resident.view.webContents.focus();
    } else this.#onChange();
    return resident;
  }

  async #selectTab(tabId: string | null): Promise<void> {
    if (tabId === null) {
      this.#stopFindSession(this.#selectedTabId);
      this.#selectedTabId = null;
      this.#focus = selectVisibleSpace(this.#focus, null, this.#document.spaces);
      await this.#showSelectedSpace();
      return;
    }
    const resident = this.#requireTab(tabId);
    if (!this.#tabOrder.includes(tabId)) throw new Error("tab_not_found");
    if (this.#selectedTabId !== tabId) this.#stopFindSession(this.#selectedTabId);
    this.#selectedTabId = tabId;
    this.#focus = selectVisibleSpace(this.#focus, resident.spaceId, this.#document.spaces);
    resident.lastTouchedAt = Date.now();
    await this.#showSelectedSpace();
  }

  async #closeTab(tabId: string, remember: boolean): Promise<void> {
    const resident = this.#requireTab(tabId);
    const index = this.#tabOrder.indexOf(tabId);
    if (index < 0) throw new Error("tab_not_found");
    const wasSelected = this.#selectedTabId === tabId;
    if (this.#executingResidentTabIds.has(resident.tabId)) this.#cancelExecutingResidentJobs(resident.view.webContents.id);
    if (wasSelected) this.#stopFindSession(tabId);
    this.#tabOrder.splice(index, 1);
    if (remember) {
      const url = resident.view.webContents.getURL();
      if (isAllowedSpaceUrl(url)) {
        this.#closedTabs.push({ spaceId: resident.spaceId, url });
        if (this.#closedTabs.length > 20) this.#closedTabs.shift();
      }
    }
    if (wasSelected) {
      this.#selectedTabId = this.#tabOrder[index] ?? this.#tabOrder[index - 1] ?? null;
      const next = this.#selectedTabId ? this.#requireTab(this.#selectedTabId) : null;
      this.#focus = selectVisibleSpace(this.#focus, next?.spaceId ?? null, this.#document.spaces);
    }
    if (!this.#executingResidentTabIds.has(resident.tabId)) this.#teardownView(resident);
    if (wasSelected) await this.#showSelectedSpace();
    else this.#onChange();
  }

  #moveTab(tabId: string, toIndex: number): void {
    const fromIndex = this.#tabOrder.indexOf(tabId);
    if (fromIndex < 0) throw new Error("tab_not_found");
    const [moved] = this.#tabOrder.splice(fromIndex, 1);
    this.#tabOrder.splice(Math.min(toIndex, this.#tabOrder.length), 0, moved);
  }

  #stopFindSession(tabId: string | null): void {
    if (!tabId) return;
    const resident = this.#views.get(tabId);
    if (!resident || resident.view.webContents.isDestroyed()) return;
    resident.view.webContents.stopFindInPage("clearSelection");
    resident.findResult = null;
  }

  #tab(tabId: string): BrowserTab {
    const resident = this.#requireTab(tabId);
    const webContents = resident.view.webContents;
    return {
      id: resident.tabId,
      spaceId: resident.spaceId,
      title: webContents.getTitle() || this.#space(resident.spaceId).label,
      url: webContents.getURL(),
      ...(resident.faviconDataUrl ? { faviconDataUrl: resident.faviconDataUrl } : {}),
      isLoading: webContents.isLoadingMainFrame(),
      isCrashed: resident.crashed,
      isAudioMuted: webContents.isAudioMuted(),
      isAudible: webContents.isCurrentlyAudible(),
    };
  }

  #requireTab(tabId: string): ResidentView {
    const resident = this.#views.get(tabId);
    if (!resident || resident.view.webContents.isDestroyed()) throw new Error("tab_not_found");
    return resident;
  }

  /*
    Блокировка рекламы включается на сессии Account Space один раз вместе с
    остальной конфигурацией. Ни одна страница автоматизации через неё не
    проходит: WebContents рантайма и окна входа отсеиваются по id, а обычные
    вкладки — по хосту документа верхнего уровня.

    Список продуктовых хостов ведётся в `src/desktop/automationSurfaces.ts`;
    новый поставщик ИИ, агрегатор вакансий или анкетная площадка не соберутся,
    пока их хосты там не появятся. Не добавляйте исключения здесь.
  */
  #installAdBlock(persistentSession: Session): void {
    const adBlock = this.#adBlock;
    if (!adBlock) return;
    persistentSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] }, (details, callback) => {
      if (!adBlock.isEnabled()) {
        callback({});
        return;
      }
      const webContentsId = details.webContentsId;
      if (webContentsId !== undefined && this.#runtimeWebContentsIds.has(webContentsId)) {
        callback({});
        return;
      }
      const blocked = adBlock.blocksRequest({
        requestUrl: details.url,
        documentUrl: adBlockDocumentUrl(details),
        resourceType: details.resourceType,
        authenticationWindow: webContentsId !== undefined && this.#authenticationWebContentsIds.has(webContentsId),
      });
      callback(blocked ? { cancel: true } : {});
    });
  }

  #configureSession(partition: string, persistentSession: Session, spaceId: string): void {
    if (this.#configuredPartitions.has(partition)) return;
    this.#configuredPartitions.add(partition);
    configureSpellchecker(persistentSession);
    this.#installAdBlock(persistentSession);
    if (this.#chromeCompatibility) {
      const profile = this.#chromeCompatibility;
      persistentSession.setUserAgent(profile.userAgent, profile.acceptLanguages);
      persistentSession.webRequest.onBeforeSendHeaders({ urls: ["https://*/*"] }, (details, callback) => {
        if (details.webContentsId !== undefined && this.#authenticationWebContentsIds.has(details.webContentsId)) {
          callback({ requestHeaders: details.requestHeaders });
          return;
        }
        callback({ requestHeaders: chromeCompatibleRequestHeaders(details.requestHeaders, profile) });
      });
    }
    persistentSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      if (webContents && [...this.#runtimeViews].some((view) => view.webContents === webContents)) {
        callback(false);
        return;
      }
      const requestingUrl = details.requestingUrl;
      const policy = webContents ? browserPermissionDecision(permission, requestingUrl) : "deny";
      if (policy !== "prompt") {
        callback(policy === "allow");
        return;
      }
      const scopes = permissionScopes(permission, details);
      const keys = scopes.map((scope) => permissionKey(partition, scope, requestingUrl));
      const remembered = keys.map((key) => this.#permissionDecisions.get(key));
      if (remembered.every((decision) => decision !== undefined)) {
        callback(remembered.every((decision) => decision === true));
        return;
      }
      const respond = callbackOnce(callback);
      void this.#enqueuePermissionPrompt(webContents, spaceId, requestingUrl, details, scopes, keys)
        .then(respond, () => respond(false))
        .catch(() => undefined);
    });
    persistentSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
      if (webContents && [...this.#runtimeViews].some((view) => view.webContents === webContents)) return false;
      const scope = permission === "media" && details.mediaType && details.mediaType !== "unknown"
        ? `media:${details.mediaType}`
        : permission;
      return this.#permissionDecisions.get(permissionKey(partition, scope, requestingOrigin)) === true;
    });
    this.#onSessionConfigured(persistentSession);
  }

  async #applyChromeCompatibility(webContents: WebContents): Promise<void> {
    if (!this.#chromeCompatibility || this.#authenticationWebContentsIds.has(webContents.id)) return;
    await applyChromeCompatibility(webContents, this.#chromeCompatibility);
  }

  #enqueuePermissionPrompt(
    webContents: WebContents,
    spaceId: string,
    requestingUrl: string,
    details: PermissionRequest,
    scopes: SitePermissionScope[],
    keys: string[],
  ): Promise<boolean> {
    const requestOrigin = originOf(requestingUrl);
    const initialTopOrigin = originOf(webContents.getURL());
    if (!requestOrigin || !initialTopOrigin) return Promise.resolve(false);
    const generation = this.#permissionPromptGeneration(spaceId, requestOrigin);
    const promptKey = `${generation}\n${keys.join("\n")}`;
    const existing = this.#pendingPermissionPrompts.get(promptKey);
    if (existing) return existing;
    const operation = this.#permissionPromptTail.then(async () => {
      if (!this.#permissionPromptIsCurrent(generation, spaceId, requestOrigin, webContents, initialTopOrigin)) return false;
      if (details.isMainFrame && initialTopOrigin !== requestOrigin) return false;
      const embedded = initialTopOrigin !== requestOrigin;
      const { response } = await dialog.showMessageBox(this.#window, {
        type: "question",
        title: "Разрешение для сайта",
        message: `${requestOrigin} запрашивает: ${permissionScopeListLabel(scopes)}.`,
        detail: embedded
          ? `Запрос сделан внутри страницы ${initialTopOrigin}. Решение сохранится только для этого аккаунта; изменить его можно через значок сведений о сайте.`
          : "Решение сохранится только для этого аккаунта; изменить его можно через значок сведений о сайте.",
        buttons: ["Разрешить", "Не разрешать"],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      });
      if (!this.#permissionPromptIsCurrent(generation, spaceId, requestOrigin, webContents, initialTopOrigin)) return false;
      const allowed = response === 0;
      if (this.#permissionStore) {
        try {
          await this.#permissionStore.setMany(spaceId, requestOrigin, scopes.map((scope) => ({ scope, allowed })));
        } catch {
          return false;
        }
      }
      if (!this.#permissionPromptIsCurrent(generation, spaceId, requestOrigin, webContents, initialTopOrigin)) {
        await this.#permissionStore?.deleteOrigin(spaceId, requestOrigin).catch(() => undefined);
        return false;
      }
      for (const key of keys) this.#permissionDecisions.set(key, allowed);
      return allowed;
    }).catch(() => false);
    this.#pendingPermissionPrompts.set(promptKey, operation);
    this.#permissionPromptTail = operation.then(() => undefined, () => undefined);
    void operation.finally(() => {
      if (this.#pendingPermissionPrompts.get(promptKey) === operation) this.#pendingPermissionPrompts.delete(promptKey);
    });
    return operation;
  }

  #invalidatePermissionPrompts(spaceId?: string, origin?: string): void {
    if (!spaceId) {
      this.#permissionGeneration += 1;
      return;
    }
    if (!origin) {
      this.#permissionSpaceGenerations.set(spaceId, (this.#permissionSpaceGenerations.get(spaceId) ?? 0) + 1);
      return;
    }
    const key = `${spaceId}\u0000${origin}`;
    this.#permissionOriginGenerations.set(key, (this.#permissionOriginGenerations.get(key) ?? 0) + 1);
  }

  #permissionPromptGeneration(spaceId: string, origin: string): string {
    return `${this.#permissionGeneration}:${this.#permissionSpaceGenerations.get(spaceId) ?? 0}:${this.#permissionOriginGenerations.get(`${spaceId}\u0000${origin}`) ?? 0}`;
  }

  #permissionPromptIsCurrent(generation: string, spaceId: string, origin: string, webContents: WebContents, topOrigin: string): boolean {
    return generation === this.#permissionPromptGeneration(spaceId, origin)
      && !this.#disposed
      && !this.#terminalSafeMode
      && !this.#backgroundWorkSuspended
      && !this.#window.isDestroyed()
      && !webContents.isDestroyed()
      && this.#document.spaces.some((space) => space.id === spaceId)
      && originOf(webContents.getURL()) === topOrigin;
  }

  async #configureProbeView(view: WebContentsView, spaceId: string, generation: number): Promise<void> {
    await this.#applyChromeCompatibility(view.webContents);
    this.#assertBackgroundWorkAvailable(generation, spaceId);
    view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    view.webContents.on("will-attach-webview", (event) => event.preventDefault());
  }

  #assertBackgroundWorkAvailable(generation?: number, spaceId?: string): void {
    if (this.#terminalSafeMode) throw new Error("browser_terminal_safe_mode");
    if (this.#disposed) throw new Error("page_agent_disposed");
    if (generation !== undefined && (generation !== this.#healthInspectionGeneration
      || (spaceId !== undefined && !this.#document.spaces.some((space) => space.id === spaceId)))) {
      throw new Error("browser_health_inspection_cancelled");
    }
    if (this.#backgroundWorkSuspended) {
      throw new Error(generation === undefined ? "browser_background_work_suspended" : "browser_health_inspection_cancelled");
    }
  }

  #secureWebContents(resident: ResidentView, persistentSession: Session): void {
    const webContents = resident.view.webContents;
    this.#secureWebNavigation(webContents, persistentSession, resident.spaceId);
    const notify = () => this.#onChange();
    const notifyAccountState = () => {
      if (this.#document.spaces.some((space) => space.id === resident.spaceId && space.kind === "hh") && isHhBrowserUrl(webContents.getURL())) {
        this.#lastHhIdentityInspections.delete(resident.spaceId);
        this.#onAccountStateMayHaveChanged(resident.spaceId);
      }
    };
    webContents.on("did-start-loading", notify);
    webContents.on("did-stop-loading", () => {
      notify();
      notifyAccountState();
    });
    webContents.on("did-navigate", (_event, url) => {
      resident.findResult = null;
      resident.crashed = false;
      resident.faviconDataUrl = undefined;
      resident.faviconAbort?.abort();
      resident.faviconAbort = undefined;
      resident.faviconRequest += 1;
      if (isAllowedSpaceUrl(url)) this.#onHistoryVisit({ spaceId: resident.spaceId, url, title: webContents.getTitle() || url });
      notify();
    });
    webContents.on("did-navigate-in-page", (_event, url) => {
      resident.findResult = null;
      if (isAllowedSpaceUrl(url)) this.#onHistoryVisit({ spaceId: resident.spaceId, url, title: webContents.getTitle() || url });
      notify();
      notifyAccountState();
    });
    webContents.on("page-title-updated", notify);
    webContents.on("page-favicon-updated", (_event, favicons) => {
      const request = ++resident.faviconRequest;
      const pageUrl = webContents.getURL();
      resident.faviconAbort?.abort();
      const controller = new AbortController();
      resident.faviconAbort = controller;
      void resolveBrowserFavicon(favicons, pageUrl, (input, init) => persistentSession.fetch(input, init), controller.signal)
        .then((faviconDataUrl) => {
          if (request !== resident.faviconRequest || webContents.isDestroyed() || webContents.getURL() !== pageUrl) return;
          resident.faviconDataUrl = faviconDataUrl ?? undefined;
          notify();
        })
        .finally(() => {
          if (resident.faviconAbort === controller) resident.faviconAbort = undefined;
        });
    });
    webContents.on("media-started-playing", notify);
    webContents.on("media-paused", notify);
    webContents.on("will-prevent-unload", (event) => {
      if (this.#disposed || this.#window.isDestroyed()) return;
      const response = dialog.showMessageBoxSync(this.#window, {
        type: "warning",
        title: "Покинуть страницу?",
        message: "Введённые на странице данные могут не сохраниться.",
        buttons: ["Остаться", "Покинуть страницу"],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      if (response === 1) event.preventDefault();
    });
    webContents.on("found-in-page", (_event, result) => {
      resident.findResult = { activeMatchOrdinal: result.activeMatchOrdinal, matches: result.matches };
      notify();
    });
    resident.removeShortcuts = installBrowserShortcuts(webContents, this.#onBrowserCommand, true, { allowDevTools: this.#allowDevTools }, notify);
    resident.removeContextMenu = installPageContextMenu(this.#window, webContents, {
      allowInspect: this.#allowDevTools,
      navigate: (action) => this.navigate(action),
      navigateTo: (url) => this.navigateTo(url),
      openInTab: (url, foreground) => this.#createTab(this.#space(resident.spaceId), url, foreground).then(() => undefined),
      savePage: (contents) => this.#savePage(contents),
    });
    resident.failureController = new BrowserFailureController(webContents, (failure) => {
      resident.failure = failure;
      resident.crashed = failure?.kind === "renderer-gone";
      if (resident.crashed) this.#failPageAgentWorkForContents(webContents.id, "page_agent_renderer_gone");
      if (this.#selectedTabId === resident.tabId) void this.#showSelectedSpace().catch(() => notify());
      else notify();
    });
    webContents.on("destroyed", () => this.#discardDestroyedResident(resident, webContents));
  }

  #secureWebNavigation(webContents: WebContents, persistentSession: Session, spaceId: string, authenticationSurface = false): void {
    if (!authenticationSurface) webContents.on("devtools-closed", () => { void this.#applyChromeCompatibility(webContents); });
    const guardNavigation = (event: Electron.Event, url: string) => {
      if (!isAllowedPopupUrl(url)) {
        event.preventDefault();
        return;
      }
      if (!authenticationSurface && isGoogleAuthenticationUrl(url)) {
        event.preventDefault();
        this.#openGoogleAuthenticationWindow(url, persistentSession, spaceId, webContents);
      }
    };
    webContents.on("will-navigate", guardNavigation);
    webContents.on("will-redirect", guardNavigation);
    webContents.on("will-attach-webview", (event) => event.preventDefault());
    webContents.setWindowOpenHandler(({ url, disposition }) => {
      if (!isAllowedPopupUrl(url)) return { action: "deny" };
      if (!authenticationSurface && isGoogleAuthenticationUrl(url)) {
        this.#openGoogleAuthenticationWindow(url, persistentSession, spaceId, webContents);
        return { action: "deny" };
      }
      if ((disposition === "foreground-tab" || disposition === "background-tab") && isAllowedSpaceUrl(url)) {
        void this.#createTab(this.#space(spaceId), url, disposition === "foreground-tab");
        return { action: "deny" };
      }
      return {
        action: "allow",
        overrideBrowserWindowOptions: { webPreferences: hardenedWebPreferences(persistentSession, authenticationSurface ? this.#authenticationPreloadPath : this.#pageAgentPreloadPath, authenticationSurface ? false : this.#allowDevTools) },
      };
    });
    webContents.on("did-create-window", (child, details) => {
      this.#trackChildWindow(spaceId, child);
      if (authenticationSurface) this.#configureAuthenticationWebContents(child.webContents);
      else void this.#applyChromeCompatibility(child.webContents);
      this.#secureWebNavigation(child.webContents, persistentSession, spaceId, authenticationSurface);
      let oauthCompletionInstalled = false;
      const installOAuthCompletion = (url: string) => {
        if (authenticationSurface || oauthCompletionInstalled || !isGoogleAuthenticationUrl(url)) return;
        oauthCompletionInstalled = true;
        this.#closeGoogleAuthenticationWindowOnCompletion(child, webContents, this.#space(spaceId).kind);
      };
      installOAuthCompletion(details?.url ?? child.webContents.getURL());
      child.webContents.on("did-navigate", (_event, url) => installOAuthCompletion(url));
      child.webContents.on("did-redirect-navigation", (_event, url) => installOAuthCompletion(url));
      installPageContextMenu(child, child.webContents, {
        allowInspect: this.#allowDevTools,
        includePageActions: false,
        openInTab: (url, foreground) => this.#createTab(this.#space(spaceId), url, foreground).then(() => undefined),
      });
    });
  }

  #openGoogleAuthenticationWindow(url: string, persistentSession: Session, spaceId: string, opener: WebContents): void {
    if (this.#disposed || this.#window.isDestroyed()) return;
    // OAuth invariant, verified live with Google on 2026-07-20: sign-in must use a clean
    // same-session window. Do not attach the page-agent preload or Chrome-compatibility
    // CDP/header overrides here; either makes Google reject NN as an unsafe browser/app.
    const child = new BrowserWindow({
      parent: this.#window,
      width: 560,
      height: 760,
      minWidth: 420,
      minHeight: 560,
      title: "Вход в Google",
      autoHideMenuBar: true,
      webPreferences: { ...hardenedWebPreferences(persistentSession, this.#authenticationPreloadPath), backgroundThrottling: true, devTools: false },
    });
    this.#trackChildWindow(spaceId, child);
    this.#configureAuthenticationWebContents(child.webContents);
    this.#secureWebNavigation(child.webContents, persistentSession, spaceId, true);
    this.#closeGoogleAuthenticationWindowOnCompletion(child, opener, this.#space(spaceId).kind);
    void child.webContents.loadURL(url).catch(() => {
      if (!child.isDestroyed()) child.destroy();
    });
  }

  #configureAuthenticationWebContents(webContents: WebContents): void {
    this.#authenticationWebContentsIds.add(webContents.id);
    if (this.#authenticationUserAgent) webContents.setUserAgent(this.#authenticationUserAgent);
  }

  #closeGoogleAuthenticationWindowOnCompletion(child: BrowserWindow, opener: WebContents, kind: AccountSpaceKind): void {
    let checking = false;
    const closeWhenReady = async () => {
      if (checking || child.isDestroyed() || !isRuntimeTarget(kind, child.webContents.getURL())) return;
      if (kind !== "deepseek") {
        if (!opener.isDestroyed()) opener.reload();
        child.close();
        return;
      }
      checking = true;
      try {
        for (let attempt = 0; attempt < 120 && !child.isDestroyed(); attempt += 1) {
          if (!isRuntimeTarget(kind, child.webContents.getURL())) return;
          try {
            const readiness = parseDeepSeekReadinessProbe(await child.webContents.executeJavaScript(DEEPSEEK_READINESS_PROBE, true));
            if (readiness.status === "ready") {
              if (!opener.isDestroyed()) opener.reload();
              child.close();
              return;
            }
          } catch {
            // OAuth callbacks may replace their document while the readiness probe is running.
          }
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
      } finally {
        checking = false;
      }
    };
    child.webContents.on("did-finish-load", () => { void closeWhenReady(); });
    child.webContents.on("did-navigate-in-page", () => { void closeWhenReady(); });
  }

  #trackChildWindow(spaceId: string, child: BrowserWindow): void {
    let children = this.#childWindows.get(spaceId);
    if (!children) this.#childWindows.set(spaceId, children = new Set());
    children.add(child);
    const webContentsId = child.webContents.id;
    child.once("closed", () => {
      this.#authenticationWebContentsIds.delete(webContentsId);
      const current = this.#childWindows.get(spaceId);
      current?.delete(child);
      if (current?.size === 0) this.#childWindows.delete(spaceId);
    });
  }

  #destroyChildWindows(spaceId: string): void {
    const children = this.#childWindows.get(spaceId);
    this.#childWindows.delete(spaceId);
    for (const child of children ?? []) {
      if (!child.isDestroyed()) child.destroy();
    }
  }

  #releaseRuntimeOwners(predicate: (owned: RuntimeOwnedView) => boolean): void {
    for (const owned of [...this.#runtimeOwnedViews.values()]) if (predicate(owned)) this.#releaseRuntimeOwner(owned.ownerKey);
  }

  #releaseRuntimeOwner(ownerKey: string, close = true): void {
    const owned = this.#runtimeOwnedViews.get(ownerKey);
    if (!owned) return;
    this.#runtimeOwnedViews.delete(ownerKey);
    this.#closeRuntimeView(owned.view, close);
  }

  #trackRuntimeView(view: WebContentsView, contentsId: number): void {
    this.#runtimeViewContentsIds.set(view, contentsId);
    this.#runtimeWebContentsIds.add(contentsId);
  }

  /* Снимается там же, где view покидает `#runtimeViews`; id берётся из карты,
     потому что Electron может обнулить `webContents` раньше уборки. */
  #untrackRuntimeView(view: WebContentsView): void {
    const contentsId = this.#runtimeViewContentsIds.get(view);
    if (contentsId === undefined) return;
    this.#runtimeViewContentsIds.delete(view);
    this.#runtimeWebContentsIds.delete(contentsId);
  }

  #hostRuntimeView(view: WebContentsView, spaceId: string): void {
    // Keep Chromium's visible-page lifecycle while making the native host inert and
    // invisible to the user. BaseWindow options: https://www.electronjs.org/docs/latest/api/base-window#new-basewindowoptions
    let window: BaseWindow | null = null;
    const contents = view.webContents;
    // Every runtime view passes through here, so this is the one place that has to
    // know which WebContents belong to automation. Ad blocking must never touch
    // them: HH, DeepSeek and Google Forms jobs read the live page.
    this.#trackRuntimeView(view, contents.id);
    try {
      // Electron documents the runtime setter as the Page Visibility contract.
      // Apply it after construction as well: a WebContentsView can otherwise
      // inherit a backgrounded host state in a multi-window packaged process.
      contents.setBackgroundThrottling(false);
      contents.setAudioMuted(true);
      const workArea = screen.getPrimaryDisplay().workArea;
      window = new BaseWindow({
        // Keep one real pixel inside the work area. Windows 11 assigns fully
        // hidden/minimized window trees Low QoS; the rest of the 1440x900 DOM
        // viewport stays outside the desktop and remains click-through.
        x: workArea.x + Math.max(0, workArea.width - 1),
        y: workArea.y + Math.max(0, workArea.height - 1),
        width: VIRTUAL_PAGE_BOUNDS.width,
        height: VIRTUAL_PAGE_BOUNDS.height,
        show: false,
        opacity: BACKGROUND_WORKER_OPACITY,
        title: "NN Background Worker",
        backgroundColor: "#201e24",
        skipTaskbar: true,
        focusable: false,
        frame: false,
        hasShadow: false,
      });
      // Attach the page while the native host is still hidden, then expose a
      // verified near-transparent, non-focusable host. This avoids the default white
      // BaseWindow paint without turning Chromium into a 0x0/background page.
      // https://www.electronjs.org/docs/latest/api/base-window#winshowinactive
      // https://www.electronjs.org/docs/latest/api/base-window#winsetopacityopacity-windows-macos
      window.setOpacity(BACKGROUND_WORKER_OPACITY);
      if (Math.abs(window.getOpacity() - BACKGROUND_WORKER_OPACITY) > 0.001) throw new Error("browser_virtual_page_transparency_unavailable");
      window.setIgnoreMouseEvents(true);
      // Keep the fully transparent worker above ordinary windows. Otherwise
      // Chromium's native occlusion tracker can mark it hidden when the real NN
      // Browser shell covers the same pixels, despite backgroundThrottling=false.
      // The host remains non-focusable, click-through and absent from the taskbar.
      window.setAlwaysOnTop(true);
      window.contentView.addChildView(view);
      this.#runtimeViewWindows.set(view, window);
      this.#runtimeViewSpaceIds.set(view, spaceId);
      const hostedWindow = window;
      window.once("closed", () => {
        if (this.#runtimeViewWindows.get(view) !== hostedWindow) return;
        this.#runtimeViewWindows.delete(view);
        this.#runtimeViewSpaceIds.delete(view);
        this.#runtimeViews.delete(view);
        this.#untrackRuntimeView(view);
        for (const [ownerKey, owned] of this.#runtimeOwnedViews) {
          if (owned.view === view) this.#runtimeOwnedViews.delete(ownerKey);
        }
        if (!contents.isDestroyed()) contents.close();
      });
      window.showInactive();
    } catch (error) {
      this.#runtimeViewWindows.delete(view);
      this.#runtimeViewSpaceIds.delete(view);
      this.#runtimeViews.delete(view);
      this.#untrackRuntimeView(view);
      if (window && !window.isDestroyed()) window.destroy();
      if (!contents.isDestroyed()) contents.close();
      throw error;
    }
  }

  #closeRuntimeView(view: WebContentsView, close = true): void {
    const contents = (view as WebContentsView & { webContents?: WebContents }).webContents;
    this.#runtimeViews.delete(view);
    this.#untrackRuntimeView(view);
    this.#runtimeViewSpaceIds.delete(view);
    const window = this.#runtimeViewWindows.get(view);
    this.#runtimeViewWindows.delete(view);
    if (window && !window.isDestroyed()) {
      window.contentView.removeChildView(view);
      window.destroy();
    }
    if (!close) return;
    if (contents && !contents.isDestroyed()) contents.close();
  }

  async #savePage(webContents: WebContents): Promise<void> {
    if (webContents.isDestroyed() || !isAllowedSpaceUrl(webContents.getURL())) throw new Error("navigation_blocked");
    const destination = await dialog.showSaveDialog(this.#window, {
      title: "Сохранить страницу",
      defaultPath: `${safePageFilename(webContents.getTitle())}.html`,
      filters: [{ name: "Веб-страница", extensions: ["html", "htm"] }],
    });
    if (!destination.canceled && destination.filePath) await webContents.savePage(destination.filePath, "HTMLComplete");
  }

  async #touchSpace(spaceId: string): Promise<void> {
    const now = new Date().toISOString();
    this.#document = {
      ...this.#document,
      spaces: this.#document.spaces.map((space) => space.id === spaceId ? { ...space, lastUsedAt: now } : space),
    };
    await this.#persist();
  }

  async #persist(options?: { mirrorBackup?: boolean }): Promise<void> {
    this.#document = {
      ...this.#document,
      runtimeBindings: { hhSpaceId: this.#focus.hhSpaceId, deepseekSpaceId: this.#focus.deepseekSpaceId },
    };
    await this.#registry.write(this.#document, options);
  }

  #syncPrimaryRuntimeBindings(): void {
    this.#focus = bindRuntimeSpace(this.#focus, { kind: "hh", spaceId: this.#document.operationalRoster.hhSpaceIds[0] ?? null }, this.#document.spaces);
    this.#focus = bindRuntimeSpace(this.#focus, { kind: "deepseek", spaceId: this.#document.operationalRoster.deepseekSpaceIds[0] ?? null }, this.#document.spaces);
  }

  async #adoptHhSpaceForRuntime(): Promise<void> {
    if (this.#focus.hhSpaceId) return;
    let spaceId = this.#document.operationalRoster.hhSpaceIds[0];
    if (!spaceId) {
      const hhSpaces = this.#document.spaces.filter((space) => space.kind === "hh");
      if (hhSpaces.length !== 1) return;
      spaceId = hhSpaces[0]!.id;
      this.#document = { ...this.#document, operationalRoster: { ...this.#document.operationalRoster, hhSpaceIds: [spaceId] } };
    }
    this.#focus = bindRuntimeSpace(this.#focus, { kind: "hh", spaceId }, this.#document.spaces);
    await this.#persist();
    this.#onChange();
  }

  #boundSpace(kind: AccountSpaceKind): AccountSpace {
    const spaceId = kind === "hh" ? this.#focus.hhSpaceId : this.#focus.deepseekSpaceId;
    if (!spaceId) throw new Error("runtime_space_not_bound");
    const space = this.#space(spaceId);
    if (space.kind !== kind) throw new Error("space_kind_mismatch");
    return space;
  }

  #runtimeSpace(kind: AccountSpaceKind, spaceId?: string): AccountSpace {
    const space = spaceId ? this.#space(spaceId) : this.#boundSpace(kind);
    if (space.kind !== kind) throw new Error("space_kind_mismatch");
    return space;
  }

  readonly #onPageAgentResponse = (event: IpcMainEvent, value: unknown): void => {
    this.#pageAgentJobs.acceptResponse(event.sender.id, value);
  };

  #applyBounds(): void {
    if (!this.#attachedTabId) return;
    const resident = this.#views.get(this.#attachedTabId);
    if (!resident) return;
    resident.view.setBounds(this.#bounds);
    // Скругление совпадает с рамкой .desktop-page-host: страница читается как окно во внешний мир.
    resident.view.setBorderRadius(12);
  }

  #evictIdleViews(): void {
    if (this.#views.size <= MAX_RESIDENT_VIEWS) return;
    const protectedIds = new Set([
      ...this.#tabOrder,
      ...[...this.#views.values()]
        .filter((resident) => this.#healthProbeCounts.has(resident.spaceId) || this.#isSpaceExecuting(resident.spaceId) || resident.spaceId === this.#focus.hhSpaceId || resident.spaceId === this.#focus.deepseekSpaceId)
        .map((resident) => resident.tabId),
    ]);
    const candidates = [...this.#views.values()]
      .filter((resident) => !protectedIds.has(resident.tabId))
      .sort((left, right) => left.lastTouchedAt - right.lastTouchedAt);
    while (this.#views.size > MAX_RESIDENT_VIEWS && candidates.length > 0) {
      const resident = candidates.shift();
      if (!resident) break;
      this.#teardownView(resident);
    }
  }

  #setExecutingResident(resident: ResidentView, executing: boolean): void {
    if (executing) {
      this.#executingResidentTabIds.add(resident.tabId);
      return;
    }
    this.#executingResidentTabIds.delete(resident.tabId);
    if (!this.#tabOrder.includes(resident.tabId) && this.#views.has(resident.tabId)) this.#teardownView(resident);
  }

  #beginSpaceExecution(spaceId: string, exclusive = false): void {
    if (this.#executingSpaceIds.has(spaceId) || this.#exclusiveExecutionSpaceId || (exclusive && this.#executingSpaceIds.size)) throw new Error("browser_execution_busy");
    this.#executingSpaceIds.add(spaceId);
    if (exclusive) this.#exclusiveExecutionSpaceId = spaceId;
    if (!this.#focus.executionSpaceId) this.#focus = { ...this.#focus, executionSpaceId: spaceId };
  }

  #finishSpaceExecution(spaceId: string): void {
    this.#executingSpaceIds.delete(spaceId);
    if (this.#exclusiveExecutionSpaceId === spaceId) this.#exclusiveExecutionSpaceId = null;
    if (this.#focus.executionSpaceId === spaceId) {
      this.#focus = { ...this.#focus, executionSpaceId: this.#executingSpaceIds.values().next().value ?? null };
    }
  }

  #isSpaceExecuting(spaceId: string): boolean {
    return this.#executingSpaceIds.has(spaceId);
  }

  #cancelExecutingResidentJobs(webContentsId: number): void {
    this.#pageAgentJobs.cancelForContents(webContentsId, "pause_session");
  }

  #failPageAgentWorkForContents(webContentsId: number, code: string): void {
    this.#pageAgentJobs.failForContents(webContentsId, code);
  }

  #discardDestroyedResident(resident: ResidentView, webContents: WebContents): void {
    if (!this.#views.has(resident.tabId)) return;
    const index = this.#tabOrder.indexOf(resident.tabId);
    const wasSelected = this.#selectedTabId === resident.tabId;
    this.#failPageAgentWorkForContents(webContents.id, "page_agent_web_contents_destroyed");
    this.#teardownView(resident, webContents);
    this.#executingResidentTabIds.delete(resident.tabId);
    if (wasSelected) {
      this.#selectedTabId = this.#tabOrder[index] ?? this.#tabOrder[index - 1] ?? null;
      const next = this.#selectedTabId ? this.#views.get(this.#selectedTabId) : null;
      this.#focus = selectVisibleSpace(this.#focus, next?.spaceId ?? null, this.#document.spaces);
      void this.#showSelectedSpace().catch(() => this.#onChange());
    } else this.#onChange();
  }

  #teardownView(resident: ResidentView, knownContents?: WebContents): void {
    if (!this.#views.has(resident.tabId)) return;
    this.#executingResidentTabIds.delete(resident.tabId);
    if (this.#attachedTabId === resident.tabId) {
      if (!this.#window.isDestroyed()) this.#window.contentView.removeChildView(resident.view);
      this.#attachedTabId = null;
    }
    this.#views.delete(resident.tabId);
    this.#tabOrder = this.#tabOrder.filter((tabId) => tabId !== resident.tabId);
    resident.removeShortcuts?.();
    resident.removeShortcuts = undefined;
    resident.removeContextMenu?.();
    resident.removeContextMenu = undefined;
    resident.failureController?.dispose();
    resident.failureController = undefined;
    resident.faviconAbort?.abort();
    resident.faviconAbort = undefined;
    const contents = knownContents ?? (resident.view as WebContentsView & { webContents?: WebContents }).webContents;
    if (contents && !contents.isDestroyed()) contents.close();
  }

  #space(spaceId: string): AccountSpace {
    const space = this.#document.spaces.find((candidate) => candidate.id === spaceId);
    if (!space) throw new Error("space_not_found");
    return space;
  }
}

// Сколько удачная операция считается свежим доказательством здоровья аккаунта.
const WORK_HEALTH_PROOF_FRESH_MS = 10 * 60_000;

function health(space: AccountSpace, status: AccountSpaceHealth["status"], reason?: string): AccountSpaceHealth {
  return { spaceId: space.id, kind: space.kind, status, ...(reason ? { reason } : {}), checkedAt: new Date().toISOString() };
}

function deepSeekInspectionStatus(inspection: AccountSpaceHealth): Pick<DeepSeekSpaceInspection, "status" | "reason" | "retryAt" | "lastReadyAt"> {
  if (inspection.status === "ready") return { status: "ready", ...(inspection.lastReadyAt ? { lastReadyAt: inspection.lastReadyAt } : {}) };
  if (inspection.status === "busy") return { status: "busy", reason: "generation_in_progress" };
  if (inspection.status === "login_required") return { status: "login_required", reason: "login_required" };
  if (inspection.status === "cooldown") return { status: "cooldown", reason: inspection.reason === "account_suspended" ? "account_suspended" : inspection.reason === "technical_error" ? "technical_error" : inspection.reason === "fresh_chat_unavailable" ? "fresh_chat_unavailable" : "provider_blocker", retryAt: inspection.retryAt, lastReadyAt: inspection.lastReadyAt };
  if (inspection.reason === "wrong_origin") return { status: "unavailable", reason: "wrong_origin" };
  if (inspection.reason === "composer_missing") return { status: "unavailable", reason: "composer_missing" };
  if (inspection.reason === "page_loading") return { status: "loading", reason: "page_loading" };
  return { status: "unavailable", reason: "probe_failed" };
}

function healthWithPersisted(space: AccountSpace, persisted: DeepSeekAccountHealth, checkedAt: string): AccountSpaceHealth {
  return {
    spaceId: space.id,
    kind: space.kind,
    status: persisted.state,
    ...(persisted.reason ? { reason: persisted.reason } : {}),
    checkedAt,
    ...(persisted.retryAt ? { retryAt: persisted.retryAt } : {}),
    ...(persisted.lastReadyAt ? { lastReadyAt: persisted.lastReadyAt } : {}),
  };
}

async function loadUrlWithin(webContents: WebContents, url: string, timeoutMs: number): Promise<void> {
  let failure: unknown;
  void webContents.loadURL(url, { extraHeaders: "Cache-Control: no-cache\r\nPragma: no-cache\r\n" }).catch((error) => { failure = error; });
  const deadline = Date.now() + timeoutMs;
  while (!webContents.isDestroyed() && Date.now() < deadline) {
    if (failure) throw failure;
    if (webContents.getURL() && !webContents.isLoadingMainFrame()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!webContents.isDestroyed()) webContents.stop();
  throw new Error("page_load_timeout");
}

async function executeJavaScriptWithin(webContents: WebContents, script: string, timeoutMs: number): Promise<unknown> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      webContents.executeJavaScript(script, true),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error("page_script_timeout")), Math.max(1, timeoutMs));
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

async function waitForRuntimeTarget(webContents: WebContents, kind: AccountSpaceKind, pageTarget: PageAgentTarget, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!webContents.isDestroyed() && Date.now() < deadline) {
    const url = webContents.getURL();
    if (isRuntimeTarget(kind, url, pageTarget) && !webContents.isLoadingMainFrame()) return;
    if (pageTarget === "google_forms" && /^https:\/\/accounts\.google\.com\//iu.test(url)) throw new Error("candidate_crm_google_form_login_required");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("runtime_target_not_open");
}

function projectFailure(failure: BrowserFailureState): NonNullable<DesktopNavigationState["failure"]> {
  return failure.kind === "load-failed"
    ? {
        kind: failure.kind,
        retryable: true,
        errorCode: failure.errorCode,
        errorDescription: failure.errorDescription,
        origin: failure.validatedURL,
      }
    : { ...failure };
}

function permissionKey(partition: string, permissionScope: string, url: string): string {
  try {
    return `${partition}|${new URL(url).origin}|${permissionScope}`;
  } catch {
    return `${partition}|invalid|${permissionScope}`;
  }
}

function permissionScopes(permission: string, details: PermissionRequest): SitePermissionScope[] {
  if (permission !== "media") return [permission as SitePermissionScope];
  const mediaTypes = (details as MediaAccessPermissionRequest).mediaTypes;
  return mediaTypes?.length ? [...new Set(mediaTypes)].sort().map((type) => `media:${type}` as SitePermissionScope) : ["media"];
}

function permissionScopeListLabel(scopes: readonly string[]): string {
  return scopes.map(permissionScopeLabel).join(" и ");
}

function permissionScopeLabel(scope: string): string {
  if (scope === "media:video") return "доступ к камере";
  if (scope === "media:audio") return "доступ к микрофону";
  if (scope === "media") return "доступ к камере или микрофону";
  if (scope === "geolocation") return "доступ к местоположению";
  if (scope === "notifications") return "показ уведомлений";
  if (scope === "clipboard-read") return "чтение буфера обмена";
  if (scope === "pointerLock") return "захват указателя мыши";
  return scope;
}

function callbackOnce(callback: (allowed: boolean) => void): (allowed: boolean) => void {
  let called = false;
  return (allowed) => {
    if (called) return;
    called = true;
    callback(allowed);
  };
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function safePageFilename(title: string): string {
  const normalized = title.replace(/[<>:"/\\|?*\u0000-\u001f]/gu, " ").replace(/\s+/gu, " ").trim().replace(/[. ]+$/u, "").slice(0, 120);
  return normalized || "Веб-страница";
}

/*
  Документ верхнего уровня, которому принадлежит запрос.

  Правила фильтров опираются на страницу, а не на адрес самого запроса: без
  этого не работают ни `$third-party`, ни `$domain=`, ни исключения. Кадр или
  WebContents могут быть уже уничтожены к моменту вызова, поэтому любое
  обращение защищено, а недоступный документ означает «не фильтровать».
*/
function adBlockDocumentUrl(details: { url: string; resourceType: string; frame?: WebFrameMain | null; webContents?: WebContents }): string | null {
  if (details.resourceType === "mainFrame") return details.url;
  try {
    const top = details.frame?.top;
    if (top && !top.detached && top.url) return top.url;
  } catch {
    /* Кадр исчез между запросом и обработчиком. */
  }
  try {
    const contents = details.webContents;
    if (contents && !contents.isDestroyed()) return contents.getURL() || null;
  } catch {
    /* WebContents уничтожен. */
  }
  return null;
}

function configureSpellchecker(persistentSession: Session): void {
  const available = persistentSession.availableSpellCheckerLanguages;
  if (!Array.isArray(available) || available.length === 0) return;
  const locale = Intl.DateTimeFormat().resolvedOptions().locale;
  const wanted = [locale, locale.split("-")[0], "ru-RU", "ru", "en-US", "en-GB"];
  const selected: string[] = [];
  for (const candidate of wanted) {
    const match = available.find((language) => language.toLowerCase() === candidate.toLowerCase());
    if (match && !selected.includes(match)) selected.push(match);
    if (selected.length === 2) break;
  }
  if (selected.length) persistentSession.setSpellCheckerLanguages(selected);
}

function hardenedWebPreferences(persistentSession: Session, preload?: string, allowDevTools = false) {
  return {
    session: persistentSession,
    ...(preload ? { preload } : {}),
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    devTools: allowDevTools,
    safeDialogs: true,
    safeDialogsMessage: "Этот сайт пытается открыть ещё одно диалоговое окно.",
    spellcheck: true,
    backgroundThrottling: true,
  };
}

function hiddenWebPreferences(persistentSession: Session, preload?: string, allowDevTools = false) {
  return { ...hardenedWebPreferences(persistentSession, preload, allowDevTools), disableDialogs: true };
}

export function isGoogleAuthenticationUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "accounts.google.com";
  } catch {
    return false;
  }
}

function printPage(webContents: WebContents): Promise<void> {
  return new Promise((resolve, reject) => {
    webContents.print({ printBackground: true }, (success, failureReason) => {
      if (success) resolve();
      else reject(new Error(failureReason ? "print_failed" : "print_cancelled"));
    });
  });
}

function isAllowedPopupUrl(url: string): boolean {
  return url === "about:blank" || isAllowedSpaceUrl(url);
}

function isRuntimeTarget(kind: AccountSpaceKind, url: string, pageTarget: PageAgentTarget = kind): boolean {
  try {
    if (new URL(url).protocol !== "https:") return false;
    if (pageTarget === "google_forms") return kind === "hh" && isGoogleFormsBrowserUrl(url);
    return pageTarget === "hh" ? kind === "hh" && isHhBrowserUrl(url) : kind === "deepseek" && isDeepSeekBrowserUrl(url);
  } catch {
    return false;
  }
}

function sameDocumentUrl(left: string, right: string): boolean {
  try {
    if (isHhBrowserUrl(left) && isHhBrowserUrl(right)) {
      const leftVacancy = normalizeHhVacancyUrl(left);
      const rightVacancy = normalizeHhVacancyUrl(right);
      if (leftVacancy.ok && rightVacancy.ok) return leftVacancy.canonicalUrl === rightVacancy.canonicalUrl;
      const leftSearch = normalizeHhSearchUrl(left);
      const rightSearch = normalizeHhSearchUrl(right);
      if (leftSearch.ok && rightSearch.ok) return leftSearch.normalizedUrl === rightSearch.normalizedUrl;
    }
    const leftUrl = new URL(left);
    const rightUrl = new URL(right);
    leftUrl.hash = "";
    rightUrl.hash = "";
    return leftUrl.href === rightUrl.href;
  } catch {
    return false;
  }
}

function parseSavedCandidateProfile(value: unknown): CandidateProfile | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const required = ["searchStrategy", "marketOffer", "desiredPrice", "stopFactors", "contacts"] as const;
  const fields = Object.fromEntries(required.map((key) => [key, savedProfileText(source[key])])) as Record<(typeof required)[number], string>;
  if (required.some((key) => !fields[key])) return null;
  const style = source.coverLetterStylePreferences === null || source.coverLetterStylePreferences === undefined ? null : savedProfileText(source.coverLetterStylePreferences);
  const profile = { ...fields, coverLetterStylePreferences: style || null };
  return { candidateProfileId: candidateProfileRevision(profile), ...profile, updatedAt: new Date().toISOString() };
}

function savedProfileText(value: unknown): string {
  return typeof value === "string" && value.length <= 100_000 && !/[\u0000\u007f]/u.test(value) ? value.trim() : "";
}

function credentialFillScript(origin: string, credential: { username: string; password: string }): string {
  return `(() => {
    if (location.origin !== ${JSON.stringify(origin)}) return { filled: false };
    const visible = (element) => !element.disabled && !element.readOnly && element.getClientRects().length > 0;
    const passwords = Array.from(document.querySelectorAll('input[type="password"]')).filter(visible);
    const passwordField = passwords[0];
    if (!passwordField) return { filled: false };
    const scope = passwordField.form ?? document;
    const fields = Array.from(scope.querySelectorAll('input')).filter(visible);
    const passwordIndex = fields.indexOf(passwordField);
    const usernameField = fields.slice(0, passwordIndex < 0 ? fields.length : passwordIndex).reverse().find((field) => {
      const type = (field.getAttribute('type') || 'text').toLowerCase();
      return type === 'email' || type === 'text' || type === 'tel';
    });
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) return { filled: false };
    if (usernameField) {
      setValue.call(usernameField, ${JSON.stringify(credential.username)});
      usernameField.dispatchEvent(new Event('input', { bubbles: true }));
      usernameField.dispatchEvent(new Event('change', { bubbles: true }));
    }
    setValue.call(passwordField, ${JSON.stringify(credential.password)});
    passwordField.dispatchEvent(new Event('input', { bubbles: true }));
    passwordField.dispatchEvent(new Event('change', { bubbles: true }));
    passwordField.focus({ preventScroll: true });
    return { filled: true };
  })()`;
}
