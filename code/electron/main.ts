import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { constants as osConstants, release as osRelease, setPriority, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, net, powerMonitor, powerSaveBlocker, protocol, screen, shell, type IpcMainEvent, type IpcMainInvokeEvent, type Rectangle } from "electron";
import {
  DESKTOP_IPC,
  parseBrowserAction,
  parseBrowserLibraryAction,
  parseBrowserBounds,
  parseBrowserPopupPoint,
  parseBrowserTabAction,
  parseCreateAccountSpaceInput,
  parseNavigationAction,
  parseNavigationUrl,
  parseOperationalRosterInput,
  parseCandidateCrmQuestionnaireAnswer,
  parseCandidateCrmRetryTaskId,
  parseCandidateCrmReplyResolution,
  parseCandidateCrmExportKind,
  parseCandidateCrmAutopilotControlInput,
  parseCandidateCrmSummaryRefreshInput,
  parseCandidateCrmSituationQuery,
  parseCandidateCrmSituationTimelineQuery,
  parseCandidateCrmFunnelStageQuery,
  parseCandidateCrmResumeViewTimelineQuery,
  parseCandidateCrmVacancyEvaluationPageQuery,
  parseCandidateCrmCompanyEvaluationPageQuery,
  parseCandidateCrmCompanyActivityQuery,
  parseCandidateCrmCompanyRef,
  parseCandidateCrmCompanyWatchInput,
  parseCandidateCrmCompanyResearchInput,
  parseCandidateCrmCompanyRepresentativeMutationInput,
  parseCandidateCrmOpportunityStageEvidenceMutationInput,
  parseCandidateCrmConversationAutopilotInput,
  parseCandidateCrmOpportunityAutopilotInput,
  parsePasswordVaultAction,
  parseRuntimeBindingInput,
  parseSelectedSpaceId,
  parseSpaceId,
  parseUpdateAction,
  resolveOmniboxInput,
  resolveOmniboxUrlInput,
  type BrowserCommand,
  type AccountSpaceHealth,
  type BrowserLibraryAction,
  type BrowserLibraryResult,
  type BrowserThemeSource,
  type DesktopWindowBackdrop,
  type DesktopErrorCode,
  type DesktopResult,
  type DesktopSnapshot,
  type FitContractCompileInput,
  type FitContractConfirmInput,
  type PasswordVaultAction,
  type PasswordVaultSnapshot,
} from "../src/desktop/contracts";
import { parseDesktopUserSettingsUpdate as parseUserSettingsUpdate } from "../src/desktop/userSettings";
import { SerialMutationQueue } from "../src/desktop/serialMutationQueue";
import { resolveShellAssetPath } from "../src/desktop/shellAssetPath";
import { selectWindowBackdrop } from "../src/desktop/windowBackdrop";
import { AccountSpaceRegistry } from "./accountSpaceRegistry";
import { BrowserHost } from "./browserHost";
import { browserCommandNeedsShellFocus, installBrowserShortcuts } from "./browserShortcuts";
import { buildOmniboxContextMenuTemplate, installPageContextMenu } from "./browserContextMenu";
import { DesktopRuntime } from "./desktopRuntime";
import { closeFileRuntimeSessionStores, createFileRuntimeSessionStore } from "./fileRuntimeSessionStore";
import { createSpaceWithRuntimeBindingGuard, setRuntimeBindingWithGuard } from "./runtimeBindingMutations";
import { UpdateCoordinator } from "./updateCoordinator";
import { nnBrowserUserAgent, oauthUserAgent } from "./userAgent";
import { createChromeCompatibilityProfile } from "./chromeCompatibility";
import { PasswordVault } from "./passwordVault";
import { buildTabContextMenuTemplate } from "./browserTabContextMenu";
import { BrowserProfile } from "./browserProfile";
import { BrowserProfileStore } from "./browserProfileStore";
import { BrowserDownloadsController } from "./browserDownloads";
import { buildNavigationHistoryMenuTemplate, buildTabSearchMenuTemplate, createBrowserApplicationMenu } from "./browserApplicationMenu";
import { SitePermissionStore } from "./sitePermissionStore";
import { CandidateCrmStore } from "./candidateCrmStore";
import { createCandidateCrmCoordinator, type CandidateCrmCoordinator } from "./candidateCrmCoordinator";
import { buildCandidateCrmSupportBundle, writeCandidateCrmJsonFile } from "./candidateCrmExport";
import { guardProcessOutput } from "./processOutput";
import { appendBackgroundErrorLog } from "./backgroundErrorLog";
import { BrowserRuntimeTrace } from "./browserRuntimeTrace";
import { CandidateCrmSituationStore } from "./candidateCrmSituationStore";
import { UserSettingsStore } from "./userSettingsStore";
import { AdBlockFilters } from "./adBlockFilters";
import { createAdBlockListFetch } from "./adBlockListSource";
import { candidateCrmSituationMarketSessionArchiveEntity } from "./candidateCrmSituationAnalysis";
import { resolveSmokeUserDataPolicy, retainedSmokeProfileManifest } from "../src/desktop/smokeUserDataPolicy";
import { RUNTIME_BRIDGE_KINDS } from "../src/runtime/contracts/runtimeBridgeKinds";
import { createFitContractCoordinator, type FitContractCoordinator } from "./fitContractCoordinator";

guardProcessOutput();

const moduleDirectory = fileURLToPath(new URL(".", import.meta.url));
const shellRendererRoot = resolve(moduleDirectory, "../renderer");
const shellUrl = "nn://app/electron.html";
const shellPreloadPath = resolve(moduleDirectory, "../preload/preload.cjs");
const pageAgentPreloadPath = resolve(moduleDirectory, "../page-agent/pageAgent.cjs");
const authenticationPreloadPath = resolve(moduleDirectory, "../authentication-preload/authenticationPreload.cjs");
const smokeScreenshotPath = app.isPackaged ? undefined : process.env.NN_DESKTOP_SMOKE_SCREENSHOT;
const smokeUserDataPolicy = app.isPackaged ? undefined : resolveSmokeUserDataPolicy({
  configuredPath: process.env.NN_DESKTOP_SMOKE_USER_DATA,
  retainConfirmation: process.env.NN_DESKTOP_SMOKE_RETAIN_SENSITIVE,
  sourceRoot: app.getAppPath(),
  tempRoot: tmpdir(),
});
const smokeClickSelector = app.isPackaged ? undefined : process.env.NN_DESKTOP_SMOKE_CLICK_SELECTOR;
// ponytail: one shutdown deadline; split it by subsystem only if close telemetry shows a need.
const closeFlushTimeoutMs = 10_000;
const runtimePriorityRefreshIntervalMs = 5_000;
const accountHealthIntervalMs = 10 * 60_000;
const accountHealthStaleMs = 20 * 60_000;
const registeredInvokeChannels = new Set<string>();
const NATIVE_WINDOW_THEME = {
  light: { background: "#F5EFE4", overlay: "#FEFBF5", symbols: "#2B201A" },
  dark: { background: "#18120D", overlay: "#221B15", symbols: "#E7E1D8" },
} as const;
// Материал окна рисует сама Windows под содержимым, поэтому фон окна и накладка
// заголовка обязаны быть прозрачными: сплошной цвет просто закрасил бы материал.
const TRANSPARENT_WINDOW_COLOR = "#00000000";
const WINDOWS_PERSONALIZE_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize";

// Пользователь может выключить эффекты прозрачности в параметрах Windows. Тогда
// DWM не рисует материал вовсе, и окно с прозрачным фоном стало бы не матовым, а
// сквозным: сквозь панель были бы видны чужие окна. Поэтому выключенная
// прозрачность для нас равна отсутствию материала.
function windowsTransparencyEffectsEnabled(): boolean {
  try {
    const output = execFileSync("reg", ["query", WINDOWS_PERSONALIZE_KEY, "/v", "EnableTransparency"], {
      encoding: "utf8",
      timeout: 2_000,
      windowsHide: true,
    });
    return /EnableTransparency\s+REG_DWORD\s+0x1\b/iu.test(output);
  } catch {
    return false;
  }
}

function resolveWindowBackdrop(): DesktopWindowBackdrop {
  return selectWindowBackdrop({
    platform: process.platform,
    osRelease: osRelease(),
    transparencyEffectsEnabled: process.platform === "win32" && windowsTransparencyEffectsEnabled(),
  });
}

let windowBackdrop: DesktopWindowBackdrop = resolveWindowBackdrop();

// Настройку прозрачности меняют в тех же «Параметрах», что и тему, поэтому
// пересчитываем материал вместе с темой: включили эффекты — стекло появилось,
// выключили — окно снова сплошное, без перезапуска.
function refreshWindowBackdrop(): boolean {
  const next = resolveWindowBackdrop();
  if (next === windowBackdrop) return false;
  windowBackdrop = next;
  return true;
}

function windowChromeColors(dark: boolean) {
  const theme = NATIVE_WINDOW_THEME[dark ? "dark" : "light"];
  const glass = windowBackdrop !== "none";
  return {
    background: glass ? TRANSPARENT_WINDOW_COLOR : theme.background,
    overlay: glass ? TRANSPARENT_WINDOW_COLOR : theme.overlay,
    symbols: theme.symbols,
  };
}

type AccountHealthCoordinator = {
  refresh(): Promise<AccountSpaceHealth[]>;
  dispose(): void;
};

function isRuntimeDiagnosticsRequest(value: unknown): value is { kind: typeof RUNTIME_BRIDGE_KINDS.runtimeDiagnostics } {
  return Boolean(
    value
    && typeof value === "object"
    && !Array.isArray(value)
    && Object.keys(value).length === 1
    && (value as { kind?: unknown }).kind === RUNTIME_BRIDGE_KINDS.runtimeDiagnostics,
  );
}

type BrowserPreferences = {
  theme: BrowserThemeSource;
  shellZoomFactor: number;
  window?: { bounds: Rectangle; maximized: boolean };
};

const authenticationUserAgent = oauthUserAgent(app.userAgentFallback);
app.userAgentFallback = nnBrowserUserAgent(app.userAgentFallback, app.getName(), app.getVersion());
if (smokeUserDataPolicy) {
  mkdirSync(smokeUserDataPolicy.path, { recursive: true });
  app.setPath("userData", smokeUserDataPolicy.path);
  if (smokeUserDataPolicy.retained) {
    writeFileSync(
      join(smokeUserDataPolicy.path, "NN-SENSITIVE-PROFILE.json"),
      `${JSON.stringify(retainedSmokeProfileManifest(), null, 2)}\n`,
      "utf8",
    );
  }
}

// Chromium 150 enables native Windows occlusion by default and can stop
// compositing the selected browser page when the shell is minimized.
// Keep this ordinary Chromium switch; do not replace it with registry edits,
// script injection or a helper executable just to keep workflows awake.
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");

app.on("select-client-certificate", (event, _webContents, _url, _certificateList, callback) => {
  // Electron otherwise picks the first OS certificate silently. NN Browser requires
  // an explicit chooser before mTLS credentials may be disclosed to a site.
  event.preventDefault();
  callback();
});

let mainWindow: BrowserWindow | null = null;
let browserHost: BrowserHost | null = null;
let desktopRuntime: DesktopRuntime | null = null;
let browserRuntimeTrace: BrowserRuntimeTrace | null = null;
let updateCoordinator: UpdateCoordinator | null = null;
let passwordVault: PasswordVault | null = null;
let browserProfile: BrowserProfile | null = null;
let userSettingsStore: UserSettingsStore | null = null;
let adBlockFilters: AdBlockFilters | null = null;
let browserDownloads: BrowserDownloadsController | null = null;
let accountHealthCoordinator: AccountHealthCoordinator | null = null;
let candidateCrmCoordinator: CandidateCrmCoordinator | null = null;
let fitContractCoordinator: FitContractCoordinator | null = null;
let candidateCrmSituationStore: CandidateCrmSituationStore | null = null;
let candidateCrmExportInFlight = false;
let accountHealth: AccountSpaceHealth[] = [];
let removeTransientListeners: (() => void) | null = null;
let powerSaveBlockerId: number | null = null;
let runtimePriorityRefreshTimer: ReturnType<typeof setInterval> | null = null;
const runtimePriorityPids = new Set<number>();
const desktopMutationQueue = new SerialMutationQueue();
let shuttingDown = false;
let systemSuspended = false;
let shellControlUnavailable = false;
let systemSuspendFence: Promise<void> | null = null;
let applicationMenuFingerprint = "";
let browserPreferences: BrowserPreferences = { theme: "system", shellZoomFactor: 1 };
let browserPreferencesWriteQueue: Promise<void> = Promise.resolve();
let appQuitRequested = false;

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

protocol.registerSchemesAsPrivileged([{
  scheme: "nn",
  privileges: { standard: true, secure: true, stream: true, codeCache: true },
}]);
app.setAppUserModelId("com.nn.browser");
app.on("before-quit", () => { appQuitRequested = true; });
app.on("second-instance", () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

app.whenReady().then(startApplication).catch(async (error: unknown) => {
  if (!app.isPackaged) console.error("[NN Browser] desktop startup failed", error);
  else {
    await appendBackgroundErrorLog(join(app.getPath("userData"), "logs", "startup-error.log"), error).catch(() => undefined);
    dialog.showErrorBox("NN Browser не запустился", "Локальная рабочая среда не смогла безопасно инициализироваться. Подробности сохранены в локальном startup-error.log.");
  }
  app.exit(1);
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) void createWindow();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

async function startApplication(): Promise<void> {
  browserPreferences = await readBrowserPreferences();
  nativeTheme.themeSource = browserPreferences.theme;
  protocol.handle("nn", (request) => {
    const assetPath = resolveShellAssetPath(shellRendererRoot, request.url);
    if (!assetPath || !existsSync(assetPath)) {
      if (!app.isPackaged) console.warn(`[NN Browser] shell asset missing: ${new URL(request.url).pathname}`);
      return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" } });
    }
    return net.fetch(pathToFileURL(assetPath).href);
  });
  await createWindow();
}

async function createWindow(): Promise<void> {
  if (!hasSingleInstanceLock || mainWindow) return;
  Menu.setApplicationMenu(null);
  applicationMenuFingerprint = "";

  const dark = nativeTheme.shouldUseDarkColors;
  const windowTheme = windowChromeColors(dark);
  const savedWindow = restoreWindowPreferences(browserPreferences.window);

  const primaryWorkArea = screen.getPrimaryDisplay().workAreaSize;
  const window = new BrowserWindow({
    width: savedWindow?.bounds.width ?? Math.min(1440, primaryWorkArea.width),
    height: savedWindow?.bounds.height ?? Math.min(920, primaryWorkArea.height),
    ...(savedWindow ? { x: savedWindow.bounds.x, y: savedWindow.bounds.y } : {}),
    minWidth: 640,
    minHeight: 360,
    show: false,
    autoHideMenuBar: true,
    ...(app.isPackaged ? {} : { icon: join(app.getAppPath(), "build", "icon.png") }),
    backgroundColor: windowTheme.background,
    ...(windowBackdrop === "none" ? {} : { backgroundMaterial: windowBackdrop }),
    title: "NN Browser",
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: windowTheme.overlay,
      symbolColor: windowTheme.symbols,
      height: 41,
    },
    webPreferences: {
      preload: shellPreloadPath,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: !app.isPackaged,
      safeDialogs: true,
      safeDialogsMessage: "Этот сайт пытается открыть ещё одно диалоговое окно.",
      spellcheck: true,
      backgroundThrottling: true,
    },
  });
  mainWindow = window;
  window.webContents.setZoomFactor(browserPreferences.shellZoomFactor);
  shuttingDown = false;
  systemSuspended = false;
  systemSuspendFence = null;
  let closing = false;
  let allowClose = false;
  let persistedMaximized = savedWindow?.maximized ?? false;

  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    if (url !== window.webContents.getURL()) event.preventDefault();
  });
  window.once("ready-to-show", () => {
    if (savedWindow?.maximized) window.maximize();
    // Материал назначается ещё раз на готовом окне: до первого показа Windows
    // иногда игнорирует его, и окно осталось бы просто прозрачным.
    if (windowBackdrop !== "none") window.setBackgroundMaterial(windowBackdrop);
    if (!smokeScreenshotPath) window.show();
  });

  let refreshApplicationMenu: () => void = () => undefined;
  const emitSnapshot = () => {
    syncPowerSaveBlocker();
    if (!closing && !window.isDestroyed() && !window.webContents.isDestroyed() && browserHost && updateCoordinator) {
      window.webContents.send(DESKTOP_IPC.snapshotChanged, snapshot());
      refreshApplicationMenu();
    }
  };
  const handleThemeUpdated = () => {
    refreshWindowBackdrop();
    applyWindowTheme(window);
    emitSnapshot();
  };
  nativeTheme.on("updated", handleThemeUpdated);
  const forwardBrowserCommand = (command: BrowserCommand) => {
    if (closing || window.isDestroyed() || window.webContents.isDestroyed()) return;
    if (command === "close-tab" && browserHost?.selectedTabId() === null && browserHost.tabs().length === 0) {
      window.close();
      return;
    }
    if (browserCommandNeedsShellFocus(command)) window.webContents.focus();
    window.webContents.send(DESKTOP_IPC.browserCommand, command);
  };
  const removeShellShortcuts = installBrowserShortcuts(
    window.webContents,
    forwardBrowserCommand,
    true,
    { allowDevTools: !app.isPackaged },
    (factor) => { void persistShellZoomFactor(factor).catch(reportBackgroundError); },
  );
  const removeShellContextMenu = installPageContextMenu(window, window.webContents, false);
  const handleAppCommand = (_event: Electron.Event, command: string) => {
    if (command !== "browser-backward" && command !== "browser-forward") return;
    void serializeDesktopMutation(() => requiredHost().navigate(command === "browser-backward" ? "back" : "forward")).catch(reportBackgroundError);
  };
  window.on("app-command", handleAppCommand);
  const handleFullscreenChanged = () => emitSnapshot();
  window.on("enter-full-screen", handleFullscreenChanged);
  window.on("leave-full-screen", handleFullscreenChanged);
  let windowStateTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleWindowStateWrite = () => {
    if (closing || smokeScreenshotPath || window.isDestroyed()) return;
    if (windowStateTimer) clearTimeout(windowStateTimer);
    windowStateTimer = setTimeout(() => {
      windowStateTimer = null;
      void persistWindowPreferences(window, persistedMaximized).catch(reportBackgroundError);
    }, 250);
  };
  const handleMaximize = () => {
    persistedMaximized = true;
    scheduleWindowStateWrite();
  };
  const handleUnmaximize = () => {
    if (!window.isFullScreen()) persistedMaximized = false;
    scheduleWindowStateWrite();
  };
  window.on("move", scheduleWindowStateWrite);
  window.on("resize", scheduleWindowStateWrite);
  window.on("maximize", handleMaximize);
  window.on("unmaximize", handleUnmaximize);
  const repaintAfterWindowRestore = () => browserHost?.repaintSelectedPage();
  window.on("restore", repaintAfterWindowRestore);
  window.on("show", repaintAfterWindowRestore);
  const settingsStore = new UserSettingsStore(join(app.getPath("userData"), "user-settings.v1.json"));
  await settingsStore.initialize();
  userSettingsStore = settingsStore;
  /* Блокировщик создаётся всегда, но выходит в сеть только пока включён
     тумблер: выключенный движок не скачивает списки и ничего не решает. */
  const adBlock = new AdBlockFilters({
    cacheDirectory: join(app.getPath("userData"), "ad-block"),
    fetchList: createAdBlockListFetch(),
    onDiagnostic: (diagnostic) => {
      if (diagnostic.kind === "refresh_failed") reportBackgroundError(new Error(`ad_block_lists_unavailable:${diagnostic.listId ?? "parse"}`));
    },
  });
  adBlockFilters = adBlock;
  adBlock.setEnabled(settingsStore.read().cockpitSettings?.general.adBlockEnabled === true);
  const registry = new AccountSpaceRegistry(join(app.getPath("userData"), "account-spaces.v1.json"));
  const profile = new BrowserProfile(
    new BrowserProfileStore(join(app.getPath("userData"), "browser-profile.v1.json")),
    emitSnapshot,
  );
  browserProfile = profile;
  await profile.initialize();
  const downloads = new BrowserDownloadsController(
    {
      read: async () => profile.snapshot().downloads,
      replace: (records) => profile.replaceDownloads(records),
    },
    (webContents) => browserHost?.spaceIdForWebContents(webContents) ?? null,
    { onChange: emitSnapshot, onError: reportBackgroundError },
  );
  browserDownloads = downloads;
  await downloads.initialize();
  let hhAccountHealthRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleHhAccountHealthRefresh = (_spaceId: string) => {
    if (closing) return;
    if (hhAccountHealthRefreshTimer) clearTimeout(hhAccountHealthRefreshTimer);
    hhAccountHealthRefreshTimer = setTimeout(() => {
      hhAccountHealthRefreshTimer = null;
      if (closing) return;
      const coordinator = accountHealthCoordinator;
      if (!coordinator) return;
      void coordinator.refresh().catch(reportBackgroundError);
    }, 750);
    hhAccountHealthRefreshTimer.unref?.();
  };
  browserHost = new BrowserHost(window, registry, emitSnapshot, forwardBrowserCommand, pageAgentPreloadPath, {
    adBlock,
    allowDevTools: !app.isPackaged,
    authenticationPreloadPath,
    authenticationUserAgent,
    chromeCompatibility: createChromeCompatibilityProfile({
      defaultUserAgent: app.userAgentFallback,
      fullVersion: process.versions.chrome ?? "0.0.0.0",
      locale: app.getLocale(),
      platform: process.platform,
      arch: process.arch,
    }),
    onAccountStateMayHaveChanged: scheduleHhAccountHealthRefresh,
    onHistoryVisit: (visit) => { if (!closing) void profile.recordVisit(visit).catch(reportBackgroundError); },
    onSessionConfigured: (persistentSession) => { if (!closing) downloads.attach(persistentSession); },
    readCandidateProfileSnapshot: async () => settingsStore.readCandidateProfileSnapshot(),
    permissionStore: new SitePermissionStore(join(app.getPath("userData"), "site-permissions.v1.json")),
  });
  passwordVault = new PasswordVault(join(app.getPath("userData"), "password-vault.v1.json"));
  updateCoordinator = new UpdateCoordinator(
    () => desktopMutationQueue.isIdle() && browserHost !== null && browserHost.focus().executionSpaceId === null,
    emitSnapshot,
  );
  await browserHost.initialize();
  const runtimeTrace = new BrowserRuntimeTrace(join(app.getPath("userData"), "logs", "browser-runtime.ndjson"));
  browserRuntimeTrace = runtimeTrace;
  const runtimeSessionStore = createFileRuntimeSessionStore(
    join(app.getPath("userData"), "runtime-sessions.v1.json"),
    runtimeTrace.sink,
    { backgroundSqliteWrites: true },
  );
  const candidateCrmStore = new CandidateCrmStore(join(app.getPath("userData"), "candidate-crm"));
  try {
    candidateCrmSituationStore = new CandidateCrmSituationStore(join(app.getPath("userData"), "candidate-crm", "situation-analytics.v1.sqlite"));
  } catch (error) {
    candidateCrmSituationStore = null;
    reportBackgroundError(error);
  }
  candidateCrmCoordinator = createCandidateCrmCoordinator(
    browserHost,
    candidateCrmStore,
    runtimeSessionStore,
    reportBackgroundError,
    candidateCrmSituationStore ?? undefined,
    runtimeTrace.sink,
  );
  fitContractCoordinator = createFitContractCoordinator(
    browserHost,
    candidateCrmStore,
    runtimeSessionStore,
    async (contract) => {
      try {
        candidateCrmSituationStore?.recordFitContractRevision(contract);
      } catch (error) {
        reportBackgroundError(error);
      }
    },
    runtimeTrace.sink,
  );
  desktopRuntime = new DesktopRuntime(
    browserHost,
    runtimeSessionStore,
    emitSnapshot,
    {
      store: candidateCrmStore,
      currentHhSpaceId: () => browserHost?.focus().hhSpaceId ?? null,
      currentHhSubjectKey: (spaceId) => browserHost?.hhSubjectKey(spaceId) ?? Promise.resolve(null),
      readCandidateProfile: () => browserHost?.readSavedCandidateProfile() ?? Promise.resolve(null),
      beforeAutoApplyStart: () => candidateCrmCoordinator?.yieldBrowserLane() ?? Promise.resolve(),
      archiveRuntimeState: async (state, boundary) => {
        const marketSession = candidateCrmSituationMarketSessionArchiveEntity(state);
        if (marketSession) await candidateCrmStore.upsertEntities([marketSession]);
        try {
          candidateCrmSituationStore?.ingestRuntimeState(state, boundary);
        } catch (error) {
          reportBackgroundError(error);
        }
      },
      onError: reportBackgroundError,
    },
    reportBackgroundError,
    runtimeTrace.sink,
    { claimResumeUpkeepAttempt: (spaceId) => settingsStore.claimResumeUpkeepAttempt(spaceId) },
  );
  await desktopRuntime.initialize();
  await candidateCrmCoordinator.recoverAccountSpaceDeletions(removeLocalAccountSpaceData);
  let shellFailureEpoch = 0;
  let shellFailureFence: Promise<void> | null = null;
  let shellRecovery: { epoch: number; promise: Promise<void> } | null = null;
  let resumeSystemAfterShellRecovery: () => void = () => undefined;
  const beginShellControlFailure = (reason: string): number | null => {
    if (closing || window.isDestroyed()) return null;
    if (shellControlUnavailable && shellFailureFence) return shellFailureEpoch;
    shellControlUnavailable = true;
    shellFailureEpoch += 1;
    browserHost?.suspendBackgroundWork();
    reportBackgroundError(new Error(reason));
    const runtime = desktopRuntime;
    const crm = candidateCrmCoordinator;
    const fence = (async () => {
      await Promise.all([runtime?.suspend(), crm?.suspend()]);
      await desktopMutationQueue.waitForIdle();
      await Promise.all([runtime?.suspend(), crm?.suspend()]);
    })();
    shellFailureFence = fence;
    void fence.catch(reportBackgroundError);
    return shellFailureEpoch;
  };
  const finishShellControlRecovery = (epoch: number): Promise<void> => {
    if (shellRecovery?.epoch === epoch) return shellRecovery.promise;
    const fence = shellFailureFence;
    if (!fence) return Promise.resolve();
    const recovery = (async () => {
      try {
        await fence;
        if (closing || window.isDestroyed() || epoch !== shellFailureEpoch) return;
        if (!systemSuspended) {
          browserHost?.resumeBackgroundWork();
          desktopRuntime?.resumeAfterSystemSuspend();
          await candidateCrmCoordinator?.resumeAfterSystemSuspend().catch(reportBackgroundError);
        }
        if (closing || window.isDestroyed() || epoch !== shellFailureEpoch) return;
        shellControlUnavailable = false;
        shellFailureFence = null;
        emitSnapshot();
        if (systemSuspended) resumeSystemAfterShellRecovery();
      } catch (error) {
        browserHost?.suspendBackgroundWork();
        reportBackgroundError(error);
        throw error;
      }
    })().finally(() => {
      if (shellRecovery?.promise === recovery) shellRecovery = null;
    });
    shellRecovery = { epoch, promise: recovery };
    return recovery;
  };
  const handleShellUnresponsive = () => { beginShellControlFailure("shell_renderer_unresponsive"); };
  const handleShellResponsive = () => {
    if (shellControlUnavailable) void finishShellControlRecovery(shellFailureEpoch).catch(() => undefined);
  };
  const reloadShellAfterCrash = async (epoch: number): Promise<void> => {
    while (!closing && !window.isDestroyed() && epoch === shellFailureEpoch) {
      try {
        await window.loadURL(shellUrl);
        await finishShellControlRecovery(epoch);
        return;
      } catch (error) {
        reportBackgroundError(error);
        if (closing || window.isDestroyed() || epoch !== shellFailureEpoch) return;
        const choice = await dialog.showMessageBox(window, {
          type: "error",
          title: "Интерфейс NN не восстановился",
          message: "Работа с сайтами остановлена, данные сохранены.",
          detail: "Можно повторить безопасную загрузку интерфейса или закрыть NN.",
          buttons: ["Повторить", "Закрыть NN"],
          defaultId: 0,
          cancelId: 1,
          noLink: true,
        });
        if (choice.response !== 0) {
          window.close();
          return;
        }
      }
    }
  };
  const handleShellRendererGone = (_event: Electron.Event, details: Electron.RenderProcessGoneDetails) => {
    const epoch = beginShellControlFailure(`shell_renderer_gone:${details.reason}`);
    if (epoch === null || closing || window.isDestroyed()) return;
    void reloadShellAfterCrash(epoch);
  };
  window.webContents.on("unresponsive", handleShellUnresponsive);
  window.webContents.on("responsive", handleShellResponsive);
  window.webContents.on("render-process-gone", handleShellRendererGone);
  syncPowerSaveBlocker();
  refreshApplicationMenu = () => installApplicationMenu(window, forwardBrowserCommand);
  refreshApplicationMenu();
  let producersRemoved = false;
  const removeWindowProducers = () => {
    if (producersRemoved) return;
    producersRemoved = true;
    if (hhAccountHealthRefreshTimer) {
      clearTimeout(hhAccountHealthRefreshTimer);
      hhAccountHealthRefreshTimer = null;
    }
    removeIpc();
    removeShellShortcuts();
    removeShellContextMenu();
    accountHealthCoordinator?.dispose();
    candidateCrmCoordinator?.dispose();
    window.webContents.removeListener("unresponsive", handleShellUnresponsive);
    window.webContents.removeListener("responsive", handleShellResponsive);
    window.webContents.removeListener("render-process-gone", handleShellRendererGone);
    window.removeListener("app-command", handleAppCommand);
    window.removeListener("enter-full-screen", handleFullscreenChanged);
    window.removeListener("leave-full-screen", handleFullscreenChanged);
    window.removeListener("move", scheduleWindowStateWrite);
    window.removeListener("resize", scheduleWindowStateWrite);
    window.removeListener("maximize", handleMaximize);
    window.removeListener("unmaximize", handleUnmaximize);
    window.removeListener("restore", repaintAfterWindowRestore);
    window.removeListener("show", repaintAfterWindowRestore);
    Menu.setApplicationMenu(null);
    applicationMenuFingerprint = "";
  };
  window.on("close", (event) => {
    if (allowClose) return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    shuttingDown = true;
    accountHealthCoordinator?.dispose();
    Menu.setApplicationMenu(null);
    browserHost?.enterTerminalSafeMode();
    if (windowStateTimer) {
      clearTimeout(windowStateTimer);
      windowStateTimer = null;
    }
    const flush = async () => {
      browserHost?.enterTerminalSafeMode();
      await Promise.all([desktopRuntime?.suspend(), candidateCrmCoordinator?.suspend("restart")]);
      await desktopMutationQueue.waitForIdle();
      await desktopRuntime?.shutdown();
      await candidateCrmCoordinator?.shutdown();
      await closeFileRuntimeSessionStores();
      await runtimeTrace.flush();
      await downloads.flush();
      await Promise.all([profile.flush(), settingsStore.flush()]);
      await persistWindowPreferences(window, persistedMaximized);
    };
    const finishClose = () => {
      if (window.isDestroyed()) return;
      removeWindowProducers();
      downloads.dispose();
      allowClose = true;
      window.close();
      if (appQuitRequested) app.quit();
    };
    const reportCloseFailure = async (error: unknown) => {
      reportBackgroundError(error);
      if (window.isDestroyed()) return;
      await dialog.showMessageBox(window, {
        type: "error",
        title: "NN не закрылся, чтобы не потерять данные",
        message: "Не удалось надёжно сохранить сессию и CRM.",
        detail: "NN остаётся в безопасном режиме без новых команд. Проверьте свободное место на диске — после подтверждения сохранение будет повторено.",
        buttons: ["Повторить сохранение"],
        defaultId: 0,
        noLink: true,
      });
      if (window.isDestroyed()) return;
      try {
        await flush();
        finishClose();
      } catch (retryError) {
        await reportCloseFailure(retryError);
      }
    };
    const flushPromise = flush();
    void settlesWithin(flushPromise, closeFlushTimeoutMs).then(async (flushed) => {
      if (flushed) {
        finishClose();
        return;
      }
      reportBackgroundError(new Error("desktop_close_flush_timeout"));
      if (!window.isDestroyed()) {
        await dialog.showMessageBox(window, {
          type: "info",
          title: "NN ещё сохраняет данные",
          message: "Закрытие занимает больше обычного.",
          detail: "Окно закроется после завершения сохранения сессии и CRM.",
          buttons: ["Ждать"],
          defaultId: 0,
          noLink: true,
        });
      }
      try {
        await flushPromise;
        finishClose();
      } catch (error) {
        await reportCloseFailure(error);
      }
    }, reportCloseFailure);
  });
  window.on("closed", () => {
    if (windowStateTimer) clearTimeout(windowStateTimer);
    removeWindowProducers();
    try {
      desktopRuntime?.dispose();
      browserHost?.dispose();
    } finally {
      nativeTheme.removeListener("updated", handleThemeUpdated);
      stopRuntimePerformanceMode();
      if (powerSaveBlockerId !== null) {
        powerSaveBlocker.stop(powerSaveBlockerId);
        powerSaveBlockerId = null;
      }
      updateCoordinator?.dispose();
      adBlockFilters?.dispose();
      adBlockFilters = null;
      downloads.dispose();
      browserHost = null;
      passwordVault = null;
      browserDownloads = null;
      browserProfile?.close();
      browserProfile = null;
      desktopRuntime = null;
      updateCoordinator = null;
      accountHealthCoordinator = null;
      candidateCrmCoordinator = null;
      fitContractCoordinator = null;
      candidateCrmStore.close();
      candidateCrmSituationStore?.close();
      candidateCrmSituationStore = null;
      accountHealth = [];
      shellControlUnavailable = false;
      mainWindow = null;
    }
  });
  registerIpc(window);
  updateCoordinator.initialize();
  await window.loadURL(shellUrl);
  accountHealthCoordinator = createAccountHealthCoordinator(browserHost, emitSnapshot, () => {
    if (closing || systemSuspended || shellControlUnavailable) return;
    void candidateCrmCoordinator?.runNow("resume", false).catch(reportBackgroundError);
  });
  await Promise.all([
    accountHealthCoordinator.refresh(),
    candidateCrmCoordinator.start(),
  ]);
  let powerSuspended = false;
  let screenLocked = false;
  let resumeInFlight: Promise<void> | null = null;
  let resumeRetryTimer: ReturnType<typeof setTimeout> | null = null;
  const createSystemSuspendFence = () => {
    const runtime = desktopRuntime;
    const crm = candidateCrmCoordinator;
    const fence = (async () => {
      await Promise.all([runtime?.suspend(), crm?.suspend()]);
      await desktopMutationQueue.waitForIdle();
      await Promise.all([runtime?.suspend(), crm?.suspend()]);
    })();
    void fence.catch(reportBackgroundError);
    return fence;
  };
  const beginSystemSuspend = () => {
    if (closing) return;
    if (resumeRetryTimer) {
      clearTimeout(resumeRetryTimer);
      resumeRetryTimer = null;
    }
    systemSuspended = true;
    browserHost?.suspendBackgroundWork();
    systemSuspendFence = createSystemSuspendFence();
  };
  const scheduleResumeRetry = () => {
    if (resumeRetryTimer || closing || !systemSuspended || powerSuspended || screenLocked || shellControlUnavailable) return;
    resumeRetryTimer = setTimeout(() => {
      resumeRetryTimer = null;
      tryResumeAfterSystemSuspend();
    }, 1_000);
    resumeRetryTimer.unref?.();
  };
  const tryResumeAfterSystemSuspend = () => {
    if (closing || !systemSuspended || powerSuspended || screenLocked || shellControlUnavailable || resumeInFlight) return;
    let fence = systemSuspendFence ?? Promise.resolve();
    const resume = (async () => {
      try {
        try {
          await fence;
        } catch {
          if (closing || powerSuspended || screenLocked || shellControlUnavailable || systemSuspendFence !== fence) return;
          browserHost?.suspendBackgroundWork();
          fence = createSystemSuspendFence();
          systemSuspendFence = fence;
          await fence;
        }
        if (closing || powerSuspended || screenLocked || shellControlUnavailable || systemSuspendFence !== fence) return;
        browserHost?.resumeBackgroundWork();
        desktopRuntime?.resumeAfterSystemSuspend();
        await accountHealthCoordinator?.refresh();
        if (closing || powerSuspended || screenLocked || shellControlUnavailable || systemSuspendFence !== fence) return;
        await candidateCrmCoordinator?.resumeAfterSystemSuspend();
        if (closing || powerSuspended || screenLocked || shellControlUnavailable || systemSuspendFence !== fence) return;
        systemSuspended = false;
        systemSuspendFence = null;
      } catch (error) {
        browserHost?.suspendBackgroundWork();
        throw error;
      }
    })().catch(reportBackgroundError).finally(() => {
      if (resumeInFlight === resume) resumeInFlight = null;
      if (systemSuspended && !powerSuspended && !screenLocked && !shellControlUnavailable) scheduleResumeRetry();
    });
    resumeInFlight = resume;
  };
  resumeSystemAfterShellRecovery = tryResumeAfterSystemSuspend;
  const handleSystemSuspend = () => {
    powerSuspended = true;
    beginSystemSuspend();
  };
  const handleSystemResume = () => {
    powerSuspended = false;
    tryResumeAfterSystemSuspend();
  };
  const handleScreenLocked = () => {
    screenLocked = true;
    beginSystemSuspend();
  };
  const handleScreenUnlocked = () => {
    screenLocked = false;
    tryResumeAfterSystemSuspend();
  };
  powerMonitor.on("suspend", handleSystemSuspend);
  powerMonitor.on("resume", handleSystemResume);
  powerMonitor.on("lock-screen", handleScreenLocked);
  powerMonitor.on("unlock-screen", handleScreenUnlocked);
  const removeRegisteredTransientListeners = removeTransientListeners;
  removeTransientListeners = () => {
    removeRegisteredTransientListeners?.();
    powerMonitor.removeListener("suspend", handleSystemSuspend);
    powerMonitor.removeListener("resume", handleSystemResume);
    powerMonitor.removeListener("lock-screen", handleScreenLocked);
    powerMonitor.removeListener("unlock-screen", handleScreenUnlocked);
  };
  if (smokeScreenshotPath) {
    await captureSmokeScreenshot(window, smokeScreenshotPath);
    app.quit();
    return;
  }

}

async function captureSmokeScreenshot(window: BrowserWindow, outputPath: string): Promise<void> {
  if (!window.isVisible()) {
    window.showInactive();
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  await new Promise((resolveDelay) => setTimeout(resolveDelay, smokeClickSelector ? 1_500 : 3_000));
  if (smokeClickSelector) {
    const selectors = smokeClickSelector.split("\n").map((selector) => selector.trim()).filter(Boolean);
    if (!selectors.length || selectors.some((selector) => selector.length > 256 || /[\u0000-\u001f\u007f]/u.test(selector))) throw new Error("desktop_smoke_click_selector_invalid");
    const globalStateBefore = await window.webContents.executeJavaScript(smokeGlobalStateScript, true) as SmokeGlobalState;
    for (const selector of selectors) {
      const clicked = await window.webContents.executeJavaScript(`(() => { const target = document.querySelector(${JSON.stringify(selector)}); if (!target || typeof target.click !== 'function') return false; target.click(); return true; })()`, true);
      if (clicked !== true) throw new Error("desktop_smoke_click_target_missing");
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 750));
    const globalStateAfter = await window.webContents.executeJavaScript(smokeGlobalStateScript, true) as SmokeGlobalState;
    const portalNodes = await window.webContents.executeJavaScript(`Array.from(document.querySelectorAll('.product-dialog-overlay,.product-dialog-content,.settings-ui-dialog-overlay,.settings-ui-dialog-content,.gbm-backdrop,.gbm-layer,.smp-root,.smp-dialog')).map((node) => { const portalHost = node.closest('[data-nn-native-portal-host]'); const panelHost = node.closest('.nn-native-panel-body'); const host = portalHost ?? panelHost; const rect = node.getBoundingClientRect(); const hostRect = host?.getBoundingClientRect(); return { kind: node.matches('.product-dialog-overlay,.settings-ui-dialog-overlay,.gbm-backdrop,.smp-root') ? 'overlay' : 'content', nativeHost: portalHost ? node.parentElement === portalHost : Boolean(panelHost), rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, hostRect: hostRect ? { x: hostRect.x, y: hostRect.y, width: hostRect.width, height: hostRect.height } : null }; })`, true) as SmokePortalNode[];
    if (portalNodes.length) assertSmokePortalGeometry(portalNodes, globalStateBefore, globalStateAfter);
  }
  window.webContents.invalidate();
  await window.webContents.executeJavaScript("new Promise((resolveFrame) => requestAnimationFrame(() => requestAnimationFrame(resolveFrame)))", true);
  await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  const image = await window.webContents.capturePage();
  const resolvedOutput = resolve(outputPath);
  await mkdir(dirname(resolvedOutput), { recursive: true });
  await writeFile(resolvedOutput, image.toPNG());
}

type SmokeRect = { x: number; y: number; width: number; height: number };
type SmokePortalNode = { kind: "overlay" | "content"; nativeHost: boolean; rect: SmokeRect; hostRect: SmokeRect | null };
type SmokeGlobalState = {
  bodyAriaHidden: string | null;
  bodyInert: boolean;
  bodyOverflow: string;
  bodyPointerEvents: string;
  bodyScrollLocked: boolean;
  htmlAriaHidden: string | null;
  htmlInert: boolean;
  htmlOverflow: string;
  htmlPointerEvents: string;
  rootAriaHidden: string | null;
  rootInert: boolean | null;
  rootPointerEvents: string | null;
  shellAriaHidden: string | null;
  shellInert: boolean | null;
};

const smokeGlobalStateScript = `(() => { const html = document.documentElement; const body = document.body; const root = document.getElementById('root'); const shell = document.querySelector('.desktop-shell'); return { bodyAriaHidden: body.getAttribute('aria-hidden'), bodyInert: body.inert === true, bodyOverflow: body.style.overflow, bodyPointerEvents: getComputedStyle(body).pointerEvents, bodyScrollLocked: body.hasAttribute('data-scroll-locked'), htmlAriaHidden: html.getAttribute('aria-hidden'), htmlInert: html.inert === true, htmlOverflow: html.style.overflow, htmlPointerEvents: getComputedStyle(html).pointerEvents, rootAriaHidden: root?.getAttribute('aria-hidden') ?? null, rootInert: root ? root.inert === true : null, rootPointerEvents: root ? getComputedStyle(root).pointerEvents : null, shellAriaHidden: shell?.getAttribute('aria-hidden') ?? null, shellInert: shell ? shell.inert === true : null }; })()`;

function assertSmokePortalGeometry(nodes: SmokePortalNode[], before: SmokeGlobalState, after: SmokeGlobalState): void {
  if (!Array.isArray(nodes) || !nodes.some((node) => node.kind === "content")) {
    throw new Error("desktop_smoke_dialog_missing");
  }
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error("desktop_smoke_dialog_globally_modal");
  const tolerance = 1;
  for (const node of nodes) {
    const host = node.hostRect;
    const rect = node.rect;
    const insideHost = host
      && rect.width > 0
      && rect.height > 0
      && rect.x >= host.x - tolerance
      && rect.y >= host.y - tolerance
      && rect.x + rect.width <= host.x + host.width + tolerance
      && rect.y + rect.height <= host.y + host.height + tolerance;
    if (!node.nativeHost || !insideHost) throw new Error("desktop_smoke_dialog_outside_native_panel");
  }
}

function registerIpc(window: BrowserWindow): void {
  removeIpc();
  registerHandler(DESKTOP_IPC.snapshot, window, async () => snapshot());
  registerHandler(DESKTOP_IPC.createSpace, window, async (_event, value) => {
    const input = parseCreateAccountSpaceInput(value);
    await createSpaceWithRuntimeBindingGuard(requiredHost(), requiredRuntime(), input);
    void accountHealthCoordinator?.refresh();
    return snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.deleteSpace, window, async (_event, value) => {
    const spaceId = parseSpaceId(value);
    await requiredRuntime().assertRuntimeBindingMutable();
    await requiredCandidateCrmCoordinator().removeAccountSpace(spaceId, () => removeLocalAccountSpaceData(spaceId));
    void accountHealthCoordinator?.refresh().catch(reportBackgroundError);
    return snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.closeSpace, window, async (_event, value) => {
    await requiredHost().closeSpace(parseSpaceId(value));
    return snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.selectSpace, window, async (_event, value) => {
    await requiredHost().selectSpace(parseSelectedSpaceId(value));
    return snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.manageTabs, window, async (_event, value) => {
    await requiredHost().manageTabs(parseBrowserTabAction(value));
    return snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.inspectAccountSpaces, window, async () => requiredAccountHealthCoordinator().refresh());
  registerHandler(DESKTOP_IPC.inspectDeepSeekSpaces, window, async () => requiredHost().inspectDeepSeekSpaces());
  registerHandler(DESKTOP_IPC.candidateCrmSnapshot, window, async () => requiredCandidateCrmCoordinator().snapshot());
  registerHandler(DESKTOP_IPC.candidateCrmSituation, window, async (_event, value) => requiredCandidateCrmCoordinator().situation(parseCandidateCrmSituationQuery(value)));
  registerHandler(DESKTOP_IPC.candidateCrmResumeViewTimeline, window, async (_event, value) => requiredCandidateCrmCoordinator().resumeViewTimeline(parseCandidateCrmResumeViewTimelineQuery(value)));
  registerHandler(DESKTOP_IPC.candidateCrmSituationTimeline, window, async (_event, value) => requiredCandidateCrmCoordinator().situationTimeline(parseCandidateCrmSituationTimelineQuery(value)));
  registerHandler(DESKTOP_IPC.candidateCrmFunnelStage, window, async (_event, value) => requiredCandidateCrmCoordinator().funnelStage(parseCandidateCrmFunnelStageQuery(value)));
  registerHandler(DESKTOP_IPC.candidateCrmVacancyEvaluationPage, window, async (_event, value) => requiredCandidateCrmCoordinator().vacancyEvaluationPage(parseCandidateCrmVacancyEvaluationPageQuery(value)));
  registerHandler(DESKTOP_IPC.candidateCrmCompanyEvaluationPage, window, async (_event, value) => requiredCandidateCrmCoordinator().companyEvaluationPage(parseCandidateCrmCompanyEvaluationPageQuery(value)));
  registerHandler(DESKTOP_IPC.candidateCrmCompanyActivity, window, async (_event, value) => requiredCandidateCrmCoordinator().companyActivity(parseCandidateCrmCompanyActivityQuery(value)));
  registerHandler(DESKTOP_IPC.candidateCrmSituationRetry, window, async (_event, value) => requiredCandidateCrmCoordinator().retrySituationAnalysis(parseCandidateCrmSituationQuery(value)));
  registerHandler(DESKTOP_IPC.candidateCrmRefresh, window, async () => {
    const coordinator = requiredCandidateCrmCoordinator();
    await coordinator.runNow("manual", false);
    return coordinator.snapshot();
  });
  registerHandler(DESKTOP_IPC.candidateCrmSummaryRefresh, window, async (_event, value) => {
    const input = parseCandidateCrmSummaryRefreshInput(value);
    const coordinator = requiredCandidateCrmCoordinator();
    await coordinator.refreshSummary("consent" in input ? input.consent : undefined);
    return coordinator.snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.candidateCrmCompanyRefresh, window, async (_event, value) => {
    const input = parseCandidateCrmCompanyRef(value);
    const coordinator = requiredCandidateCrmCoordinator();
    await coordinator.refreshCompany(input.accountSpaceId, input.employerId);
    return coordinator.snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.candidateCrmCompanyWatch, window, async (_event, value) => {
    const input = parseCandidateCrmCompanyWatchInput(value);
    const coordinator = requiredCandidateCrmCoordinator();
    await coordinator.setCompanyWatch(input.accountSpaceId, input.employerId, input.enabled);
    return coordinator.snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.candidateCrmCompanyResearch, window, async (_event, value) => {
    const input = parseCandidateCrmCompanyResearchInput(value);
    const coordinator = requiredCandidateCrmCoordinator();
    await coordinator.researchCompany(input.accountSpaceId, input.employerId, input.consent);
    return coordinator.snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.candidateCrmCompanyRepresentative, window, async (_event, value) => {
    const input = parseCandidateCrmCompanyRepresentativeMutationInput(value);
    const coordinator = requiredCandidateCrmCoordinator();
    await coordinator.mutateCompanyRepresentative(input);
    return coordinator.snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.candidateCrmOpportunityStageEvidence, window, async (_event, value) => {
    const input = parseCandidateCrmOpportunityStageEvidenceMutationInput(value);
    return requiredCandidateCrmCoordinator().mutateOpportunityStageEvidence(input);
  }, true);
  registerHandler(DESKTOP_IPC.candidateCrmConversation, window, async (_event, value) => {
    if (typeof value !== "string") throw new Error("candidate_crm_invalid_conversation_id");
    return requiredCandidateCrmCoordinator().conversation(value);
  });
  registerHandler(DESKTOP_IPC.candidateCrmAutopilot, window, async (_event, value) => {
    const input = parseCandidateCrmAutopilotControlInput(value);
    const coordinator = requiredCandidateCrmCoordinator();
    await coordinator.setAutopilot(input);
    return coordinator.snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.candidateCrmConversationAutopilot, window, async (_event, value) => {
    const input = parseCandidateCrmConversationAutopilotInput(value);
    const coordinator = requiredCandidateCrmCoordinator();
    await coordinator.setConversationAutopilot(input.conversationId, input.enabled);
    return coordinator.snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.candidateCrmOpportunityAutopilot, window, async (_event, value) => {
    const input = parseCandidateCrmOpportunityAutopilotInput(value);
    const coordinator = requiredCandidateCrmCoordinator();
    await coordinator.setOpportunityAutopilot(input.opportunityId, input.enabled);
    return coordinator.snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.candidateCrmQuestionnaireAnswer, window, async (_event, value) => {
    const input = parseCandidateCrmQuestionnaireAnswer(value);
    const coordinator = requiredCandidateCrmCoordinator();
    await coordinator.answerQuestionnaire(input.taskId, input.answers);
    return coordinator.snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.candidateCrmQuestionnaireDismiss, window, async (_event, value) => {
    const taskId = parseCandidateCrmRetryTaskId(value);
    const coordinator = requiredCandidateCrmCoordinator();
    await coordinator.dismissQuestionnaire(taskId);
    return coordinator.snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.candidateCrmQuestionnaireRetry, window, async (_event, value) => {
    const taskId = parseCandidateCrmRetryTaskId(value);
    const coordinator = requiredCandidateCrmCoordinator();
    await coordinator.retryQuestionnaire(taskId);
    return coordinator.snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.candidateCrmReplyResolve, window, async (_event, value) => {
    const input = parseCandidateCrmReplyResolution(value);
    const coordinator = requiredCandidateCrmCoordinator();
    await coordinator.resolveReply(input.taskId, input.action, "actionHash" in input ? input.actionHash : undefined);
    return coordinator.snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.candidateCrmExport, window, async (_event, value) => {
    if (candidateCrmExportInFlight) throw new Error("candidate_crm_export_busy");
    candidateCrmExportInFlight = true;
    try {
    const kind = parseCandidateCrmExportKind(value);
    const exportedAt = new Date().toISOString();
    const timestamp = exportedAt.replace(/[:.]/gu, "-");
    if (kind === "personal_archive") {
      const confirmation = await dialog.showMessageBox(window, {
        type: "warning",
        title: "Сохранить текущие данные Candidate CRM?",
        message: "Файл будет содержать личные данные поиска работы.",
        detail: "В него войдут профиль, вакансии, работодатели, переписки, анкеты и квитанции действий. Храните файл как личные документы и не отправляйте его в поддержку — для поддержки есть отдельный обезличенный пакет.",
        buttons: ["Выбрать место", "Отмена"],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      });
      if (confirmation.response !== 0) return { canceled: true, fileName: null };
    }
    const destination = await dialog.showSaveDialog(window, {
      title: kind === "personal_archive" ? "Сохранить текущие данные Candidate CRM" : "Сохранить обезличенный пакет диагностики",
      defaultPath: join(app.getPath("downloads"), kind === "personal_archive" ? `NN Candidate CRM Current ${timestamp}.json` : `NN Support ${timestamp}.json`),
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (destination.canceled || !destination.filePath) return { canceled: true, fileName: null };
    const coordinator = requiredCandidateCrmCoordinator();
    if (kind === "personal_archive") {
      await coordinator.writePersonalArchive(destination.filePath, exportedAt, requiredUserSettings().readCandidateProfileSnapshot());
    } else {
      const payload = buildCandidateCrmSupportBundle(await coordinator.exportSnapshot(), {
        appVersion: app.getVersion(),
        electronVersion: process.versions.electron ?? "unknown",
        chromiumVersion: process.versions.chrome ?? "unknown",
        platform: process.platform,
        arch: process.arch,
      }, exportedAt);
      await writeCandidateCrmJsonFile(destination.filePath, payload);
    }
    return { canceled: false, fileName: basename(destination.filePath) };
    } finally {
      candidateCrmExportInFlight = false;
    }
  });
  registerHandler(DESKTOP_IPC.fitContractCompile, window, async (_event, value) =>
    requiredFitContractCoordinator().compile(value as FitContractCompileInput));
  registerHandler(DESKTOP_IPC.fitContractLatest, window, async () =>
    requiredFitContractCoordinator().readLatest());
  registerHandler(DESKTOP_IPC.fitContractHistory, window, async () =>
    requiredFitContractCoordinator().readHistory());
  registerHandler(DESKTOP_IPC.fitContractConfirm, window, async (_event, value) =>
    requiredFitContractCoordinator().confirm(value as FitContractConfirmInput));
  registerHandler(DESKTOP_IPC.omniboxContextMenu, window, async (_event, value) => {
    return showOmniboxContextMenu(window, parseBrowserPopupPoint(value));
  });
  registerHandler(DESKTOP_IPC.setRuntimeBinding, window, async (_event, value) => {
    const input = parseRuntimeBindingInput(value);
    await setRuntimeBindingWithGuard(requiredHost(), requiredRuntime(), input);
    return snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.setOperationalRoster, window, async (_event, value) => {
    const host = requiredHost();
    const input = parseOperationalRosterInput(value, host.spaces());
    assertNewRosterSpacesReady(input, host.operationalRoster());
    await host.setOperationalRoster(input, !(await requiredRuntime().readRuntimeBindingLocked()));
    return snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.navigate, window, async (_event, value) => {
    await requiredHost().navigate(parseNavigationAction(value));
    return snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.navigateTo, window, async (_event, value) => {
    await requiredHost().navigateTo(parseNavigationUrl(value));
    return snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.browserAction, window, async (_event, value) => {
    const action = parseBrowserAction(value);
    if (action.type === "theme") {
      nativeTheme.themeSource = action.source;
      await writeBrowserTheme(action.source);
      applyWindowTheme(window);
    } else if (action.type === "fullscreen") {
      await setBrowserFullscreen(window, !window.isFullScreen());
    } else if (action.type === "toggle-devtools") {
      if (app.isPackaged) throw new Error("invalid_browser_action");
      requiredHost().toggleSelectedDevTools();
    } else if (action.type === "screenshot") {
      await savePageScreenshot(window);
    } else if (action.type === "open-downloads") {
      const error = await shell.openPath(app.getPath("downloads"));
      if (error) throw new Error("open_downloads_failed");
    } else if (action.type === "clear-data") {
      await confirmAndClearCurrentSpace(window);
    } else {
      await requiredHost().performBrowserAction(action);
    }
    return snapshot();
  }, true);
  registerHandler(DESKTOP_IPC.browserLibrary, window, async (_event, value) => {
    return performBrowserLibraryAction(window, parseBrowserLibraryAction(value));
  }, true);
  registerHandler(DESKTOP_IPC.passwordVault, window, async (_event, value) => {
    return performPasswordVaultAction(parsePasswordVaultAction(value));
  }, true);
  registerHandler(DESKTOP_IPC.userSettings, window, async () => requiredUserSettings().read());
  registerHandler(DESKTOP_IPC.updateUserSettings, window, async (_event, value) => {
    const saved = await requiredUserSettings().update(parseUserSettingsUpdate(value));
    adBlockFilters?.setEnabled(saved.cockpitSettings?.general.adBlockEnabled === true);
    return saved;
  }, true);
  registerHandler(DESKTOP_IPC.update, window, async (_event, value) => {
    await requiredUpdater().perform(parseUpdateAction(value));
    return snapshot();
  });
  ipcMain.removeHandler(DESKTOP_IPC.runtimeRequest);
  ipcMain.handle(DESKTOP_IPC.runtimeRequest, async (event, value): Promise<unknown> => {
    if (event.sender.id !== window.webContents.id) return { ok: false, errorCode: "runtime_sender_untrusted", message: "The runtime request sender is not trusted." };
    if (isRuntimeDiagnosticsRequest(value)) {
      return {
        ok: true,
        diagnostics: await requiredRuntimeTrace().supportSnapshot([
          join(app.getPath("userData"), "logs", "browser-errors.log"),
          join(app.getPath("userData"), "logs", "startup-error.log"),
        ]),
      };
    }
    if (shuttingDown || systemSuspended || shellControlUnavailable) return { ok: false, errorCode: "desktop_runtime_suspended", message: "NN остановил работу, потому что компьютер спал, был заблокирован, закрывается или восстанавливает интерфейс." };
    return serializeDesktopMutation(async () => {
      if (shuttingDown || systemSuspended || shellControlUnavailable) return { ok: false, errorCode: "desktop_runtime_suspended", message: "NN остановил работу, потому что компьютер спал, был заблокирован, закрывается или восстанавливает интерфейс." };
      const runtime = requiredRuntime();
      if (!(await runtime.readRuntimeBindingLocked())) await requiredHost().applyOperationalRosterBindings();
      return runtime.handle(value);
    });
  });
  registeredInvokeChannels.add(DESKTOP_IPC.runtimeRequest);

  const boundsListener = (event: IpcMainEvent, value: unknown) => {
    if (event.sender.id !== window.webContents.id) return;
    try {
      requiredHost().setBounds(parseBrowserBounds(value));
    } catch {
      // Resize messages are best-effort; malformed values never reach a WebContentsView.
    }
  };
  ipcMain.on(DESKTOP_IPC.setBrowserBounds, boundsListener);
  const focusListener = (event: IpcMainEvent) => {
    if (event.sender.id === window.webContents.id) requiredHost().focusSelectedPage();
  };
  ipcMain.on(DESKTOP_IPC.focusPage, focusListener);
  const tabContextListener = (event: IpcMainEvent, value: unknown) => {
    if (event.sender.id !== window.webContents.id) return;
    try {
      const tabId = parseSpaceId(value);
      const host = requiredHost();
      const tabs = host.tabs();
      const tabIndex = tabs.findIndex((tab) => tab.id === tabId);
      const tab = tabs[tabIndex];
      if (!tab) return;
      const run = (action: Parameters<BrowserHost["manageTabs"]>[0]) => {
        void serializeDesktopMutation(() => host.manageTabs(action))
          .then(() => host.focusSelectedPage())
          .catch(() => undefined);
      };
      const template = buildTabContextMenuTemplate(tab, { tabIndex, tabCount: tabs.length }, {
        close: () => run({ type: "close", tabId }),
        closeOther: () => run({ type: "close-other", tabId }),
        closeRight: () => run({ type: "close-right", tabId }),
        copyUrl: () => clipboard.writeText(tab.url),
        duplicate: () => run({ type: "duplicate", tabId }),
        newTab: () => {
          void serializeDesktopMutation(async () => {
            await host.manageTabs({ type: "new", spaceId: tab.spaceId });
            const createdTabId = host.selectedTabId();
            if (createdTabId) await host.manageTabs({ type: "move", tabId: createdTabId, toIndex: tabIndex + 1 });
          }).catch(() => undefined);
        },
        reload: () => run({ type: "reload", tabId }),
        toggleMuted: () => run({ type: "toggle-muted", tabId }),
      });
      Menu.buildFromTemplate(template).popup({ window });
    } catch {
      // Context menus are best-effort and never trust renderer-provided tab ids.
    }
  };
  ipcMain.on(DESKTOP_IPC.tabContextMenu, tabContextListener);
  const browserMenuListener = (event: IpcMainEvent, value: unknown) => {
    if (event.sender.id !== window.webContents.id) return;
    try {
      showBrowserMenu(window, parseBrowserPopupPoint(value));
    } catch {
      // Native menus only accept bounded renderer coordinates.
    }
  };
  ipcMain.on(DESKTOP_IPC.browserMenu, browserMenuListener);
  const navigationHistoryMenuListener = (event: IpcMainEvent, value: unknown) => {
    if (event.sender.id !== window.webContents.id || !value || typeof value !== "object" || Array.isArray(value)) return;
    try {
      const input = value as { direction?: unknown; point?: unknown };
      if (input.direction !== "back" && input.direction !== "forward") return;
      showNavigationHistoryMenu(window, input.direction, parseBrowserPopupPoint(input.point));
    } catch {
      // Native menus only accept a known direction and bounded renderer coordinates.
    }
  };
  ipcMain.on(DESKTOP_IPC.navigationHistoryMenu, navigationHistoryMenuListener);
  const tabSearchMenuListener = (event: IpcMainEvent, value: unknown) => {
    if (event.sender.id !== window.webContents.id) return;
    try {
      showTabSearchMenu(window, parseBrowserPopupPoint(value));
    } catch {
      // Native menus only accept bounded renderer coordinates.
    }
  };
  ipcMain.on(DESKTOP_IPC.tabSearchMenu, tabSearchMenuListener);
  const siteInfoListener = (event: IpcMainEvent, value: unknown) => {
    if (event.sender.id !== window.webContents.id) return;
    try {
      showSiteInfoMenu(window, parseBrowserPopupPoint(value));
    } catch {
      // Native menus only accept bounded renderer coordinates.
    }
  };
  ipcMain.on(DESKTOP_IPC.siteInfoMenu, siteInfoListener);
  removeTransientListeners = () => {
    ipcMain.removeListener(DESKTOP_IPC.setBrowserBounds, boundsListener);
    ipcMain.removeListener(DESKTOP_IPC.focusPage, focusListener);
    ipcMain.removeListener(DESKTOP_IPC.tabContextMenu, tabContextListener);
    ipcMain.removeListener(DESKTOP_IPC.tabSearchMenu, tabSearchMenuListener);
    ipcMain.removeListener(DESKTOP_IPC.navigationHistoryMenu, navigationHistoryMenuListener);
    ipcMain.removeListener(DESKTOP_IPC.browserMenu, browserMenuListener);
    ipcMain.removeListener(DESKTOP_IPC.siteInfoMenu, siteInfoListener);
  };
}

function registerHandler<T>(
  channel: string,
  window: BrowserWindow,
  handler: (event: IpcMainInvokeEvent, value?: unknown) => Promise<T>,
  serialize = false,
): void {
  ipcMain.removeHandler(channel);
  ipcMain.handle(channel, async (event, value): Promise<DesktopResult<T>> => {
    if (event.sender.id !== window.webContents.id) return failure("invalid_input", "The request sender is not trusted.");
    if (shuttingDown) return failure("busy", "NN завершает и сохраняет текущую работу.");
    if (systemSuspended) return failure("busy", "NN остановил работу, потому что компьютер спал или был заблокирован.");
    if (shellControlUnavailable) return failure("busy", "NN остановил работу и восстанавливает интерфейс управления.");
    try {
      const operation = async (): Promise<DesktopResult<T>> => {
        if (shuttingDown) return failure("busy", "NN завершает и сохраняет текущую работу.");
        if (systemSuspended) return failure("busy", "NN остановил работу, потому что компьютер спал или был заблокирован.");
        if (shellControlUnavailable) return failure("busy", "NN остановил работу и восстанавливает интерфейс управления.");
        return { ok: true, value: await handler(event, value) };
      };
      return await (serialize ? serializeDesktopMutation(operation) : operation());
    } catch (error) {
      const code = errorCode(error);
      if (code === "internal_error") reportBackgroundError(error);
      return failure(code, errorMessage(code));
    }
  });
  registeredInvokeChannels.add(channel);
}

function removeIpc(): void {
  for (const channel of registeredInvokeChannels) ipcMain.removeHandler(channel);
  registeredInvokeChannels.clear();
  removeTransientListeners?.();
  removeTransientListeners = null;
}

async function serializeDesktopMutation<T>(operation: () => Promise<T>): Promise<T> {
  if (shuttingDown || systemSuspended || shellControlUnavailable) throw new Error("desktop_host_busy");
  return desktopMutationQueue.run(async () => {
    if (shuttingDown || systemSuspended || shellControlUnavailable) throw new Error("desktop_host_busy");
    return operation();
  });
}

function snapshot(): DesktopSnapshot {
  const host = requiredHost();
  const focus = host.focus();
  const downloads = requiredBrowserDownloads().snapshot();
  return {
    spaces: [...host.spaces()],
    operationalRoster: host.operationalRoster(),
    accountHealth: projectAccountHealth(host.spaces()),
    selectedSpaceId: focus.selectedSpaceId,
    executionSpaceId: focus.executionSpaceId,
    execution: host.execution(),
    runtimeBindings: { hhSpaceId: focus.hhSpaceId, deepseekSpaceId: focus.deepseekSpaceId },
    runtimeBindingLocked: desktopRuntime?.runtimeBindingLocked() ?? true,
    openSpaceIds: host.openSpaceIds(),
    residentSpaceIds: host.residentSpaceIds(),
    tabs: host.tabs(),
    selectedTabId: host.selectedTabId(),
    recentlyClosedTabs: host.recentlyClosedTabs(),
    browserLibrary: {
      isCurrentPageBookmarked: isCurrentPageBookmarked(host.navigation()?.url),
      activeDownloads: downloads.filter((download) => download.state === "progressing" && !download.isPaused).length,
      bookmarkPreview: requiredBrowserProfile().bookmarkPreview(),
      bookmarkCount: requiredBrowserProfile().bookmarkCount(),
      downloadCount: downloads.length,
      revision: requiredBrowserProfile().revision(),
    },
    navigation: host.navigation(),
    theme: { source: nativeTheme.themeSource, dark: nativeTheme.shouldUseDarkColors },
    window: { fullscreen: mainWindow?.isFullScreen() ?? false, backdrop: windowBackdrop },
    update: requiredUpdater().snapshot(),
    dataStorage: { rootPath: app.getPath("userData") },
    versions: {
      app: app.getVersion(),
      electron: process.versions.electron,
      chromium: process.versions.chrome,
    },
  };
}

function projectAccountHealth(spaces: readonly { id: string; kind: "hh" | "deepseek" }[]): AccountSpaceHealth[] {
  const byId = new Map(accountHealth.map((entry) => [entry.spaceId, entry]));
  const now = Date.now();
  return spaces.map((space) => {
    const entry = byId.get(space.id);
    if (!entry) return { spaceId: space.id, kind: space.kind, status: "unknown", checkedAt: null };
    if (entry.status !== "checking" && entry.checkedAt && now - Date.parse(entry.checkedAt) > accountHealthStaleMs) return { ...entry, status: "stale" };
    return entry;
  });
}

function assertNewRosterSpacesReady(next: { hhSpaceIds: string[]; deepseekSpaceIds: string[] }, current: { hhSpaceIds: string[]; deepseekSpaceIds: string[] }): void {
  const alreadySelected = new Set([...current.hhSpaceIds, ...current.deepseekSpaceIds]);
  const healthById = new Map(accountHealth.map((entry) => [entry.spaceId, entry]));
  const unavailable = [...next.hhSpaceIds, ...next.deepseekSpaceIds].some((spaceId) => {
    if (alreadySelected.has(spaceId)) return false;
    const health = healthById.get(spaceId);
    return health?.status !== "ready" || !health.checkedAt || Date.now() - Date.parse(health.checkedAt) > accountHealthStaleMs;
  });
  if (unavailable) throw new Error("account_space_not_ready");
}

export function accountHealthRefreshDelayMs(health: readonly AccountSpaceHealth[], now = Date.now()): number {
  const retryTimes = health.flatMap((entry) => entry.status === "cooldown" && entry.retryAt ? [Date.parse(entry.retryAt)] : []).filter((value) => Number.isFinite(value) && value > now);
  return retryTimes.length ? Math.max(1_000, Math.min(accountHealthIntervalMs, Math.min(...retryTimes) - now)) : accountHealthIntervalMs;
}

function createAccountHealthCoordinator(host: BrowserHost, onChange: () => void, onHhRecovered: () => void): AccountHealthCoordinator {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<AccountSpaceHealth[]> | null = null;
  let rerunRequested = false;
  let disposed = false;

  const schedule = () => {
    if (disposed || systemSuspended) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { void refresh(); }, accountHealthRefreshDelayMs(accountHealth));
    timer.unref?.();
  };
  const refresh = async (): Promise<AccountSpaceHealth[]> => {
    if (disposed) return projectAccountHealth(host.spaces());
    if (systemSuspended) return projectAccountHealth(host.spaces());
    if (inFlight) {
      rerunRequested = true;
      return inFlight;
    }
    if (timer) clearTimeout(timer);
    timer = null;
    const previous = new Map(accountHealth.map((entry) => [entry.spaceId, entry]));
    /*
      Известный статус на время проверки больше не стирается. Раньше каждый
      обход переводил все аккаунты в «проверяем» и через секунду возвращал в
      «готов» — на глаз это выглядело как метание статуса по нескольку раз в
      минуту, хотя менялось не состояние аккаунта, а только показ. «Проверяем»
      остается только у тех, о ком мы еще ничего не знаем.
    */
    accountHealth = host.spaces().map((space) => {
      const known = previous.get(space.id);
      return known && known.status !== "checking"
        ? known
        : { spaceId: space.id, kind: space.kind, status: "checking", checkedAt: known?.checkedAt ?? null };
    });
    onChange();
    inFlight = host.inspectAccountSpaces((progress) => {
      accountHealth = accountHealth.map((entry) => entry.spaceId === progress.spaceId ? progress : entry);
      onChange();
    }).then(async (next) => {
      accountHealth = next;
      // Здоровье аккаунта решает, пойдёт ли фоновая работа вроде автоподнятия
      // резюме. Раньше это состояние нигде не оставалось, и «просто перестало
      // работать» было невозможно объяснить.
      for (const entry of next) {
        browserRuntimeTrace?.sink({
          event: "account_health_checked",
          occurredAt: entry.checkedAt ?? new Date().toISOString(),
          sessionId: "desktop_account_health",
          correlationId: entry.spaceId,
          accountKind: entry.kind,
          accountStatus: entry.status,
          reasonCode: entry.reason,
        });
      }
      if (next.some((entry) => entry.kind === "hh" && entry.status === "ready" && previous.has(entry.spaceId) && previous.get(entry.spaceId)?.status !== "ready")) {
        onHhRecovered();
      }
      await desktopRuntime?.reconcileDeepSeekAccountHealth(next).catch(() => undefined);
      return next;
    }).catch(() => {
      const checkedAt = new Date().toISOString();
      accountHealth = host.spaces().map((space) => ({ spaceId: space.id, kind: space.kind, status: "unavailable", reason: "probe_failed", checkedAt }));
      return accountHealth;
    }).finally(() => {
      inFlight = null;
      onChange();
      if (rerunRequested) {
        rerunRequested = false;
        void refresh();
      } else if (!systemSuspended) schedule();
    });
    return inFlight;
  };

  return {
    refresh,
    dispose: () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      timer = null;
      host.cancelAccountSpaceInspections();
    },
  };
}

function applyWindowTheme(window: BrowserWindow): void {
  const theme = windowChromeColors(nativeTheme.shouldUseDarkColors);
  window.setBackgroundColor(theme.background);
  window.setTitleBarOverlay({ color: theme.overlay, symbolColor: theme.symbols, height: 41 });
  // Прозрачный фон окна снимает уже назначенный материал, поэтому после каждой
  // смены цветов его нужно назначить заново: иначе окно останется не матовым,
  // а просто насквозь прозрачным, и сквозь панель будут видны чужие окна.
  if (process.platform === "win32") window.setBackgroundMaterial(windowBackdrop === "none" ? "none" : windowBackdrop);
}

function syncPowerSaveBlocker(): void {
  const shouldBlock = desktopRuntime?.runtimeWorkActive() === true;
  if (shouldBlock && powerSaveBlockerId === null) {
    powerSaveBlockerId = powerSaveBlocker.start("prevent-app-suspension");
  } else if (!shouldBlock && powerSaveBlockerId !== null) {
    powerSaveBlocker.stop(powerSaveBlockerId);
    powerSaveBlockerId = null;
  }
  if (shouldBlock) startRuntimePerformanceMode();
  else stopRuntimePerformanceMode();
}

function startRuntimePerformanceMode(): void {
  if (runtimePriorityRefreshTimer) return;
  setRuntimeProcessPriority(osConstants.priority.PRIORITY_ABOVE_NORMAL);
  runtimePriorityRefreshTimer = setInterval(() => {
    setRuntimeProcessPriority(osConstants.priority.PRIORITY_ABOVE_NORMAL);
  }, runtimePriorityRefreshIntervalMs);
  runtimePriorityRefreshTimer.unref();
}

function stopRuntimePerformanceMode(): void {
  if (runtimePriorityRefreshTimer) clearInterval(runtimePriorityRefreshTimer);
  runtimePriorityRefreshTimer = null;
  for (const pid of runtimePriorityPids) {
    try {
      setPriority(pid, osConstants.priority.PRIORITY_NORMAL);
    } catch {
      // A Chromium child may have exited between app metrics snapshots.
    }
  }
  runtimePriorityPids.clear();
}

function setRuntimeProcessPriority(priority: number): void {
  const pids = new Set([process.pid, ...app.getAppMetrics().map((metric) => metric.pid)]);
  for (const pid of pids) {
    try {
      setPriority(pid, priority);
      runtimePriorityPids.add(pid);
    } catch {
      // Priority is an acceleration hint, never a reason to stop user work.
    }
  }
}

async function readBrowserPreferences(): Promise<BrowserPreferences> {
  try {
    const value = JSON.parse(await readFile(join(app.getPath("userData"), "browser-preferences.v1.json"), "utf8")) as { theme?: unknown; shellZoomFactor?: unknown; window?: unknown };
    const theme = value.theme === "light" || value.theme === "dark" ? value.theme : "system";
    const shellZoomFactor = validShellZoomFactor(value.shellZoomFactor);
    const savedWindow = parseSavedWindow(value.window);
    return { theme, shellZoomFactor, ...(savedWindow ? { window: savedWindow } : {}) };
  } catch {
    return { theme: "system", shellZoomFactor: 1 };
  }
}

async function writeBrowserTheme(theme: BrowserThemeSource): Promise<void> {
  browserPreferences = { ...browserPreferences, theme };
  await writeBrowserPreferences();
}

async function persistShellZoomFactor(shellZoomFactor: number): Promise<void> {
  browserPreferences = { ...browserPreferences, shellZoomFactor: validShellZoomFactor(shellZoomFactor) };
  await writeBrowserPreferences();
}

async function persistWindowPreferences(window: BrowserWindow, maximized: boolean): Promise<void> {
  if (window.isDestroyed()) return;
  browserPreferences = {
    ...browserPreferences,
    window: { bounds: window.getNormalBounds(), maximized },
  };
  await writeBrowserPreferences();
}

async function settlesWithin(operation: Promise<void>, timeoutMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const completed = operation.then(() => true);
  const timedOut = new Promise<boolean>((resolveTimeout) => {
    timer = setTimeout(() => resolveTimeout(false), timeoutMs);
  });
  const result = await Promise.race([completed, timedOut]);
  if (timer) clearTimeout(timer);
  return result;
}

async function writeBrowserPreferences(): Promise<void> {
  const path = join(app.getPath("userData"), "browser-preferences.v1.json");
  const snapshot = JSON.stringify(browserPreferences, null, 2);
  const pending = browserPreferencesWriteQueue.then(async () => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${snapshot}\n`, { encoding: "utf8", mode: 0o600 });
  });
  browserPreferencesWriteQueue = pending.catch(() => undefined);
  await pending;
}

function parseSavedWindow(value: unknown): BrowserPreferences["window"] | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as { bounds?: unknown; maximized?: unknown };
  if (typeof record.maximized !== "boolean" || !record.bounds || typeof record.bounds !== "object" || Array.isArray(record.bounds)) return undefined;
  const bounds = record.bounds as Record<string, unknown>;
  const values = [bounds.x, bounds.y, bounds.width, bounds.height];
  if (!values.every((number) => typeof number === "number" && Number.isInteger(number) && Math.abs(number) <= 32_768)) return undefined;
  const rectangle = { x: Number(bounds.x), y: Number(bounds.y), width: Number(bounds.width), height: Number(bounds.height) };
  if (rectangle.width < 640 || rectangle.height < 360) return undefined;
  return { bounds: rectangle, maximized: record.maximized };
}

function validShellZoomFactor(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0.5 && value <= 3 ? value : 1;
}

function restoreWindowPreferences(saved: BrowserPreferences["window"]): BrowserPreferences["window"] | undefined {
  if (!saved) return undefined;
  const workArea = screen.getDisplayMatching(saved.bounds).workArea;
  const width = Math.min(saved.bounds.width, workArea.width);
  const height = Math.min(saved.bounds.height, workArea.height);
  const minimumVisible = 64;
  const x = Math.min(Math.max(saved.bounds.x, workArea.x - width + minimumVisible), workArea.x + workArea.width - minimumVisible);
  const y = Math.min(Math.max(saved.bounds.y, workArea.y), workArea.y + workArea.height - minimumVisible);
  return { bounds: { x, y, width, height }, maximized: saved.maximized };
}

function installApplicationMenu(window: BrowserWindow, forwardBrowserCommand: (command: BrowserCommand) => void): void {
  const host = requiredHost();
  const navigation = host.navigation();
  const state = {
    allowDevTools: !app.isPackaged,
    canCloseTab: host.selectedTabId() !== null,
    canGoBack: navigation?.canGoBack ?? false,
    canGoForward: navigation?.canGoForward ?? false,
    canReopenClosedTab: host.recentlyClosedTabs() > 0,
    hasActivePage: navigation !== null,
    isBookmarked: isCurrentPageBookmarked(navigation?.url),
  };
  const fingerprint = JSON.stringify([state, navigation?.url, navigation?.title, host.tabs().length]);
  if (fingerprint === applicationMenuFingerprint) return;
  applicationMenuFingerprint = fingerprint;
  const run = (operation: () => Promise<void>) => { void serializeDesktopMutation(operation).catch(reportBackgroundError); };
  Menu.setApplicationMenu(createBrowserApplicationMenu(state, {
    about: () => { void showAbout(window); },
    back: () => run(() => host.navigate("back")),
    bookmarkAllTabs: host.tabs().length > 1 ? () => run(async () => {
      const profile = requiredBrowserProfile();
      for (const tab of host.tabs()) if (tab.url && !profile.isBookmarked(tab.url)) await profile.toggleBookmark(tab.url, tab.title);
    }) : undefined,
    bookmarkPage: navigation ? () => run(async () => { await requiredBrowserProfile().toggleBookmark(navigation.url, navigation.title); }) : undefined,
    clearBrowsingData: navigation ? () => run(() => confirmAndClearCurrentSpace(window)) : undefined,
    closeTab: () => forwardBrowserCommand("close-tab"),
    find: () => forwardBrowserCommand("find"),
    findNext: () => forwardBrowserCommand("find-next"),
    findPrevious: () => forwardBrowserCommand("find-previous"),
    forceReload: () => run(() => host.navigate("force-reload")),
    forward: () => run(() => host.navigate("forward")),
    newTab: () => forwardBrowserCommand("new-tab"),
    openBookmarks: () => forwardBrowserCommand("open-bookmarks"),
    openDownloads: () => forwardBrowserCommand("open-downloads"),
    openHistory: () => forwardBrowserCommand("open-history"),
    openPasswords: () => forwardBrowserCommand("open-passwords"),
    openProfiles: () => forwardBrowserCommand("new-tab"),
    print: () => run(() => host.performBrowserAction({ type: "print" })),
    reload: () => run(() => host.navigate("reload")),
    reopenClosedTab: () => run(() => host.manageTabs({ type: "reopen" })),
    savePage: () => run(() => host.performBrowserAction({ type: "save-page" })),
    toggleBookmarksBar: () => forwardBrowserCommand("toggle-bookmarks-bar"),
    toggleDevTools: !app.isPackaged && navigation ? () => host.toggleSelectedDevTools() : undefined,
    toggleFullscreen: () => { void setBrowserFullscreen(window, !window.isFullScreen()).catch(reportBackgroundError); },
    zoomIn: () => run(() => host.performBrowserAction({ type: "zoom", direction: "in" })),
    zoomOut: () => run(() => host.performBrowserAction({ type: "zoom", direction: "out" })),
    zoomReset: () => run(() => host.performBrowserAction({ type: "zoom", direction: "reset" })),
  }));
}

function showBrowserMenu(window: BrowserWindow, point: { x: number; y: number }): void {
  const host = requiredHost();
  const navigation = host.navigation();
  const active = navigation !== null;
  const run = (operation: () => Promise<void>) => { void serializeDesktopMutation(operation).catch(reportBackgroundError); };
  const command = (value: BrowserCommand) => window.webContents.send(DESKTOP_IPC.browserCommand, value);
  const zoom = Math.round((navigation?.zoomFactor ?? 1) * 100);
  Menu.buildFromTemplate([
    { label: "Новая вкладка", accelerator: "CmdOrCtrl+T", click: () => command("new-tab") },
    { label: "Открыть закрытую вкладку", accelerator: "CmdOrCtrl+Shift+T", enabled: host.recentlyClosedTabs() > 0, click: () => run(() => host.manageTabs({ type: "reopen" })) },
    { type: "separator" },
    { label: "Обновить", accelerator: "CmdOrCtrl+R", enabled: active, click: () => run(() => host.navigate("reload")) },
    {
      label: `Масштаб: ${zoom}%`,
      submenu: [
        { label: "Уменьшить", accelerator: "CmdOrCtrl+-", enabled: active, click: () => run(() => host.performBrowserAction({ type: "zoom", direction: "out" })) },
        { label: "Сбросить", accelerator: "CmdOrCtrl+0", enabled: active && zoom !== 100, click: () => run(() => host.performBrowserAction({ type: "zoom", direction: "reset" })) },
        { label: "Увеличить", accelerator: "CmdOrCtrl+Plus", enabled: active, click: () => run(() => host.performBrowserAction({ type: "zoom", direction: "in" })) },
        { type: "separator" },
        { label: "Полноэкранный режим", accelerator: "F11", click: () => { void setBrowserFullscreen(window, !window.isFullScreen()).catch(reportBackgroundError); } },
      ],
    },
    {
      label: navigation && isCurrentPageBookmarked(navigation.url) ? "Удалить страницу из закладок" : "Добавить страницу в закладки",
      accelerator: "CmdOrCtrl+D",
      enabled: active,
      click: () => run(async () => { if (navigation) await requiredBrowserProfile().toggleBookmark(navigation.url, navigation.title); }),
    },
    { label: "Диспетчер закладок", accelerator: "CmdOrCtrl+Shift+O", click: () => command("open-bookmarks") },
    { label: "Показать или скрыть панель закладок", accelerator: "CmdOrCtrl+Shift+B", click: () => command("toggle-bookmarks-bar") },
    { label: "История", accelerator: "CmdOrCtrl+H", click: () => command("open-history") },
    { label: "Загрузки", accelerator: "CmdOrCtrl+J", click: () => command("open-downloads") },
    { label: "Пароли", click: () => command("open-passwords") },
    { type: "separator" },
    { label: "Найти на странице", accelerator: "CmdOrCtrl+F", enabled: active, click: () => command("find") },
    { label: "Сохранить страницу как…", accelerator: "CmdOrCtrl+S", enabled: active, click: () => run(() => host.performBrowserAction({ type: "save-page" })) },
    { label: "Печать…", accelerator: "CmdOrCtrl+P", enabled: active, click: () => run(() => host.performBrowserAction({ type: "print" })) },
    { label: "Снимок страницы…", enabled: active, click: () => { void savePageScreenshot(window).catch(reportBackgroundError); } },
    { type: "separator" },
    {
      label: "Тема",
      submenu: (["system", "light", "dark"] as const).map((source) => ({
        label: source === "system" ? "Системная" : source === "light" ? "Светлая" : "Тёмная",
        type: "radio" as const,
        checked: nativeTheme.themeSource === source,
        click: () => run(async () => {
          nativeTheme.themeSource = source;
          await writeBrowserTheme(source);
          applyWindowTheme(window);
        }),
      })),
    },
    { label: "Настройки NN…", click: () => command("open-nn-settings") },
    { label: "Удалить данные аккаунта…", accelerator: "CmdOrCtrl+Shift+Delete", enabled: active, click: () => run(() => confirmAndClearCurrentSpace(window)) },
    ...(!app.isPackaged ? [{ label: "Инструменты разработчика", accelerator: "CmdOrCtrl+Shift+I", enabled: active, click: () => requiredHost().toggleSelectedDevTools() }] : []),
    { type: "separator" },
    { label: "Аккаунты", click: () => command("new-tab") },
    { label: "О браузере", click: () => { void showAbout(window); } },
    { type: "separator" },
    { label: "Закрыть NN Browser", role: "quit" },
  ]).popup({ window, x: point.x, y: point.y });
}

function showOmniboxContextMenu(window: BrowserWindow, point: { x: number; y: number }): Promise<string | null> {
  const clipboardText = clipboard.readText();
  const clipboardUrl = resolveOmniboxUrlInput(clipboardText);
  const navigationTarget = resolveOmniboxInput(clipboardText);
  const pasteAction = clipboardUrl ? "go" : navigationTarget ? "search" : null;
  return new Promise((resolveMenu) => {
    let navigation: string | null = null;
    const menu = Menu.buildFromTemplate(buildOmniboxContextMenuTemplate(pasteAction, () => {
      navigation = navigationTarget;
    }));
    menu.popup({ window, x: point.x, y: point.y, callback: () => resolveMenu(navigation) });
  });
}

function showNavigationHistoryMenu(window: BrowserWindow, direction: "back" | "forward", point: { x: number; y: number }): void {
  const host = requiredHost();
  const history = host.navigation()?.history ?? [];
  const template = buildNavigationHistoryMenuTemplate(history, direction, (index) => {
    void serializeDesktopMutation(() => host.performBrowserAction({ type: "history", index })).catch(reportBackgroundError);
  });
  if (template.length) Menu.buildFromTemplate(template).popup({ window, x: point.x, y: point.y });
}

function showTabSearchMenu(window: BrowserWindow, point: { x: number; y: number }): void {
  const host = requiredHost();
  const template = buildTabSearchMenuTemplate(host.tabs(), host.selectedTabId(), (tabId) => {
    void serializeDesktopMutation(async () => {
      await host.manageTabs({ type: "select", tabId });
      host.focusSelectedPage();
    }).catch(reportBackgroundError);
  });
  if (template.length) Menu.buildFromTemplate(template).popup({ window, x: point.x, y: point.y });
}

function showSiteInfoMenu(window: BrowserWindow, point: { x: number; y: number }): void {
  let info;
  try {
    info = requiredHost().selectedSiteInfo();
  } catch {
    return;
  }
  const run = (operation: () => Promise<void>) => { void serializeDesktopMutation(operation).catch(reportBackgroundError); };
  const permissions = info.permissions.length
    ? info.permissions.map((permission) => ({ label: `${permission.label}: ${permission.allowed ? "разрешено" : "заблокировано"}`, enabled: false }))
    : [{ label: "Сайт ещё не запрашивал разрешения", enabled: false }];
  Menu.buildFromTemplate([
    { label: info.hostname, enabled: false },
    { label: info.usesEncryptedTransport ? "Соединение использует HTTPS" : "Незашифрованное HTTP-соединение", enabled: false },
    { type: "separator" },
    { label: "Разрешения сайта", submenu: permissions },
    {
      label: "Сбросить решения о разрешениях",
      enabled: info.permissions.length > 0,
      click: () => run(async () => requiredHost().resetSelectedSitePermissions()),
    },
    { type: "separator" },
    { label: "Удалить cookies и данные сайта…", click: () => run(() => confirmAndClearCurrentSite(window)) },
  ]).popup({ window, x: point.x, y: point.y });
}

async function savePageScreenshot(window: BrowserWindow): Promise<void> {
  const image = await requiredHost().captureSelectedPage();
  const timestamp = new Date().toISOString().replace(/[:.]/gu, "-");
  const destination = await dialog.showSaveDialog(window, {
    title: "Сохранить снимок страницы",
    defaultPath: join(app.getPath("downloads"), `NN Screenshot ${timestamp}.png`),
    filters: [{ name: "PNG", extensions: ["png"] }],
  });
  if (!destination.canceled && destination.filePath) await writeFile(destination.filePath, image);
}

async function showAbout(window: BrowserWindow): Promise<void> {
  await dialog.showMessageBox(window, {
    type: "info",
    title: "О NN Browser",
    message: `NN Browser ${app.getVersion()}`,
    detail: `Electron ${process.versions.electron} · Chromium ${process.versions.chrome}\nЛокальные аккаунты и данные входа хранятся на этом компьютере.`,
    buttons: ["Готово"],
    defaultId: 0,
    noLink: true,
  });
}

async function confirmAndClearCurrentSite(window: BrowserWindow): Promise<void> {
  const info = requiredHost().selectedSiteInfo();
  const confirmation = await dialog.showMessageBox(window, {
    type: "warning",
    title: `Удалить данные ${info.hostname}?`,
    message: "Будут удалены cookies и локальные данные этого сайта в текущем аккаунте.",
    detail: "Сайт может попросить войти заново. Другие сайты и аккаунты останутся без изменений.",
    buttons: ["Удалить данные сайта", "Отмена"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (confirmation.response === 0) await requiredHost().clearSelectedSiteData();
}

async function confirmAndClearCurrentSpace(window: BrowserWindow): Promise<void> {
  const confirmation = await dialog.showMessageBox(window, {
    type: "warning",
    title: "Удалить данные этого аккаунта?",
    message: "Будут удалены cookies, кэш и входы только текущего аккаунта.",
    detail: "Другие аккаунты и локальные результаты NN останутся на месте.",
    buttons: ["Удалить данные", "Отмена"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (confirmation.response === 0) await requiredHost().performBrowserAction({ type: "clear-data" });
}

async function performBrowserLibraryAction(window: BrowserWindow, action: BrowserLibraryAction): Promise<BrowserLibraryResult> {
  const profile = requiredBrowserProfile();
  if (action.type === "list") {
    return { revision: profile.revision(), page: await profile.queryLibrary(action.section, action.query, action.offset, action.limit), bookmarkChange: null, bookmarkSummary: null };
  }
  let bookmarkChange: BrowserLibraryResult["bookmarkChange"] = null;
  let bookmarkSummary: BrowserLibraryResult["bookmarkSummary"] = null;
  if (action.type === "toggle-bookmark") {
    const navigation = requiredHost().navigation();
    if (!navigation?.url) throw new Error("navigation_blocked");
    const bookmarked = await profile.toggleBookmark(navigation.url, navigation.title);
    bookmarkChange = {
      url: navigation.url,
      bookmarked,
      bookmark: bookmarked ? profile.bookmarkByUrl(navigation.url) : null,
    };
  } else if (action.type === "remove-bookmark") {
    await profile.removeBookmark(action.bookmarkId);
  } else if (action.type === "remove-history") {
    await profile.removeHistoryVisit(action.visitId);
  } else if (action.type === "clear-history") {
    const confirmation = await dialog.showMessageBox(window, {
      type: "warning",
      title: "Удалить историю?",
      message: "История посещений будет удалена с этого компьютера.",
      detail: "Закладки, загрузки, cookies и входы в аккаунты останутся на месте.",
      buttons: ["Удалить историю", "Отмена"],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (confirmation.response === 0) await profile.clearHistory();
  } else if (action.type === "download") {
    if (!requiredBrowserDownloads().perform(action.downloadId, action.action)) throw new Error("download_unavailable");
  } else if (action.type === "remove-download") {
    if (!requiredBrowserDownloads().remove(action.downloadId)) throw new Error("download_unavailable");
  } else if (action.type === "open-download" || action.type === "show-download") {
    const download = profile.snapshot().downloads.find((candidate) => candidate.id === action.downloadId);
    if (!download?.filePath) throw new Error("download_unavailable");
    if (action.type === "show-download") shell.showItemInFolder(download.filePath);
    else if (await shell.openPath(download.filePath)) throw new Error("download_unavailable");
  }
  if (action.type === "toggle-bookmark" || action.type === "remove-bookmark") {
    bookmarkSummary = { preview: profile.bookmarkPreview(), count: profile.bookmarkCount() };
  }
  return { revision: profile.revision(), page: null, bookmarkChange, bookmarkSummary };
}

function isCurrentPageBookmarked(url: string | undefined): boolean {
  if (!url || !browserProfile) return false;
  try {
    return browserProfile.isBookmarked(url);
  } catch {
    return false;
  }
}

async function setBrowserFullscreen(window: BrowserWindow, fullscreen: boolean): Promise<void> {
  if (window.isFullScreen() === fullscreen) return;
  await new Promise<void>((resolveChange) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      if (timer) clearTimeout(timer);
      if (fullscreen) window.removeListener("enter-full-screen", done);
      else window.removeListener("leave-full-screen", done);
      resolveChange();
    };
    if (fullscreen) window.once("enter-full-screen", done);
    else window.once("leave-full-screen", done);
    timer = setTimeout(done, 1_000);
    window.setFullScreen(fullscreen);
    if (window.isFullScreen() === fullscreen) queueMicrotask(done);
  });
  if (!window.isDestroyed() && !window.webContents.isDestroyed() && browserHost && updateCoordinator) {
    window.webContents.send(DESKTOP_IPC.snapshotChanged, snapshot());
  }
}

function reportBackgroundError(error: unknown): void {
  if (!app.isPackaged) {
    console.error("[NN Browser] background operation failed", error);
    return;
  }
  void appendBackgroundErrorLog(join(app.getPath("userData"), "logs", "browser-errors.log"), error).catch(() => undefined);
}

function requiredHost(): BrowserHost {
  if (!browserHost) throw new Error("desktop_host_unavailable");
  return browserHost;
}

function requiredAccountHealthCoordinator(): AccountHealthCoordinator {
  if (!accountHealthCoordinator) throw new Error("desktop_host_unavailable");
  return accountHealthCoordinator;
}

function requiredCandidateCrmCoordinator(): CandidateCrmCoordinator {
  if (!candidateCrmCoordinator) throw new Error("desktop_host_unavailable");
  return candidateCrmCoordinator;
}

function requiredFitContractCoordinator(): FitContractCoordinator {
  if (!fitContractCoordinator) throw new Error("desktop_host_unavailable");
  return fitContractCoordinator;
}

function requiredUpdater(): UpdateCoordinator {
  if (!updateCoordinator) throw new Error("update_unavailable");
  return updateCoordinator;
}

function requiredPasswordVault(): PasswordVault {
  if (!passwordVault) throw new Error("credential_storage_unavailable");
  return passwordVault;
}

function requiredBrowserProfile(): BrowserProfile {
  if (!browserProfile) throw new Error("browser_profile_unavailable");
  return browserProfile;
}

function requiredBrowserDownloads(): BrowserDownloadsController {
  if (!browserDownloads) throw new Error("download_unavailable");
  return browserDownloads;
}

async function removeLocalAccountSpaceData(spaceId: string): Promise<void> {
  requiredBrowserDownloads().removeSpace(spaceId);
  await requiredBrowserDownloads().flush();
  await requiredPasswordVault().deleteSpace(spaceId);
  await requiredBrowserProfile().deleteSpace(spaceId);
  await requiredUserSettings().deleteSpace(spaceId);
  await requiredHost().deleteSpace(spaceId);
}

function requiredUserSettings(): UserSettingsStore {
  if (!userSettingsStore) throw new Error("user_settings_unavailable");
  return userSettingsStore;
}

async function performPasswordVaultAction(action: PasswordVaultAction): Promise<PasswordVaultSnapshot> {
  const host = requiredHost();
  const vault = requiredPasswordVault();
  const available = await vault.available();
  if (action.type === "list") {
    try {
      const context = host.selectedCredentialContext();
      return { available, origin: context.origin, credentials: await vault.list(context.spaceId, context.origin) };
    } catch (error) {
      if (error instanceof Error && (error.message === "space_not_found" || error.message === "credential_origin_unavailable")) {
        return { available, origin: null, credentials: [] };
      }
      throw error;
    }
  }
  if (!available) throw new Error("credential_storage_unavailable");
  const context = host.selectedCredentialContext();
  if (action.type === "save") await vault.save(context.spaceId, context.origin, action.username, action.password);
  if (action.type === "delete") await vault.delete(context.spaceId, action.credentialId);
  if (action.type === "fill") {
    const credential = await vault.readPassword(context.spaceId, context.origin, action.credentialId);
    await host.fillCredential(context, credential);
  }
  return { available: true, origin: context.origin, credentials: await vault.list(context.spaceId, context.origin) };
}

function requiredRuntime(): DesktopRuntime {
  if (!desktopRuntime) throw new Error("desktop_runtime_unavailable");
  return desktopRuntime;
}

function requiredRuntimeTrace(): BrowserRuntimeTrace {
  if (!browserRuntimeTrace) throw new Error("runtime_trace_unavailable");
  return browserRuntimeTrace;
}

function failure<T>(code: DesktopErrorCode, message: string): DesktopResult<T> {
  return { ok: false, error: { code, message } };
}

function errorCode(error: unknown): DesktopErrorCode {
  const message = error instanceof Error ? error.message : "";
  if (message === "space_not_found") return "space_not_found";
  if (message === "tab_not_found") return "space_not_found";
  if (message === "browser_execution_busy") return "busy";
  if (message === "candidate_crm_auto_apply_active") return "candidate_crm_auto_apply_active";
  if (message === "candidate_crm_summary_consent_required") return "candidate_crm_summary_consent_required";
  if (message === "candidate_crm_summary_collection_active") return "candidate_crm_summary_collection_active";
  if (message === "candidate_crm_summary_autopilot_active") return "candidate_crm_summary_autopilot_active";
  if (message === "runtime_binding_locked") return "runtime_binding_locked";
  if (message === "update_unavailable") return "update_unavailable";
  if (message === "navigation_blocked") return "navigation_blocked";
  if (message.startsWith("download_")) return "download_unavailable";
  if (message.startsWith("credential_")) return "credential_unavailable";
  if (message === "account_space_not_ready") return "account_not_ready";
  if (message.startsWith("invalid_") || message.includes("kind_mismatch")) return "invalid_input";
  return "internal_error";
}

function errorMessage(code: DesktopErrorCode): string {
  if (code === "space_not_found") return "Этот аккаунт больше не найден. Откройте новую вкладку и выберите другой.";
  if (code === "account_not_ready") return "Сначала откройте аккаунт, войдите в него и нажмите «Проверить». В рабочий контур можно включить только готовый аккаунт.";
  if (code === "busy") return "Дождитесь завершения текущей операции.";
  if (code === "candidate_crm_auto_apply_active") return "CRM обновится после текущего шага автооткликов.";
  if (code === "candidate_crm_summary_consent_required") return "Сначала разрешите одноразовую передачу компактной сводки в DeepSeek.";
  if (code === "candidate_crm_summary_collection_active") return "Дождитесь завершения обновления данных HH.";
  if (code === "candidate_crm_summary_autopilot_active") return "Дождитесь завершения текущей задачи автопилота.";
  if (code === "runtime_binding_locked") return "Состав текущей сессии уже зафиксирован. Завершите или перезапустите её перед удалением аккаунта.";
  if (code === "update_unavailable") return "Это действие с обновлением сейчас недоступно.";
  if (code === "invalid_input") return "Не удалось выполнить действие. Проверьте данные и попробуйте снова.";
  if (code === "navigation_blocked") return "Можно открывать только обычные адреса http:// и https:// без встроенных логинов в URL.";
  if (code === "credential_unavailable") return "Пароль недоступен для этой страницы. Проверьте адрес сайта или сохраните запись заново.";
  if (code === "download_unavailable") return "Эта загрузка уже завершена, перемещена или недоступна. Обновите список загрузок.";
  return "NN Browser не смог выполнить действие. Попробуйте ещё раз.";
}
