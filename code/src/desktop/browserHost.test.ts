import { mkdtemp, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountSpaceRegistry } from "../../electron/accountSpaceRegistry";
import { BrowserHost, isGoogleAuthenticationUrl } from "../../electron/browserHost";
import { parseDeepSeekReadinessProbe } from "../adapters/deepseek/page-recognition/probes/deepSeekReadinessProbe";
import { hhSubjectKeyFromProviderIdentity, parseHhCanonicalIdentityProbe } from "../adapters/hh/page-recognition/probes/hhCanonicalIdentityProbe";
import { createChromeCompatibilityProfile } from "../../electron/chromeCompatibility";
import { SitePermissionStore } from "../../electron/sitePermissionStore";
import type { DeepSeekRunStageCommand } from "../adapters/deepseek/contracts/deepseekCommands";
import { DEEPSEEK_COMMAND_IDS } from "../adapters/deepseek/contracts/deepseekCommandIds";
import { HH_COMMAND_IDS } from "../adapters/hh/contracts/hhCommandIds";
import type { HhCollectSearchPageCommand, HhExecuteResponseFlowCommand } from "../adapters/hh/contracts/hhCommands";
import type { BridgeJobEnvelope } from "../runtime/contracts/BridgeJobEnvelope";
import type { BridgeJobResultRecord } from "../runtime/contracts/BridgeJobResultRecord";
import type { AccountSpaceRegistryDocument } from "./contracts";
import { PAGE_AGENT_IPC, createPageAgentSuccessResponse, parsePageAgentCancellationRequest, parsePageAgentRequest } from "./pageAgentProtocol";

const electron = vi.hoisted(() => {
  let nextWebContentsId = 1;
  let loadBarrier: Promise<void> | null = null;
  let hhCanonicalProbeResult: unknown = { challenge: false, loginGate: true, identity: null };
  let deepSeekReadinessProbeResult: unknown = { composerReady: true, composerVisible: true, loginGate: false, generationInProgress: false };
  const createWebContents = () => {
    let currentUrl = "https://hh.ru/";
    let debuggerAttached = false;
    return ({
    id: nextWebContentsId++,
    destroyed: false,
    navigationHistory: {
      canGoBack: () => false,
      canGoForward: () => false,
      clear: vi.fn(),
      getActiveIndex: () => 0,
      getAllEntries: () => [{ title: "", url: currentUrl }],
      goBack: vi.fn(),
      goForward: vi.fn(),
      goToIndex: vi.fn(async () => undefined),
      length: () => 1,
    },
    isDestroyed() { return this.destroyed; },
    isLoadingMainFrame: () => false,
    isAudioMuted: vi.fn(() => false),
    isCurrentlyAudible: vi.fn(() => false),
    getTitle: () => "",
    getURL: () => currentUrl,
    getZoomFactor: () => 1,
    capturePage: vi.fn(async () => ({ toPNG: () => Buffer.from("png") })),
    executeJavaScript: vi.fn(async (script: string) => script.includes("nn-hh-canonical-identity")
      ? typeof hhCanonicalProbeResult === "function" ? hhCanonicalProbeResult() : hhCanonicalProbeResult
      : script.includes("nn-deepseek-readiness") ? deepSeekReadinessProbeResult : { filled: true }),
    loadURL: vi.fn(async (url: string) => { currentUrl = url; if (loadBarrier) await loadBarrier; }),
    on: vi.fn(),
    removeListener: vi.fn(),
    setWindowOpenHandler: vi.fn(),
    debugger: {
      isAttached: () => debuggerAttached,
      attach: vi.fn(() => { debuggerAttached = true; }),
      detach: vi.fn(() => { debuggerAttached = false; }),
      sendCommand: vi.fn(async () => undefined),
    },
    close() { this.destroyed = true; },
    focus: vi.fn(),
    reload: vi.fn(),
    send: vi.fn(),
    setAudioMuted: vi.fn(),
    setBackgroundThrottling: vi.fn(),
    setUserAgent: vi.fn(),
    setZoomFactor: vi.fn(),
    stop: vi.fn(),
    stopFindInPage: vi.fn(),
    });
  };
  const createBrowserWindow = () => {
    let destroyed = false;
    let onClosed: (() => void) | undefined;
    const webContents = createWebContents();
    return {
      get webContents() {
        if (destroyed) throw new Error("Object has been destroyed");
        return webContents;
      },
      isDestroyed: () => destroyed,
      once: vi.fn((event: string, listener: () => void) => {
        if (event === "closed") onClosed = listener;
      }),
      destroy: vi.fn(() => {
        destroyed = true;
        onClosed?.();
      }),
      close: vi.fn(() => {
        destroyed = true;
        onClosed?.();
      }),
    };
  };
  return {
    clearData: vi.fn(async () => undefined),
    createBrowserWindow,
    createWebContents,
    fromPartition: vi.fn(),
    ipcOn: vi.fn(),
    ipcRemoveListener: vi.fn(),
    showMessageBox: vi.fn(async () => ({ response: 1 })),
    showMessageBoxSync: vi.fn(() => 0),
    resetWebContentsIds: () => { nextWebContentsId = 1; },
    setHhCanonicalProbeResult: (value: unknown) => { hhCanonicalProbeResult = value; },
    setDeepSeekReadinessProbeResult: (value: unknown) => { deepSeekReadinessProbeResult = value; },
    setLoadBarrier: (barrier: Promise<void> | null) => { loadBarrier = barrier; },
    opacitySupported: true,
    setOpacitySupported: (supported: boolean) => { electron.opacitySupported = supported; },
    baseWindows: [] as Array<{
      options: unknown;
      destroyed: boolean;
      destroy: () => void;
      getOpacity: () => number;
      setOpacity: ReturnType<typeof vi.fn>;
      setAlwaysOnTop: ReturnType<typeof vi.fn>;
      showInactive: ReturnType<typeof vi.fn>;
      setIgnoreMouseEvents: ReturnType<typeof vi.fn>;
    }>,
    browserWindows: [] as Array<ReturnType<typeof createBrowserWindow> & { options: unknown }>,
    views: [] as Array<{ options: unknown; webContents: ReturnType<typeof createWebContents>; setBounds: ReturnType<typeof vi.fn> }>,
  };
});

vi.mock("electron", () => ({
  BaseWindow: class {
    options: unknown;
    contentView = { addChildView: vi.fn(), removeChildView: vi.fn() };
    destroyed = false;
    closedListener: (() => void) | null = null;
    isDestroyed = () => this.destroyed;
    once = vi.fn((event: string, listener: () => void) => {
      if (event === "closed") this.closedListener = listener;
    });
    destroy = vi.fn(() => {
      if (this.destroyed) return;
      this.destroyed = true;
      this.closedListener?.();
    });
    opacity = 1;
    getOpacity = () => this.opacity;
    setOpacity = vi.fn((value: number) => { if (electron.opacitySupported) this.opacity = value; });
    setAlwaysOnTop = vi.fn();
    showInactive = vi.fn();
    setIgnoreMouseEvents = vi.fn();

    constructor(options: unknown) {
      this.options = options;
      electron.baseWindows.push(this);
    }
  },
  BrowserWindow: function BrowserWindow(options: unknown) {
    const window = Object.assign(electron.createBrowserWindow(), { options });
    electron.browserWindows.push(window);
    return window;
  },
  dialog: {
    showMessageBox: electron.showMessageBox,
    showMessageBoxSync: electron.showMessageBoxSync,
  },
  ipcMain: {
    on: electron.ipcOn,
    removeListener: electron.ipcRemoveListener,
  },
  WebContentsView: class {
    options: unknown;
    webContents = electron.createWebContents();
    setBounds = vi.fn();
    setBorderRadius = vi.fn();

    constructor(options: unknown) {
      this.options = options;
      electron.views.push(this);
    }
  },
  session: {
    fromPartition: electron.fromPartition,
  },
  screen: {
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
  },
}));

const HH_ID = "8b13d6fe-1f0d-4c17-9ec8-6b37d1a91e71";
const DEEPSEEK_ID = "bcbe1b87-7d2f-48ee-bf5e-18c52da7f20e";
const HH_ALT_ID = "11111111-1111-4111-8111-111111111111";
const DEEPSEEK_ALT_ID = "22222222-2222-4222-8222-222222222222";
const NOW = "2026-07-11T08:00:00.000Z";
const roots: string[] = [];

afterEach(async () => {
  electron.clearData.mockClear();
  electron.fromPartition.mockReset();
  electron.ipcOn.mockClear();
  electron.ipcRemoveListener.mockClear();
  electron.showMessageBox.mockClear();
  electron.showMessageBox.mockResolvedValue({ response: 1 });
  electron.showMessageBoxSync.mockClear();
  electron.resetWebContentsIds();
  electron.setHhCanonicalProbeResult({ challenge: false, loginGate: true, identity: null });
  electron.setDeepSeekReadinessProbeResult({ composerReady: true, composerVisible: true, loginGate: false, generationInProgress: false });
  electron.setLoadBarrier(null);
  electron.setOpacitySupported(true);
  electron.baseWindows.length = 0;
  electron.browserWindows.length = 0;
  electron.views.length = 0;
  vi.useRealTimers();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function browserWindow() {
  return {
    contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
    isDestroyed: () => false,
  } as never;
}

function allowPersistentSession() {
  const persistentSession = {
    availableSpellCheckerLanguages: [],
    clearData: electron.clearData,
    fetch: vi.fn(async () => ({ ok: false, url: "https://hh.ru/applicant/profile/me", text: async () => "" })),
    setSpellCheckerLanguages: vi.fn(),
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    setUserAgent: vi.fn(),
    webRequest: { onBeforeSendHeaders: vi.fn(), onBeforeRequest: vi.fn() },
  };
  electron.fromPartition.mockReturnValue(persistentSession);
  return persistentSession;
}

describe("desktop browser host", () => {
  it("adopts the sole HH Space when a runtime action starts without a roster binding", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 2,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      operationalRoster: { hhSpaceIds: [], deepseekSpaceIds: [] },
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: null },
      deepSeekHealthBySpaceId: {},
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    await host.selectSpace(HH_ID);

    await expect(host.getBoundPages("hh")).resolves.toHaveLength(1);
    expect(host.operationalRoster().hhSpaceIds).toEqual([HH_ID]);
    expect(host.focus().hhSpaceId).toBe(HH_ID);
    expect((await registry.read()).runtimeBindings.hhSpaceId).toBe(HH_ID);
    host.dispose();
  });

  it("keeps HH subject identity stable across session-token rotation and separates users", () => {
    const beforeRotation = hhSubjectKeyFromProviderIdentity({ userType: "applicant", cryptedUserId: "a".repeat(64), hhid: "10001" });
    const afterRotation = hhSubjectKeyFromProviderIdentity({ userType: "applicant", cryptedUserId: "A".repeat(64), hhid: "10001" });
    const anotherCandidate = hhSubjectKeyFromProviderIdentity({ userType: "applicant", cryptedUserId: "b".repeat(64), hhid: "10002" });

    expect(afterRotation).toBe(beforeRotation);
    expect(beforeRotation).toMatch(/^hh_subject_v2_[a-f0-9]{64}$/u);
    expect(anotherCandidate).not.toBe(beforeRotation);
    expect(hhSubjectKeyFromProviderIdentity({ userType: "applicant", cryptedUserId: "a".repeat(64), hhid: null })).toBeNull();
    expect(hhSubjectKeyFromProviderIdentity({ userType: "employer", cryptedUserId: "a".repeat(64), hhid: "10001" })).toBeNull();
  });

  it("accepts only a valid applicant identity from a blocker-free canonical HH page", () => {
    const identity = { userType: "applicant", cryptedUserId: "a".repeat(64), hhid: "10001" };

    expect(parseHhCanonicalIdentityProbe({ challenge: false, loginGate: false, identity })).toMatchObject({ status: "ready", subjectKey: hhSubjectKeyFromProviderIdentity(identity), observedUserType: "applicant" });
    expect(parseHhCanonicalIdentityProbe({ challenge: false, loginGate: false, identity: { ...identity, userType: "employer" } })).toEqual({ status: "unavailable", reason: "identity_unavailable", subjectKey: null, observedUserType: "employer", observedIdentityShape: "crypted_hex64_hhid_digits5" });
    expect(parseHhCanonicalIdentityProbe(null)).toEqual({ status: "unavailable", reason: "probe_failed", subjectKey: null });

    // Форма полей нужна, чтобы отличить смену разметки сайта от входа без сессии.
    expect(parseHhCanonicalIdentityProbe({ challenge: false, loginGate: false, identity: { ...identity, cryptedUserId: "" } })).toMatchObject({
      status: "unavailable",
      observedUserType: "applicant",
      observedIdentityShape: "crypted_empty_hhid_digits5",
    });
  });

  it("reuses a valid same-partition HH tab before opening a canonical identity renderer", async () => {
    allowPersistentSession();
    const identity = { userType: "applicant", cryptedUserId: "b".repeat(64), hhid: "20002" };
    electron.setHhCanonicalProbeResult({ challenge: false, loginGate: false, identity });
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({ schemaVersion: 1, spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }], runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null } });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    await host.selectSpace(HH_ID);
    await electron.views[0]!.webContents.loadURL("https://chatik.hh.ru/chat/1");

    await expect(host.hhSubjectKey(HH_ID)).resolves.toBe(hhSubjectKeyFromProviderIdentity(identity));
    expect(electron.fromPartition).toHaveBeenLastCalledWith(`persist:nn-space-${HH_ID}`, { cache: true });
    expect(host.tabs()).toHaveLength(1);
    expect(electron.views).toHaveLength(1);
    expect(electron.views[0]!.webContents.destroyed).toBe(false);
    host.dispose();
  });

  it("waits for a slowly hydrated HH identity instead of reporting a false logout", async () => {
    vi.useFakeTimers();
    allowPersistentSession();
    const identity = { userType: "applicant", cryptedUserId: "9".repeat(64), hhid: "90009" };
    let checks = 0;
    electron.setHhCanonicalProbeResult(() => {
      checks += 1;
      return checks < 19 ? { challenge: false, loginGate: false, identity: null } : { challenge: false, loginGate: false, identity };
    });
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({ schemaVersion: 1, spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }], runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null } });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();

    const subject = host.hhSubjectKey(HH_ID);
    await vi.advanceTimersByTimeAsync(5_000);

    await expect(subject).resolves.toBe(hhSubjectKeyFromProviderIdentity(identity));
    expect(checks).toBeGreaterThanOrEqual(19);
    host.dispose();
  });

  it("reports a logged-in HH Space ready even when the current chat has no profile header", async () => {
    allowPersistentSession();
    const identity = { userType: "applicant", cryptedUserId: "c".repeat(64), hhid: "30003" };
    electron.setHhCanonicalProbeResult({ challenge: false, loginGate: false, identity });
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({ schemaVersion: 1, spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }], runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null } });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    await host.selectSpace(HH_ID);
    await electron.views[0]!.webContents.loadURL("https://chatik.hh.ru/chat/1");

    const health = await host.inspectAccountSpaces();
    expect(health).toEqual([expect.objectContaining({ spaceId: HH_ID, status: "ready" })]);
    expect(health[0]).not.toHaveProperty("reason");
    host.dispose();
  });

  it("reports a canonical HH challenge even when provider identity is present", async () => {
    allowPersistentSession();
    electron.setHhCanonicalProbeResult({
      challenge: true,
      loginGate: false,
      identity: { userType: "applicant", cryptedUserId: "e".repeat(64), hhid: "50005" },
    });
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({ schemaVersion: 1, spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }], runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null } });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();

    await expect(host.inspectAccountSpaces()).resolves.toEqual([
      expect.objectContaining({ spaceId: HH_ID, status: "attention_required", reason: "challenge_present" }),
    ]);
    expect(electron.views).toHaveLength(1);
    expect(electron.views[0]!.webContents.destroyed).toBe(true);
    host.dispose();
  });

  it("rejects new page-agent work after disposal without creating a renderer", async () => {
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-disposed-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "page-agent.js");
    host.dispose();

    await expect(host.runBridge("hh", "https://hh.ru/", hhBridgeEnvelope(0), undefined, HH_ID)).rejects.toThrow("page_agent_disposed");
    expect(electron.views).toHaveLength(0);
  });

  it("applies one Chrome identity to the Session and renderer before navigation", async () => {
    const persistentSession = allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const chromeCompatibility = createChromeCompatibilityProfile({
      defaultUserAgent: "Mozilla/5.0 nn-runtime/0.0.0 Chrome/150.0.7871.47 Electron/43.1.0 Safari/537.36",
      fullVersion: "150.0.7871.47",
      locale: "en-US",
      platform: "win32",
      arch: "x64",
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), undefined, { chromeCompatibility });

    await host.initialize();
    await host.selectSpace(HH_ID);

    expect(persistentSession.setUserAgent).toHaveBeenCalledWith(chromeCompatibility.userAgent, chromeCompatibility.acceptLanguages);
    expect(persistentSession.webRequest.onBeforeSendHeaders).toHaveBeenCalledOnce();
    expect(electron.views[0].webContents.debugger.sendCommand).toHaveBeenCalledWith("Emulation.setUserAgentOverride", expect.objectContaining({
      userAgentMetadata: chromeCompatibility.userAgentMetadata,
    }));
    expect(electron.views[0].webContents.loadURL.mock.invocationCallOrder[0])
      .toBeGreaterThan(electron.views[0].webContents.debugger.sendCommand.mock.invocationCallOrder[0]);
  });
  it("routes only the Google HTTPS sign-in origin through the clean authentication surface", () => {
    expect(isGoogleAuthenticationUrl("https://accounts.google.com/o/oauth2/v2/auth?client_id=1")).toBe(true);
    expect(isGoogleAuthenticationUrl("http://accounts.google.com/o/oauth2/v2/auth")).toBe(false);
    expect(isGoogleAuthenticationUrl("https://accounts.google.com.evil.example/o/oauth2/v2/auth")).toBe(false);
    expect(isGoogleAuthenticationUrl("not a url")).toBe(false);
  });
  it("keeps the active entry inside the projected navigation history window", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    await host.selectSpace(HH_ID);
    const history = electron.views[0].webContents.navigationHistory;
    history.getAllEntries = () => Array.from({ length: 80 }, (_, index) => ({
      title: `Page ${index}`,
      url: `https://hh.ru/page/${index}`,
    }));
    history.getActiveIndex = () => 5;

    const projected = host.navigation()?.history ?? [];

    expect(projected).toHaveLength(26);
    expect(projected[0]?.index).toBe(0);
    expect(projected.at(-1)?.index).toBe(25);
    expect(projected.find((entry) => entry.current)?.index).toBe(5);
  });
  it("classifies DeepSeek readiness without cookie or page-text evidence", () => {
    expect(parseDeepSeekReadinessProbe({ composerReady: true, composerVisible: true, loginGate: false, generationInProgress: false })).toEqual({ status: "ready" });
    expect(parseDeepSeekReadinessProbe({ composerReady: false, composerVisible: false, loginGate: true, generationInProgress: false })).toEqual({ status: "login_required", reason: "login_required" });
    expect(parseDeepSeekReadinessProbe({ composerReady: false, composerVisible: true, loginGate: false, generationInProgress: true })).toEqual({ status: "busy", reason: "generation_in_progress" });
    expect(parseDeepSeekReadinessProbe({ composerReady: false, composerVisible: false, loginGate: false, generationInProgress: false })).toEqual({ status: "unavailable", reason: "composer_missing" });
    expect(parseDeepSeekReadinessProbe({ composerReady: true, accountSuspensionText: "Due to violation of user policies, your account has been suspended until July 23, 2026 07:19." })).toEqual({ status: "cooldown", reason: "account_suspended", retryAt: new Date("July 23, 2026 07:19").toISOString() });
  });
  it("never accepts canonical HH identity through a login or captcha blocker", () => {
    const identity = { userType: "applicant", cryptedUserId: "d".repeat(64), hhid: "40004" };

    expect(parseHhCanonicalIdentityProbe({ challenge: false, loginGate: true, identity })).toEqual({ status: "login_required", reason: "login_required", subjectKey: null });
    expect(parseHhCanonicalIdentityProbe({ challenge: true, loginGate: false, identity })).toEqual({ status: "attention_required", reason: "challenge_present", subjectKey: null });
    expect(parseHhCanonicalIdentityProbe({ challenge: true, loginGate: true, identity })).toEqual({ status: "attention_required", reason: "challenge_present", subjectKey: null });
  });
  it("notifies the shell to recheck a non-ready HH account after navigation settles", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({ schemaVersion: 1, spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }], runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null } });
    const onAccountStateMayHaveChanged = vi.fn();
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), undefined, { onAccountStateMayHaveChanged });
    await host.initialize();
    await host.selectSpace(HH_ID);
    const stopLoading = electron.views[0]!.webContents.on.mock.calls.find(([event]) => event === "did-stop-loading")?.[1] as (() => void) | undefined;

    stopLoading?.();

    expect(onAccountStateMayHaveChanged).toHaveBeenCalledOnce();
    expect(onAccountStateMayHaveChanged).toHaveBeenCalledWith(HH_ID);
    host.dispose();
  });
  it("reports health progress independently for every Account Space", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [
        { id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW },
        { id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW },
      ],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: DEEPSEEK_ID },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    const progress: string[] = [];
    await host.initialize();

    const result = await host.inspectAccountSpaces((health) => progress.push(health.spaceId));

    expect(result.map((health) => health.spaceId)).toEqual([HH_ID, DEEPSEEK_ID]);
    expect(progress.sort()).toEqual([HH_ID, DEEPSEEK_ID].sort());
    expect(result.every((health) => health.checkedAt !== null)).toBe(true);
  });
  it("checks DeepSeek in an ephemeral hidden renderer without creating a resident tab", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 2,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW }],
      operationalRoster: { hhSpaceIds: [], deepseekSpaceIds: [DEEPSEEK_ID] },
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
      deepSeekHealthBySpaceId: {},
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();

    await expect(host.inspectDeepSeekSpaces()).resolves.toEqual([
      expect.objectContaining({ spaceId: DEEPSEEK_ID, status: "ready" }),
    ]);
    expect(electron.views).toHaveLength(1);
    expect(electron.views[0]!.webContents.destroyed).toBe(true);
    expect(electron.views[0]!.options).toMatchObject({ webPreferences: { disableDialogs: true } });
    expect(electron.baseWindows).toHaveLength(1);
    expect(electron.baseWindows[0]!.options).toMatchObject({
      width: 1440,
      height: 900,
      show: false,
      opacity: 0.01,
      skipTaskbar: true,
      focusable: false,
      frame: false,
    });
    expect(electron.baseWindows[0]!.setIgnoreMouseEvents).toHaveBeenCalledWith(true);
    expect(electron.baseWindows[0]!.destroyed).toBe(true);
    expect(host.residentSpaceIds()).toEqual([]);
    host.dispose();
  });

  it("does not call a merely visible DeepSeek account busy", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 2,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek visible", createdAt: NOW, lastUsedAt: NOW }],
      operationalRoster: { hhSpaceIds: [], deepseekSpaceIds: [DEEPSEEK_ID] },
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
      deepSeekHealthBySpaceId: {},
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    await host.selectSpace(DEEPSEEK_ID);

    await expect(host.inspectDeepSeekSpaces()).resolves.toEqual([
      expect.objectContaining({ spaceId: DEEPSEEK_ID, status: "ready" }),
    ]);
    host.dispose();
  });

  it("exposes only fresh persisted DeepSeek health without creating a renderer", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-11T08:05:00.000Z"));
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 2,
      spaces: [
        { id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek ready", createdAt: NOW, lastUsedAt: NOW },
        { id: DEEPSEEK_ALT_ID, kind: "deepseek", label: "DeepSeek login", createdAt: NOW, lastUsedAt: NOW },
      ],
      operationalRoster: { hhSpaceIds: [], deepseekSpaceIds: [DEEPSEEK_ID, DEEPSEEK_ALT_ID] },
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
      deepSeekHealthBySpaceId: {
        [DEEPSEEK_ID]: { state: "ready", changedAt: NOW, lastReadyAt: NOW },
        [DEEPSEEK_ALT_ID]: { state: "login_required", reason: "login_gate", changedAt: "2026-07-11T07:54:59.999Z" },
      },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();

    expect(host.cachedDeepSeekSpaces(10 * 60_000)).toEqual([
      { spaceId: DEEPSEEK_ID, label: "DeepSeek ready", status: "ready", lastReadyAt: NOW },
    ]);
    expect(electron.views).toHaveLength(0);
    expect(electron.baseWindows).toHaveLength(0);
    host.dispose();
  });

  it("keeps a future cooldown authoritative past the cache TTL and drops it after retryAt", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-11T08:30:00.000Z"));
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 2,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek cooldown", createdAt: NOW, lastUsedAt: NOW }],
      operationalRoster: { hhSpaceIds: [], deepseekSpaceIds: [DEEPSEEK_ID] },
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
      deepSeekHealthBySpaceId: {
        [DEEPSEEK_ID]: { state: "cooldown", reason: "provider_blocker", changedAt: NOW, retryAt: "2026-07-11T09:00:00.000Z", lastReadyAt: NOW },
      },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();

    expect(host.cachedDeepSeekSpaces(10 * 60_000)).toEqual([
      { spaceId: DEEPSEEK_ID, label: "DeepSeek cooldown", status: "cooldown", reason: "provider_blocker", retryAt: "2026-07-11T09:00:00.000Z", lastReadyAt: NOW },
    ]);
    vi.setSystemTime(new Date("2026-07-11T09:00:00.001Z"));
    expect(host.cachedDeepSeekSpaces(10 * 60_000)).toEqual([]);
    expect(electron.views).toHaveLength(0);
    host.dispose();
  });

  it("prefers a fresh transient busy inspection over an older persisted ready state", async () => {
    vi.useFakeTimers();
    // Доказательство работой действует десять минут; здесь оно уже просрочено,
    // поэтому живое наблюдение снова главнее сохраненного «готов».
    vi.setSystemTime(new Date("2026-07-11T08:20:00.000Z"));
    allowPersistentSession();
    electron.setDeepSeekReadinessProbeResult({ composerReady: false, composerVisible: true, loginGate: false, generationInProgress: true });
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 2,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek busy", createdAt: NOW, lastUsedAt: NOW }],
      operationalRoster: { hhSpaceIds: [], deepseekSpaceIds: [DEEPSEEK_ID] },
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
      deepSeekHealthBySpaceId: { [DEEPSEEK_ID]: { state: "ready", changedAt: NOW, lastReadyAt: NOW } },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();

    await expect(host.inspectDeepSeekSpaces()).resolves.toEqual([
      { spaceId: DEEPSEEK_ID, label: "DeepSeek busy", status: "busy", reason: "generation_in_progress" },
    ]);
    expect(host.cachedDeepSeekSpaces(10 * 60_000)).toEqual([
      { spaceId: DEEPSEEK_ID, label: "DeepSeek busy", status: "busy", reason: "generation_in_progress" },
    ]);
    host.dispose();
  });

  it("does not downgrade a recently ready account after one inconclusive composer probe", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-11T08:05:00.000Z"));
    allowPersistentSession();
    electron.setDeepSeekReadinessProbeResult({ composerReady: false, composerVisible: false, loginGate: false, generationInProgress: false });
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 2,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek ready", createdAt: NOW, lastUsedAt: NOW }],
      operationalRoster: { hhSpaceIds: [], deepseekSpaceIds: [DEEPSEEK_ID] },
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
      deepSeekHealthBySpaceId: { [DEEPSEEK_ID]: { state: "ready", changedAt: NOW, lastReadyAt: NOW } },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    let outcome: Awaited<ReturnType<typeof host.inspectDeepSeekSpaces>> | null = null;
    const inspection = host.inspectDeepSeekSpaces().then((value) => { outcome = value; });

    await vi.advanceTimersByTimeAsync(4_000);

    expect(outcome).toEqual([{ spaceId: DEEPSEEK_ID, label: "DeepSeek ready", status: "ready", lastReadyAt: NOW }]);
    await inspection;
    host.dispose();
  });

  it("bounds an unresponsive DeepSeek readiness script and destroys its hidden host", async () => {
    vi.useFakeTimers();
    allowPersistentSession();
    electron.setDeepSeekReadinessProbeResult(new Promise(() => undefined));
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 2,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW }],
      operationalRoster: { hhSpaceIds: [], deepseekSpaceIds: [DEEPSEEK_ID] },
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
      deepSeekHealthBySpaceId: {},
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    let outcome: Awaited<ReturnType<typeof host.inspectDeepSeekSpaces>> | null = null;
    const inspection = host.inspectDeepSeekSpaces().then((value) => { outcome = value; });

    await vi.advanceTimersByTimeAsync(4_000);

    expect(outcome).toEqual([expect.objectContaining({ spaceId: DEEPSEEK_ID, status: "unavailable", reason: "probe_failed" })]);
    expect(electron.views[0]!.webContents.destroyed).toBe(true);
    expect(electron.baseWindows[0]!.destroyed).toBe(true);
    await inspection;
    host.dispose();
  });

  it("destroys an in-flight health probe before clearing a deleted Account Space", async () => {
    allowPersistentSession();
    let finishLoad: (() => void) | undefined;
    electron.setLoadBarrier(new Promise<void>((resolve) => { finishLoad = resolve; }));
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 2,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW }],
      operationalRoster: { hhSpaceIds: [], deepseekSpaceIds: [DEEPSEEK_ID] },
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
      deepSeekHealthBySpaceId: {},
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    const inspection = host.inspectDeepSeekSpaces();
    const inspectionOutcome = inspection.then(() => null, (error: Error) => error);
    await vi.waitFor(() => expect(electron.views).toHaveLength(1));
    const probe = electron.views[0]!.webContents;

    await host.deleteSpace(DEEPSEEK_ID);

    expect(probe.destroyed).toBe(true);
    expect(electron.clearData).toHaveBeenCalledOnce();
    finishLoad?.();
    expect((await inspectionOutcome)?.message).toBe("browser_health_inspection_cancelled");
    expect((await registry.read()).deepSeekHealthBySpaceId).not.toHaveProperty(DEEPSEEK_ID);
    host.dispose();
  });

  it("does not create a second wave of health probes after system suspend", async () => {
    allowPersistentSession();
    let finishLoad: (() => void) | undefined;
    electron.setLoadBarrier(new Promise<void>((resolve) => { finishLoad = resolve; }));
    const ids = [
      DEEPSEEK_ID,
      DEEPSEEK_ALT_ID,
      "33333333-3333-4333-8333-333333333333",
      "44444444-4444-4444-8444-444444444444",
      "55555555-5555-4555-8555-555555555555",
    ];
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 2,
      spaces: ids.map((id, index) => ({ id, kind: "deepseek" as const, label: `DeepSeek ${index + 1}`, createdAt: NOW, lastUsedAt: NOW })),
      operationalRoster: { hhSpaceIds: [], deepseekSpaceIds: ids },
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
      deepSeekHealthBySpaceId: {},
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    const inspection = host.inspectDeepSeekSpaces();
    const inspectionOutcome = inspection.then(() => null, (error: Error) => error);
    await vi.waitFor(() => expect(electron.views).toHaveLength(3));

    host.suspendBackgroundWork();
    finishLoad?.();

    expect((await inspectionOutcome)?.message).toBe("browser_health_inspection_cancelled");
    expect(electron.views).toHaveLength(3);
    expect(electron.views.every((view) => view.webContents.destroyed)).toBe(true);
    host.dispose();
  });

  it("blocks direct HH identity probes while background work is suspended and only resumes explicitly", async () => {
    allowPersistentSession();
    const identity = { userType: "applicant", cryptedUserId: "7".repeat(64), hhid: "70007" };
    electron.setHhCanonicalProbeResult({ challenge: false, loginGate: false, identity });
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({ schemaVersion: 1, spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }], runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null } });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();

    host.suspendBackgroundWork();
    await expect(host.hhSubjectKey(HH_ID)).rejects.toThrow("browser_background_work_suspended");
    expect(electron.views).toHaveLength(0);

    host.resumeBackgroundWork();
    await expect(host.hhSubjectKey(HH_ID)).resolves.toBe(hhSubjectKeyFromProviderIdentity(identity));
    expect(electron.views).toHaveLength(1);
    expect(electron.views[0]!.webContents.destroyed).toBe(true);
    host.dispose();
  });

  it("makes terminal safe mode irreversible and cannot reattach or recreate a resident tab", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({ schemaVersion: 1, spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }], runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null } });
    const window = browserWindow();
    const host = new BrowserHost(window, registry, vi.fn());
    await host.initialize();
    await host.selectSpace(HH_ID);
    expect(electron.views).toHaveLength(1);

    host.enterTerminalSafeMode();
    host.resumeBackgroundWork();

    expect(electron.views[0]!.webContents.destroyed).toBe(true);
    await expect(host.selectSpace(HH_ID)).rejects.toThrow("browser_terminal_safe_mode");
    expect(electron.views).toHaveLength(1);
    host.dispose();
  });
  it("clears a persisted DeepSeek cooldown immediately after a positive live probe", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 2,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW }],
      operationalRoster: { hhSpaceIds: [], deepseekSpaceIds: [DEEPSEEK_ID] },
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
      deepSeekHealthBySpaceId: { [DEEPSEEK_ID]: { state: "cooldown", reason: "provider_blocker", changedAt: NOW, retryAt: "2099-07-11T09:00:00.000Z" } },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();

    const result = await host.inspectDeepSeekSpaces();

    expect(result).toEqual([expect.objectContaining({ spaceId: DEEPSEEK_ID, status: "ready" })]);
    expect((await registry.read()).deepSeekHealthBySpaceId[DEEPSEEK_ID]).toMatchObject({ state: "ready" });
    host.dispose();
  });

  it("returns an expired DeepSeek cooldown only after a positive ready probe", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 2,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW }],
      operationalRoster: { hhSpaceIds: [], deepseekSpaceIds: [DEEPSEEK_ID] },
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
      deepSeekHealthBySpaceId: { [DEEPSEEK_ID]: { state: "cooldown", reason: "technical_error", changedAt: NOW, retryAt: "2026-07-11T09:00:00.000Z" } },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    const result = await host.inspectDeepSeekSpaces();

    expect(result).toEqual([expect.objectContaining({ spaceId: DEEPSEEK_ID, status: "ready" })]);
    expect((await registry.read()).deepSeekHealthBySpaceId[DEEPSEEK_ID]).toMatchObject({ state: "ready" });
    host.dispose();
  });
  it("attaches a new tab immediately without waiting for the remote page to finish loading", async () => {
    allowPersistentSession();
    let finishLoad: (() => void) | undefined;
    electron.setLoadBarrier(new Promise<void>((resolve) => { finishLoad = resolve; }));
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const window = browserWindow() as unknown as { contentView: { addChildView: ReturnType<typeof vi.fn> } };
    const host = new BrowserHost(window as never, registry, vi.fn());
    await host.initialize();

    await host.selectSpace(HH_ID);

    expect(host.tabs()).toHaveLength(1);
    expect(window.contentView.addChildView).toHaveBeenCalledOnce();
    finishLoad?.();
  });

  it("creates an unbound Space when runtime auto-binding is disabled", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();

    await host.createSpace({ kind: "deepseek" }, { bindRuntimeIfEmpty: false });

    expect(host.spaces()).toHaveLength(1);
    expect(host.focus().deepseekSpaceId).toBeNull();
    expect((await registry.read()).runtimeBindings.deepseekSpaceId).toBeNull();
  });

  it("opens an explicitly routed DeepSeek Space instead of the mutable default binding", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [
        { id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek 1", createdAt: NOW, lastUsedAt: NOW },
        { id: DEEPSEEK_ALT_ID, kind: "deepseek", label: "DeepSeek 2", createdAt: NOW, lastUsedAt: NOW },
      ],
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();

    const page = await host.getBoundPage("deepseek", DEEPSEEK_ALT_ID);

    expect(host.spaceIdForWebContents(electron.views[0].webContents as never)).toBe(DEEPSEEK_ALT_ID);
    expect(page.tabId).toBe(electron.views[0].webContents.id);
    host.dispose();
  });

  it("reports a Space as user-visible only while its selected page has nonzero browser bounds", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
    });
    const window = { contentView: { addChildView: vi.fn(), removeChildView: vi.fn() }, isDestroyed: () => false, getContentSize: () => [1_200, 800] };
    const host = new BrowserHost(window as never, registry, vi.fn());
    await host.initialize();
    await host.selectSpace(DEEPSEEK_ID);

    expect(host.userVisibleSpaceId()).toBeNull();
    host.setBounds({ x: 0, y: 80, width: 1_200, height: 720 });
    expect(host.userVisibleSpaceId()).toBe(DEEPSEEK_ID);
    host.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    expect(host.userVisibleSpaceId()).toBeNull();

    host.dispose();
  });

  it("promotes a runtime-created resident into the visible tab model instead of duplicating the Account Space", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();

    const runtimePage = await host.getBoundPage("deepseek", DEEPSEEK_ID);
    await host.selectSpace(DEEPSEEK_ID);

    expect(electron.views).toHaveLength(1);
    expect(host.tabs()).toHaveLength(1);
    expect(host.tabs()[0].spaceId).toBe(DEEPSEEK_ID);
    expect(host.selectedTabId()).toBe(host.tabs()[0].id);
    expect(runtimePage.tabId).toBe(electron.views[0].webContents.id);
    host.dispose();
  });

  it("denies unknown permission checks until the user has approved a request", async () => {
    const persistentSession = allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    await host.selectSpace(HH_ID);
    const check = persistentSession.setPermissionCheckHandler.mock.calls[0][0];
    expect(check(electron.views[0].webContents, "geolocation", "https://hh.ru", { isMainFrame: true })).toBe(false);
  });

  it("coalesces permission prompts and restores the decision for the same Account Space and origin", async () => {
    const persistentSession = allowPersistentSession();
    electron.showMessageBox.mockResolvedValue({ response: 0 });
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const permissionStore = new SitePermissionStore(join(root, "site-permissions.v1.json"));
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), undefined, { permissionStore });
    await host.initialize();
    await host.selectSpace(HH_ID);
    const request = persistentSession.setPermissionRequestHandler.mock.calls[0][0];
    const first = vi.fn();
    const second = vi.fn();
    const details = { requestingUrl: "https://hh.ru/camera", isMainFrame: true, mediaTypes: ["video"] };

    request(electron.views[0].webContents, "media", first, details);
    request(electron.views[0].webContents, "media", second, details);
    await vi.waitFor(() => expect(second).toHaveBeenCalledWith(true));

    expect(electron.showMessageBox).toHaveBeenCalledOnce();
    expect(first).toHaveBeenCalledWith(true);
    const check = persistentSession.setPermissionCheckHandler.mock.calls[0][0];
    expect(check(electron.views[0].webContents, "media", "https://hh.ru", { isMainFrame: true, mediaType: "video" })).toBe(true);
    expect(host.selectedSiteInfo().permissions).toEqual([{ label: "доступ к камере", allowed: true }]);
    host.dispose();

    const restoredSession = allowPersistentSession();
    const restored = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), undefined, { permissionStore });
    await restored.initialize();
    await restored.selectSpace(HH_ID);
    const restoredRequest = restoredSession.setPermissionRequestHandler.mock.calls[0][0];
    const remembered = vi.fn();
    restoredRequest(electron.views.at(-1)?.webContents, "media", remembered, details);
    expect(remembered).toHaveBeenCalledWith(true);

    await restored.resetSelectedSitePermissions();
    electron.showMessageBox.mockResolvedValue({ response: 1 });
    const denied = vi.fn();
    restoredRequest(electron.views.at(-1)?.webContents, "media", denied, details);
    await vi.waitFor(() => expect(denied).toHaveBeenCalledWith(false));
  });

  it("fails a permission request closed when the native prompt rejects", async () => {
    const persistentSession = allowPersistentSession();
    electron.showMessageBox.mockRejectedValueOnce(new Error("native_prompt_failed"));
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    await host.selectSpace(HH_ID);

    const request = persistentSession.setPermissionRequestHandler.mock.calls[0][0];
    const callback = vi.fn();
    request(electron.views[0].webContents, "media", callback, {
      requestingUrl: "https://hh.ru/camera",
      isMainFrame: true,
      mediaTypes: ["video"],
    });

    await vi.waitFor(() => expect(callback).toHaveBeenCalledWith(false));
    expect(callback).toHaveBeenCalledOnce();
  });

  it("reports configured Account Space sessions and committed history visits", async () => {
    const persistentSession = allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const onSessionConfigured = vi.fn();
    const onHistoryVisit = vi.fn();
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), undefined, { onHistoryVisit, onSessionConfigured });
    await host.initialize();

    await host.selectSpace(HH_ID);
    const webContents = electron.views[0].webContents;
    const didNavigate = webContents.on.mock.calls.find(([event]) => event === "did-navigate")?.[1] as ((event: unknown, url: string) => void) | undefined;
    expect(didNavigate).toBeTypeOf("function");
    didNavigate?.({}, "https://hh.ru/search/vacancy");

    expect(onSessionConfigured).toHaveBeenCalledOnce();
    expect(onSessionConfigured).toHaveBeenCalledWith(persistentSession);
    expect(onHistoryVisit).toHaveBeenCalledWith({ spaceId: HH_ID, url: "https://hh.ru/search/vacancy", title: "https://hh.ru/search/vacancy" });
    expect(host.spaceIdForWebContents(webContents as never)).toBe(HH_ID);
  });

  it("projects a sanitized main-frame failure and retries in the same Account Space", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    await host.selectSpace(HH_ID);
    const webContents = electron.views[0].webContents;
    const didFailLoad = webContents.on.mock.calls.find(([event]) => event === "did-fail-load")?.[1] as ((...args: unknown[]) => void) | undefined;

    didFailLoad?.({}, -105, "ERR_NAME_NOT_RESOLVED", "https://user:secret@hh.ru/private?token=hidden", true, 1, 1);

    expect(host.navigation()?.failure).toEqual({
      kind: "load-failed",
      retryable: true,
      errorCode: -105,
      errorDescription: "ERR_NAME_NOT_RESOLVED",
      origin: "https://hh.ru",
    });
    await host.navigate("retry");
    expect(webContents.reload).toHaveBeenCalledOnce();
    expect(host.navigation()?.failure).toBeUndefined();
  });

  it("closes a tab without deleting its saved account or local session", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const onChange = vi.fn();
    const host = new BrowserHost(browserWindow(), registry, onChange);
    await host.initialize();
    await host.selectSpace(HH_ID);
    const notificationsBeforeClose = onChange.mock.calls.length;

    await host.closeSpace(HH_ID);

    expect(host.openSpaceIds()).toEqual([]);
    expect(host.focus().selectedSpaceId).toBeNull();
    expect(host.spaces().map((space) => space.id)).toEqual([HH_ID]);
    expect((await registry.read()).runtimeBindings.hhSpaceId).toBe(HH_ID);
    expect(electron.clearData).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledTimes(notificationsBeforeClose + 1);
  });

  it("keeps multiple tabs inside one Account Space independent and reopens the closed URL", async () => {
    const persistentSession = allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    await host.selectSpace(HH_ID);
    const firstTab = host.tabs()[0];

    await host.manageTabs({ type: "new", spaceId: HH_ID, url: "https://hh.ru/vacancy/1" });

    const secondTab = host.tabs()[1];
    expect(host.tabs().map((tab) => tab.spaceId)).toEqual([HH_ID, HH_ID]);
    expect(host.selectedTabId()).toBe(secondTab.id);
    expect(host.navigation()?.url).toBe("https://hh.ru/vacancy/1");
    expect(electron.views[1].webContents.focus).toHaveBeenCalledOnce();
    expect(electron.views[0].webContents.stopFindInPage).toHaveBeenCalledWith("clearSelection");
    expect(electron.views.map((view) => (view.options as { webPreferences: { session: unknown } }).webPreferences.session)).toEqual([persistentSession, persistentSession]);

    await host.manageTabs({ type: "select", tabId: firstTab.id });
    expect(host.navigation()?.url).toBe("https://hh.ru/");
    expect(electron.views[1].webContents.stopFindInPage).toHaveBeenCalledWith("clearSelection");
    await host.manageTabs({ type: "close", tabId: secondTab.id });
    expect(host.tabs()).toHaveLength(1);
    expect(host.recentlyClosedTabs()).toBe(1);

    await host.manageTabs({ type: "reopen" });
    expect(host.tabs()).toHaveLength(2);
    expect(host.navigation()?.url).toBe("https://hh.ru/vacancy/1");
    expect(electron.views[2].webContents.focus).toHaveBeenCalledOnce();
  });

  it("keeps an already-open tab open when recreating its view fails", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    await host.selectSpace(HH_ID);
    electron.views[0].webContents.destroyed = true;
    electron.fromPartition.mockImplementation(() => { throw new Error("session_failed"); });

    await expect(host.selectSpace(HH_ID)).rejects.toThrow("session_failed");

    expect(host.openSpaceIds()).toEqual([HH_ID]);
  });

  it("selects the neighboring tab when the active tab closes", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [
        { id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW },
        { id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW },
      ],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: DEEPSEEK_ID },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    await host.selectSpace(HH_ID);
    await host.selectSpace(DEEPSEEK_ID);
    await host.selectSpace(HH_ID);

    await host.closeSpace(HH_ID);

    expect(host.focus().selectedSpaceId).toBe(DEEPSEEK_ID);
    expect(host.openSpaceIds()).toEqual([DEEPSEEK_ID]);
    expect(host.spaces()).toHaveLength(2);
  });

  it("keeps runtime-bound Account Spaces resident during LRU eviction", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [
        { id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW },
        { id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW },
        { id: HH_ALT_ID, kind: "hh", label: "HH 2", createdAt: NOW, lastUsedAt: NOW },
        { id: DEEPSEEK_ALT_ID, kind: "deepseek", label: "DeepSeek 2", createdAt: NOW, lastUsedAt: NOW },
      ],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: DEEPSEEK_ID },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    await host.selectSpace(HH_ID);
    await host.selectSpace(DEEPSEEK_ID);
    await host.selectSpace(HH_ALT_ID);
    await host.selectSpace(DEEPSEEK_ALT_ID);

    expect(new Set(host.residentSpaceIds())).toEqual(new Set([HH_ID, DEEPSEEK_ID, HH_ALT_ID, DEEPSEEK_ALT_ID]));
  });

  it("cancels an executing tab before destroying its resident view", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(HH_ID);

    const execution = host.runBridge("hh", null, hhBridgeEnvelope(electron.views[0].webContents.id), undefined, HH_ID);
    const closing = host.closeSpace(HH_ID);

    expect(host.openSpaceIds()).toEqual([]);
    expect(host.focus()).toMatchObject({ selectedSpaceId: null, executionSpaceId: HH_ID });
    expect(electron.views[0].webContents.destroyed).toBe(false);
    await expect(closing).resolves.toBeUndefined();
    await expect(execution).rejects.toThrow("page_agent_pause_session");
    expect(electron.views[0].webContents.destroyed).toBe(true);
    expect(electron.clearData).not.toHaveBeenCalled();
  });

  it("destroys a closed sibling tab while another tab in the same Account Space executes", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(HH_ID);
    const executingTab = host.tabs()[0];
    await host.manageTabs({ type: "new", spaceId: HH_ID, url: "https://hh.ru/vacancy/1" });
    const siblingTab = host.tabs()[1];
    await host.manageTabs({ type: "select", tabId: executingTab.id });

    const execution = host.runBridge("hh", null, hhBridgeEnvelope(electron.views[0].webContents.id), undefined, HH_ID);
    await host.manageTabs({ type: "close", tabId: siblingTab.id });

    expect(electron.views[1].webContents.destroyed).toBe(true);
    await completeLatestHhBridge(electron.views[0].webContents);
    await expect(execution).resolves.toMatchObject({ status: "succeeded" });
    expect(host.tabs().map((tab) => tab.id)).toEqual([executingTab.id]);
  });

  it("still refuses to delete an account while it is executing", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(HH_ID);

    const execution = host.runBridge("hh", null, hhBridgeEnvelope(electron.views[0].webContents.id), undefined, HH_ID);

    await expect(host.deleteSpace(HH_ID)).rejects.toThrow("browser_execution_busy");
    await completeLatestHhBridge(electron.views[0].webContents);
    await execution;
    expect(host.spaces()).toHaveLength(1);
    expect(electron.clearData).not.toHaveBeenCalled();
  });

  it("navigates to ordinary HTTP(S) URLs without crossing the selected Account Space session", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    await host.selectSpace(HH_ID);
    const loadURL = electron.views[0].webContents.loadURL;
    loadURL.mockClear();

    await host.navigateTo("https://accounts.example.com/oauth/authorize");
    await host.navigateTo("http://127.0.0.1:8484/oauth/callback");
    await expect(host.navigateTo("file:///etc/passwd")).rejects.toThrow("navigation_blocked");
    await expect(host.navigateTo("javascript:alert(1)")).rejects.toThrow("navigation_blocked");

    expect(loadURL).toHaveBeenCalledTimes(2);
    expect(loadURL).toHaveBeenNthCalledWith(1, "https://accounts.example.com/oauth/authorize");
    expect(loadURL).toHaveBeenNthCalledWith(2, "http://127.0.0.1:8484/oauth/callback");
  });

  it("captures the selected page without exposing filesystem access to the renderer", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    await host.selectSpace(HH_ID);

    await expect(host.captureSelectedPage()).resolves.toEqual(Buffer.from("png"));
  });

  it("fills credentials only for the selected Space and exact origin without submitting the form", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    await host.selectSpace(HH_ID);
    const webContents = electron.views[0].webContents;
    const context = host.selectedCredentialContext();
    const credential = { username: "candidate\";globalThis.pwned=true;//", password: "secret\\\"value" };

    await host.fillCredential(context, credential);

    expect(webContents.executeJavaScript).toHaveBeenCalledOnce();
    const script = webContents.executeJavaScript.mock.calls[0][0] as string;
    expect(script).toContain(JSON.stringify(context.origin));
    expect(script).toContain(JSON.stringify(credential.username));
    expect(script).toContain(JSON.stringify(credential.password));
    expect(script).not.toMatch(/\.submit\s*\(|requestSubmit\s*\(/u);

    await webContents.loadURL("https://accounts.example.com/login");
    webContents.executeJavaScript.mockClear();
    await expect(host.fillCredential(context, credential)).rejects.toThrow("credential_origin_changed");
    expect(webContents.executeJavaScript).not.toHaveBeenCalled();
  });

  it("opens OAuth popups in-app with the opener Session and hardened web preferences", async () => {
    const persistentSession = allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const window = browserWindow() as unknown as { contentView: { addChildView: ReturnType<typeof vi.fn> } };
    const host = new BrowserHost(window as never, registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(HH_ID);

    const view = electron.views[0];
    const openHandler = view.webContents.setWindowOpenHandler.mock.calls[0]?.[0];
    expect(view.options).toMatchObject({ webPreferences: { session: persistentSession } });
    expect(openHandler({ url: "https://accounts.example.com/oauth/authorize" })).toEqual({
      action: "allow",
      overrideBrowserWindowOptions: {
        webPreferences: {
          session: persistentSession,
          preload: "pageAgent.cjs",
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          webSecurity: true,
          allowRunningInsecureContent: false,
          devTools: false,
          safeDialogs: true,
          safeDialogsMessage: "Этот сайт пытается открыть ещё одно диалоговое окно.",
          spellcheck: true,
          backgroundThrottling: true,
        },
      },
    });
    expect(openHandler({ url: "file:///etc/passwd" })).toEqual({ action: "deny" });
    expect(openHandler({ url: "javascript:alert(1)" })).toEqual({ action: "deny" });

    const didCreateWindow = view.webContents.on.mock.calls.find(([event]) => event === "did-create-window")?.[1];
    const childWindow = electron.createBrowserWindow();
    didCreateWindow(childWindow);
    expect(childWindow.webContents.setWindowOpenHandler).toHaveBeenCalledOnce();

    host.dispose();
    expect(childWindow.destroy).toHaveBeenCalledOnce();
  });

  it("moves Google OAuth into a clean same-session window and closes it after DeepSeek is ready", async () => {
    const persistentSession = allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
    });
    const chromeCompatibility = createChromeCompatibilityProfile({
      defaultUserAgent: "Mozilla/5.0 Chrome/150.0.0.0 Safari/537.36",
      fullVersion: "150.0.7871.47",
      locale: "en-US",
      platform: "win32",
      arch: "x64",
    });
    const authenticationUserAgent = "Mozilla/5.0 nn-runtime/0.0.0 Chrome/150.0.7871.47 Safari/537.36";
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs", {
      authenticationPreloadPath: "authenticationPreload.cjs",
      chromeCompatibility,
      authenticationUserAgent,
    });
    await host.initialize();
    await host.selectSpace(DEEPSEEK_ID);

    const opener = electron.views[0].webContents;
    const guardNavigation = opener.on.mock.calls.find(([event]) => event === "will-navigate")?.[1];
    const prevented = vi.fn();
    const googleUrl = "https://accounts.google.com/o/oauth2/v2/auth?client_id=1";
    guardNavigation({ preventDefault: prevented }, googleUrl);

    const child = electron.browserWindows[0];
    expect(prevented).toHaveBeenCalledOnce();
    expect(child.options).toMatchObject({
      webPreferences: {
        session: persistentSession,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        devTools: false,
      },
    });
    expect((child.options as { webPreferences: { preload?: string } }).webPreferences.preload).toBe("authenticationPreload.cjs");
    expect(child.webContents.setUserAgent).toHaveBeenCalledWith(authenticationUserAgent);
    expect(child.webContents.debugger.attach).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(child.webContents.loadURL).toHaveBeenCalledWith(googleUrl));

    const beforeSendHeaders = persistentSession.webRequest.onBeforeSendHeaders.mock.calls[0]?.[1];
    const authHeaders = { "User-Agent": authenticationUserAgent, "Sec-CH-UA": '"Chromium";v="150"' };
    let result: { requestHeaders: Record<string, string> } | undefined;
    beforeSendHeaders({ webContentsId: child.webContents.id, requestHeaders: authHeaders }, (value: typeof result) => { result = value; });
    expect(result?.requestHeaders).toEqual(authHeaders);

    await child.webContents.loadURL("https://chat.deepseek.com/");
    const didFinishLoad = child.webContents.on.mock.calls.find(([event]) => event === "did-finish-load")?.[1];
    didFinishLoad();
    await vi.waitFor(() => expect(opener.reload).toHaveBeenCalledOnce());
    expect(child.close).toHaveBeenCalledOnce();
  });

  it("closes a Google OAuth popup only after the returned DeepSeek chat is ready", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    await host.selectSpace(DEEPSEEK_ID);
    const opener = electron.views[0].webContents;
    const didCreateWindow = opener.on.mock.calls.find(([event]) => event === "did-create-window")?.[1];
    const childWindow = electron.createBrowserWindow();
    childWindow.webContents.executeJavaScript.mockResolvedValue({ composerReady: true, composerVisible: true, loginGate: false, generationInProgress: false } as never);

    didCreateWindow(childWindow, { url: "about:blank" });
    const didNavigate = childWindow.webContents.on.mock.calls.filter(([event]) => event === "did-navigate").at(-1)?.[1];
    didNavigate({}, "https://accounts.google.com/o/oauth2/v2/auth");
    await childWindow.webContents.loadURL("https://chat.deepseek.com/");
    const didFinishLoad = childWindow.webContents.on.mock.calls.find(([event]) => event === "did-finish-load")?.[1];
    didFinishLoad();

    await vi.waitFor(() => expect(opener.reload).toHaveBeenCalledOnce());
    expect(childWindow.close).toHaveBeenCalledOnce();
  });

  it("keeps a DeepSeek OAuth callback open while it is still on the sign-in document", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    await host.selectSpace(DEEPSEEK_ID);
    const opener = electron.views[0].webContents;
    const didCreateWindow = opener.on.mock.calls.find(([event]) => event === "did-create-window")?.[1];
    const childWindow = electron.createBrowserWindow();
    childWindow.webContents.executeJavaScript.mockResolvedValue({ composerReady: false, composerVisible: false, loginGate: true, generationInProgress: false } as never);

    didCreateWindow(childWindow, { url: "about:blank" });
    const didNavigate = childWindow.webContents.on.mock.calls.filter(([event]) => event === "did-navigate").at(-1)?.[1];
    didNavigate({}, "https://accounts.google.com/o/oauth2/v2/auth");
    await childWindow.webContents.loadURL("https://chat.deepseek.com/sign_in?code=redacted");
    const didFinishLoad = childWindow.webContents.on.mock.calls.find(([event]) => event === "did-finish-load")?.[1];
    didFinishLoad();
    await Promise.resolve();

    expect(opener.reload).not.toHaveBeenCalled();
    expect(childWindow.close).not.toHaveBeenCalled();
    childWindow.destroy();
    host.dispose();
  });

  it("destroys OAuth children before clearing a deleted Account Space session", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn());
    await host.initialize();
    await host.selectSpace(HH_ID);
    const didCreateWindow = electron.views[0].webContents.on.mock.calls.find(([event]) => event === "did-create-window")?.[1];
    const childWindow = electron.createBrowserWindow();
    didCreateWindow(childWindow);

    await host.deleteSpace(HH_ID);

    expect(childWindow.destroy).toHaveBeenCalledOnce();
    expect(childWindow.destroy.mock.invocationCallOrder[0]).toBeLessThan(electron.clearData.mock.invocationCallOrder[0]);
  });

  it("blocks page navigation while that account is executing", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(HH_ID);

    const reloadExecution = host.runBridge("hh", null, hhBridgeEnvelope(electron.views[0].webContents.id), undefined, HH_ID);

    await expect(host.navigate("reload")).rejects.toThrow("browser_execution_busy");
    await completeLatestHhBridge(electron.views[0].webContents);
    await reloadExecution;

    const tabReloadExecution = host.runBridge("hh", null, hhBridgeEnvelope(electron.views[0].webContents.id), undefined, HH_ID);
    await expect(host.manageTabs({ type: "reload", tabId: host.tabs()[0].id })).rejects.toThrow("browser_execution_busy");
    expect(electron.views[0].webContents.reload).not.toHaveBeenCalled();
    await completeLatestHhBridge(electron.views[0].webContents);
    await tabReloadExecution;

    const addressExecution = host.runBridge("hh", null, hhBridgeEnvelope(electron.views[0].webContents.id), undefined, HH_ID);
    await expect(host.navigateTo("https://hh.ru/search/vacancy")).rejects.toThrow("browser_execution_busy");
    await completeLatestHhBridge(electron.views[0].webContents);
    await addressExecution;
  });

  it("clears a deleted Space from runtime bindings and persisted state", async () => {
    electron.fromPartition.mockReturnValue({ clearData: electron.clearData });
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registryPath = join(root, "account-spaces.v1.json");
    const registry = new AccountSpaceRegistry(registryPath);
    const document: AccountSpaceRegistryDocument = {
      schemaVersion: 1,
      spaces: [
        { id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW },
        { id: HH_ALT_ID, kind: "hh", label: "HH 2", createdAt: NOW, lastUsedAt: NOW },
        { id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW },
      ],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: DEEPSEEK_ID },
    };
    await registry.write(document);
    const host = new BrowserHost({} as never, registry, vi.fn());
    await host.initialize();

    await host.deleteSpace(HH_ID);

    expect(host.focus()).toMatchObject({ hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID });
    expect(host.spaces().map((space) => space.id)).toEqual([HH_ALT_ID, DEEPSEEK_ID]);
    expect((await registry.read()).runtimeBindings).toEqual({ hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID });
    expect(electron.clearData).toHaveBeenCalledOnce();

    host.dispose();
    const reloadedHost = new BrowserHost({} as never, registry, vi.fn());
    await reloadedHost.initialize();
    expect(reloadedHost.focus().hhSpaceId).toBeNull();
    reloadedHost.dispose();

    await unlink(registryPath);
    expect((await registry.read()).spaces.map((space) => space.id)).toEqual([HH_ALT_ID, DEEPSEEK_ID]);
  });

  it("cancels a page-agent job when the main-process deadline expires", async () => {
    vi.useFakeTimers();
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(HH_ID);
    const webContents = electron.views[0].webContents;
    const operation = host.runBridge("hh", null, hhBridgeEnvelope(webContents.id, 1_000));
    const outcome = operation.then(() => null, (error: Error) => error);
    await Promise.resolve();

    expect(webContents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object));
    await vi.advanceTimersByTimeAsync(6_000);

    expect((await outcome)?.message).toBe("page_agent_timeout");
    const cancellation = webContents.send.mock.calls.find(([channel]) => channel === PAGE_AGENT_IPC.cancel)?.[1];
    expect(parsePageAgentCancellationRequest(cancellation)).toMatchObject({
      target: "hh",
      bridgeJobId: "bridge_hh_collect_1",
      cancellationReason: "page_agent_timeout",
    });
    host.dispose();
  });

  it("refuses a non-HTTPS target before dispatching a privileged page-agent job", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(HH_ID);
    const webContents = electron.views[0].webContents;

    await expect(host.runBridge("hh", "http://hh.ru/search/vacancy", hhBridgeEnvelope(webContents.id))).rejects.toThrow("runtime_target_blocked");
    expect(webContents.send).not.toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.anything());
    host.dispose();
  });

  it("refuses a privileged page-agent job after its allowed target redirects elsewhere", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(HH_ID);
    const webContents = electron.views[0].webContents;

    const operation = host.runBridge("hh", "https://hh.ru/search/vacancy", hhBridgeEnvelope(webContents.id, 250));
    await Promise.resolve();
    const runtimeContents = electron.views[1].webContents;
    vi.spyOn(runtimeContents, "getURL").mockReturnValue("https://accounts.example.com/interstitial");

    await expect(operation).rejects.toThrow("runtime_target_not_open");
    expect(webContents.send).not.toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.anything());
    expect(runtimeContents.destroyed).toBe(true);
    host.dispose();
  });

  it("waits for a replacement HH document before dispatching a privileged page-agent job", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(HH_ID);
    const visibleContents = electron.views[0].webContents;
    const targetUrl = "https://hh.ru/vacancy/123608789";

    const operation = host.runBridge("hh", targetUrl, hhBridgeEnvelope(visibleContents.id, 1_000));
    await Promise.resolve();
    const runtimeContents = electron.views[1].webContents;
    vi.spyOn(runtimeContents, "getURL").mockReturnValueOnce("about:blank").mockReturnValue(targetUrl);
    await vi.waitFor(() => expect(runtimeContents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    const request = parsePageAgentRequest(runtimeContents.send.mock.calls.find(([channel]) => channel === PAGE_AGENT_IPC.request)?.[1]);
    const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
    responseListener({ sender: runtimeContents }, createPageAgentSuccessResponse("hh", {
      bridgeJobId: request.envelope.bridgeJobId,
      sessionId: request.envelope.sessionId,
      correlationId: request.envelope.correlationId,
      commandId: request.envelope.commandId,
      target: "hh",
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: request.envelope.timeoutMs,
      attempt: request.envelope.attempt,
      frameMetadata: request.envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {},
    }));

    await expect(operation).resolves.toMatchObject({ status: "succeeded" });
    host.dispose();
  });

  it("runs a different runtime target in a temporary background tab without replacing the user page", async () => {
    const persistentSession = allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(HH_ID);
    const visibleContents = electron.views[0].webContents;
    await visibleContents.loadURL("https://hh.ru/search/vacancy?text=typescript");
    visibleContents.loadURL.mockClear();

    const operation = host.runBridge("hh", "https://hh.ru/applicant/resumes", hhBridgeEnvelope(visibleContents.id));
    await vi.waitFor(() => expect(electron.views).toHaveLength(2));
    const runtimeContents = electron.views[1].webContents;
    expect(electron.views[1].options).toMatchObject({ webPreferences: { session: persistentSession, preload: "pageAgent.cjs" } });
    expect(electron.views[1].setBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 1440, height: 900 });
    await vi.waitFor(() => expect(runtimeContents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    const request = parsePageAgentRequest(runtimeContents.send.mock.calls.find(([channel]) => channel === PAGE_AGENT_IPC.request)?.[1]);
    const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
    responseListener({ sender: runtimeContents }, createPageAgentSuccessResponse("hh", {
      bridgeJobId: request.envelope.bridgeJobId,
      sessionId: request.envelope.sessionId,
      correlationId: request.envelope.correlationId,
      commandId: request.envelope.commandId,
      target: "hh",
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: request.envelope.timeoutMs,
      attempt: request.envelope.attempt,
      frameMetadata: request.envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {},
    }));

    await expect(operation).resolves.toMatchObject({ status: "succeeded" });
    expect(request.envelope.tabId).toBe(runtimeContents.id);
    expect(visibleContents.getURL()).toBe("https://hh.ru/search/vacancy?text=typescript");
    expect(visibleContents.loadURL).not.toHaveBeenCalled();
    expect(runtimeContents.destroyed).toBe(true);
    host.dispose();
  });

  it("acquires the execution lane before opening a runtime target as a visible tab", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(HH_ID);
    const userContents = electron.views[0].webContents;
    await userContents.loadURL("https://hh.ru/search/vacancy?text=typescript");
    const envelope = hhBridgeEnvelope(0);

    const operation = host.runVisibleBridge("hh", "https://hh.ru/applicant/resumes", envelope, HH_ID, "hh");
    await vi.waitFor(() => expect(electron.views).toHaveLength(2));
    const runtimeContents = electron.views[1].webContents;
    await vi.waitFor(() => expect(runtimeContents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    const request = parsePageAgentRequest(runtimeContents.send.mock.calls.find(([channel]) => channel === PAGE_AGENT_IPC.request)?.[1]);
    const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
    responseListener({ sender: runtimeContents }, createPageAgentSuccessResponse("hh", {
      bridgeJobId: request.envelope.bridgeJobId,
      sessionId: request.envelope.sessionId,
      correlationId: request.envelope.correlationId,
      commandId: request.envelope.commandId,
      target: "hh",
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: request.envelope.timeoutMs,
      attempt: request.envelope.attempt,
      frameMetadata: request.envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {},
    }));

    await expect(operation).resolves.toMatchObject({ status: "succeeded" });
    expect(host.tabs()).toHaveLength(2);
    expect(host.tabs().find((tab) => tab.id === host.selectedTabId())?.url).toContain("/applicant/resumes");
    expect(userContents.getURL()).toContain("/search/vacancy");
    expect(runtimeContents.destroyed).toBe(false);
    host.dispose();
  });

  it("exposes the exact visible tab executing a Candidate CRM work item", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({ schemaVersion: 1, spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }], runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null } });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    const envelope = hhBridgeEnvelope(0);
    envelope.sessionId = "candidate_crm_autopilot";
    envelope.correlationId = "questionnaire_0123456789abcdef01234567";
    envelope.cancellation = { cancellationKey: envelope.correlationId };
    envelope.diagnostics = { target: "hh", purpose: "candidate_crm_autopilot" };
    envelope.payload = { ...envelope.payload, sessionId: envelope.sessionId, correlationId: envelope.correlationId };

    const operation = host.runVisibleBridge("hh", "https://hh.ru/applicant/resumes", envelope, HH_ID, "hh");
    await vi.waitFor(() => expect(host.execution()).toMatchObject({
      spaceId: HH_ID,
      target: "hh",
      workItemId: envelope.correlationId,
      sessionId: "candidate_crm_autopilot",
      commandId: envelope.commandId,
    }));
    const activity = host.execution();
    expect(activity?.tabId).toBe(host.selectedTabId());
    expect(host.tabs().find((tab) => tab.id === activity?.tabId)?.url).toContain("/applicant/resumes");

    const runtimeContents = electron.views[0].webContents;
    await vi.waitFor(() => expect(runtimeContents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    const request = parsePageAgentRequest(runtimeContents.send.mock.calls.find(([channel]) => channel === PAGE_AGENT_IPC.request)?.[1]);
    const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
    responseListener({ sender: runtimeContents }, createPageAgentSuccessResponse("hh", {
      bridgeJobId: request.envelope.bridgeJobId,
      sessionId: request.envelope.sessionId,
      correlationId: request.envelope.correlationId,
      commandId: request.envelope.commandId,
      target: "hh",
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: request.envelope.timeoutMs,
      attempt: request.envelope.attempt,
      frameMetadata: request.envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {},
    }));

    await expect(operation).resolves.toMatchObject({ status: "succeeded" });
    expect(host.execution()).toBeNull();
    host.dispose();
  });

  it("reuses only its named visible work tab and can detach a human handoff", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({ schemaVersion: 1, spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }], runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null } });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(HH_ID);
    const userContents = electron.views[0].webContents;
    await userContents.loadURL("https://hh.ru/search/vacancy?text=typescript");

    const finish = async (operation: Promise<unknown>, contents: typeof userContents) => {
      await vi.waitFor(() => expect(contents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
      const request = parsePageAgentRequest([...contents.send.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.request)?.[1]);
      const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
      responseListener({ sender: contents }, createPageAgentSuccessResponse("hh", {
        bridgeJobId: request.envelope.bridgeJobId, sessionId: request.envelope.sessionId, correlationId: request.envelope.correlationId,
        commandId: request.envelope.commandId, target: "hh", status: "succeeded", startedAt: NOW, finishedAt: NOW,
        timeoutMs: request.envelope.timeoutMs, attempt: request.envelope.attempt, frameMetadata: request.envelope.frameMetadata, evidenceRefs: [], diagnostics: {},
      }));
      await operation;
    };

    const first = host.runVisibleBridge("hh", "https://hh.ru/applicant/resumes", hhBridgeEnvelope(0), HH_ID, "hh", "candidate-crm-hh");
    await vi.waitFor(() => expect(electron.views).toHaveLength(2));
    await vi.waitFor(() => expect(electron.views.some((view) => view.webContents.send.mock.calls.some(([channel]) => channel === PAGE_AGENT_IPC.request))).toBe(true));
    const workContents = electron.views.find((view) => view.webContents.send.mock.calls.some(([channel]) => channel === PAGE_AGENT_IPC.request))!.webContents;
    await finish(first, workContents);

    workContents.send.mockClear();
    const second = host.runVisibleBridge("hh", "https://hh.ru/applicant/negotiations", hhBridgeEnvelope(0), HH_ID, "hh", "candidate-crm-hh");
    await finish(second, workContents);
    expect(electron.views).toHaveLength(2);
    expect(workContents.getURL()).toContain("/applicant/negotiations");
    expect(userContents.getURL()).toContain("/search/vacancy");

    await host.manageTabs({ type: "select", tabId: host.tabs().find((tab) => tab.url.includes("/search/vacancy"))!.id });
    await host.manageTabs({ type: "select-contents", webContentsId: workContents.id });
    expect(host.tabs().find((tab) => tab.id === host.selectedTabId())?.url).toContain("/applicant/negotiations");

    host.detachVisibleWorkSlot(workContents.id);
    const third = host.runVisibleBridge("hh", "https://hh.ru/applicant/profile/me", hhBridgeEnvelope(0), HH_ID, "hh", "candidate-crm-hh");
    await vi.waitFor(() => expect(electron.views).toHaveLength(3));
    await finish(third, electron.views[2].webContents);
    expect(workContents.getURL()).toContain("/applicant/negotiations");
    host.dispose();
  });

  it("does not switch or open a visible tab when another execution already owns the lane", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({ schemaVersion: 1, spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }], runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null } });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(HH_ID);
    const contents = electron.views[0].webContents;
    const first = host.runBridge("hh", null, hhBridgeEnvelope(contents.id));
    await vi.waitFor(() => expect(contents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    const before = host.selectedTabId();

    await expect(host.runVisibleBridge("hh", "https://hh.ru/applicant/resumes", hhBridgeEnvelope(0), HH_ID, "hh")).rejects.toThrow("browser_execution_busy");

    expect(electron.views).toHaveLength(1);
    expect(host.selectedTabId()).toBe(before);
    const request = parsePageAgentRequest(contents.send.mock.calls.find(([channel]) => channel === PAGE_AGENT_IPC.request)?.[1]);
    const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
    responseListener({ sender: contents }, createPageAgentSuccessResponse("hh", {
      bridgeJobId: request.envelope.bridgeJobId, sessionId: request.envelope.sessionId, correlationId: request.envelope.correlationId,
      commandId: request.envelope.commandId, target: "hh", status: "succeeded", startedAt: NOW, finishedAt: NOW,
      timeoutMs: request.envelope.timeoutMs, attempt: request.envelope.attempt, frameMetadata: request.envelope.frameMetadata, evidenceRefs: [], diagnostics: {},
    }));
    await first;
    host.dispose();
  });

  it("treats closing a visible runtime tab as cancellation instead of continuing hidden", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({ schemaVersion: 1, spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }], runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null } });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(HH_ID);

    const operation = host.runVisibleBridge("hh", "https://hh.ru/applicant/resumes", hhBridgeEnvelope(0), HH_ID, "hh");
    await vi.waitFor(() => expect(electron.views).toHaveLength(2));
    const runtimeContents = electron.views[1].webContents;
    await vi.waitFor(() => expect(runtimeContents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    const runtimeTab = host.tabs().find((tab) => tab.id === host.selectedTabId())!;

    const rejected = expect(operation).rejects.toThrow("page_agent_pause_session");
    await host.manageTabs({ type: "close", tabId: runtimeTab.id });

    await rejected;
    expect(host.tabs()).toHaveLength(1);
    expect(runtimeContents.destroyed).toBe(true);
    host.dispose();
  });

  it("runs a normalized current HH search target in the already-open user tab", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(HH_ID);
    const visibleContents = electron.views[0].webContents;
    await visibleContents.loadURL("https://hh.ru/search/vacancy?text=typescript&hhtmFrom=vacancy_autosearch_list");

    const envelope = hhBridgeEnvelope(visibleContents.id);
    envelope.payload.url = "https://hh.ru/search/vacancy?text=typescript";
    const operation = host.runBridge("hh", envelope.payload.url, envelope);
    await vi.waitFor(() => expect(visibleContents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    const request = parsePageAgentRequest(visibleContents.send.mock.calls.find(([channel]) => channel === PAGE_AGENT_IPC.request)?.[1]);
    const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
    responseListener({ sender: visibleContents }, createPageAgentSuccessResponse("hh", {
      bridgeJobId: request.envelope.bridgeJobId,
      sessionId: request.envelope.sessionId,
      correlationId: request.envelope.correlationId,
      commandId: request.envelope.commandId,
      target: "hh",
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: request.envelope.timeoutMs,
      attempt: request.envelope.attempt,
      frameMetadata: request.envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {},
    }));

    await expect(operation).resolves.toMatchObject({ status: "succeeded" });
    expect(electron.views).toHaveLength(1);
    expect(request.envelope.tabId).toBe(visibleContents.id);
    expect(visibleContents.getURL()).toContain("hhtmFrom=vacancy_autosearch_list");
    host.dispose();
  });

  it("keeps the strict HH response payload free of DeepSeek-only timeout fields", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(HH_ID);
    const visibleContents = electron.views[0].webContents;
    const responseUrl = "https://hh.ru/applicant/vacancy_response?vacancyId=42";
    await visibleContents.loadURL(responseUrl);

    const envelope = hhExecuteResponseEnvelope(visibleContents.id, responseUrl);
    const operation = host.runBridge("hh", responseUrl, envelope, "hh-response:session_1:42");
    await vi.waitFor(() => expect(electron.views).toHaveLength(2));
    const runtimeContents = electron.views[1].webContents;
    await vi.waitFor(() => expect(runtimeContents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    const request = parsePageAgentRequest(runtimeContents.send.mock.calls.find(([channel]) => channel === PAGE_AGENT_IPC.request)?.[1]);
    expect(Object.hasOwn(request.envelope.payload, "timeoutMs")).toBe(false);
    const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
    responseListener({ sender: runtimeContents }, createPageAgentSuccessResponse("hh", {
      bridgeJobId: request.envelope.bridgeJobId,
      sessionId: request.envelope.sessionId,
      correlationId: request.envelope.correlationId,
      commandId: request.envelope.commandId,
      target: "hh",
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: request.envelope.timeoutMs,
      attempt: request.envelope.attempt,
      frameMetadata: request.envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {},
    }));

    await expect(operation).resolves.toMatchObject({ status: "succeeded" });
    host.dispose();
  });

  it("reuses one unattached owned runtime page when later commands retain the visible tab id", async () => {
    allowPersistentSession();
    const identity = { userType: "applicant", cryptedUserId: "f".repeat(64), hhid: "60006" };
    electron.setHhCanonicalProbeResult({ challenge: false, loginGate: false, identity });
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();

    const run = async (bridgeJobId: string, targetUrl: string | null, tabId: number) => {
      const original = hhBridgeEnvelope(tabId);
      const envelope = { ...original, bridgeJobId, payload: { ...original.payload, operationId: bridgeJobId } };
      const operation = host.runBridge("hh", targetUrl, envelope, "hh-response:session_1:42");
      await vi.waitFor(() => expect(electron.views[0]?.webContents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
      const runtimeContents = electron.views[0].webContents;
      const request = parsePageAgentRequest(runtimeContents.send.mock.calls.filter(([channel]) => channel === PAGE_AGENT_IPC.request).at(-1)?.[1]);
      const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
      responseListener({ sender: runtimeContents }, createPageAgentSuccessResponse("hh", {
        bridgeJobId: request.envelope.bridgeJobId,
        sessionId: request.envelope.sessionId,
        correlationId: request.envelope.correlationId,
        commandId: request.envelope.commandId,
        target: "hh",
        status: "succeeded",
        startedAt: NOW,
        finishedAt: NOW,
        timeoutMs: request.envelope.timeoutMs,
        attempt: request.envelope.attempt,
        frameMetadata: request.envelope.frameMetadata,
        evidenceRefs: [],
        diagnostics: {},
      }));
      await operation;
      return runtimeContents;
    };

    const visibleBindingTabId = 777;
    const first = await run("bridge_owned_1", "https://hh.ru/vacancy/42", visibleBindingTabId);
    expect(first.destroyed).toBe(false);
    first.send.mockClear();
    const second = await run("bridge_owned_2", null, visibleBindingTabId);

    expect(second).toBe(first);
    expect(electron.views).toHaveLength(1);
    expect(electron.views[0].setBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 1440, height: 900 });
    expect(host.tabs()).toHaveLength(0);
    await first.loadURL("https://hh.ru/vacancy/42?responsesCount=1&hhtmFrom=vacancy_response");
    const loadCount = first.loadURL.mock.calls.length;
    first.send.mockClear();
    const third = await run("bridge_owned_3", "https://hh.ru/vacancy/42", first.id);
    expect(third).toBe(first);
    expect(first.loadURL).toHaveBeenCalledTimes(loadCount);
    first.send.mockClear();
    await run("bridge_owned_4", "https://hh.ru/vacancy/43", first.id);
    expect(first.loadURL).toHaveBeenCalledTimes(loadCount + 1);
    await first.loadURL("https://hh.ru/vacancy/42?responsesCount=1&hhtmFrom=vacancy_response");
    const responseFormLoadCount = first.loadURL.mock.calls.length;
    first.send.mockClear();
    await run("bridge_owned_5", "https://hh.ru/applicant/vacancy_response?vacancyId=42", first.id);
    expect(first.loadURL).toHaveBeenCalledTimes(responseFormLoadCount + 1);
    await expect(host.hhSubjectKey(HH_ID)).resolves.toBe(hhSubjectKeyFromProviderIdentity(identity));
    expect(electron.views).toHaveLength(1);
    host.releaseBridgeOwner("hh", "hh-response:session_1:42");
    expect(first.destroyed).toBe(true);
    host.dispose();
  });

  it("destroys a completed owned runtime page when its session is paused", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    const envelope = hhBridgeEnvelope(0);
    const operation = host.runBridge("hh", "https://hh.ru/vacancy/42", envelope, "hh-response:session_1:42");
    await vi.waitFor(() => expect(electron.views[0]?.webContents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    const runtimeContents = electron.views[0]!.webContents;
    const request = parsePageAgentRequest(runtimeContents.send.mock.calls.find(([channel]) => channel === PAGE_AGENT_IPC.request)?.[1]);
    const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
    responseListener({ sender: runtimeContents }, createPageAgentSuccessResponse("hh", {
      bridgeJobId: request.envelope.bridgeJobId,
      sessionId: request.envelope.sessionId,
      correlationId: request.envelope.correlationId,
      commandId: request.envelope.commandId,
      target: "hh",
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: request.envelope.timeoutMs,
      attempt: request.envelope.attempt,
      frameMetadata: request.envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {},
    }));
    await operation;
    expect(runtimeContents.destroyed).toBe(false);
    expect(electron.baseWindows[0]?.destroyed).toBe(false);
    const runtimeView = electron.views[0]!;
    const runtimeWindow = electron.baseWindows[0]!;
    const destroyWindow = runtimeWindow.destroy;
    runtimeWindow.destroy = vi.fn(() => {
      (runtimeView as { webContents?: typeof runtimeContents }).webContents = undefined;
      destroyWindow();
    });

    await host.cancelPageAgentJobs({ sessionId: "session_1", controlEpoch: 2, reason: "pause_session" });

    expect(runtimeContents.destroyed).toBe(true);
    expect(electron.baseWindows[0]?.destroyed).toBe(true);
    host.dispose();
  });

  it("keeps a hidden worker alive while the user browses another tab in the same Space", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({ schemaVersion: 1, spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW }], runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID } });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    const operation = host.runBridge("deepseek", "https://chat.deepseek.com/", deepSeekBridgeEnvelope(0), "candidate-crm-ai:digest-focus", DEEPSEEK_ID, "deepseek");
    await vi.waitFor(() => expect(electron.views[0]?.webContents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    const hiddenContents = electron.views[0]!.webContents;
    const request = parsePageAgentRequest(hiddenContents.send.mock.calls.find(([channel]) => channel === PAGE_AGENT_IPC.request)?.[1]);
    const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];

    await expect(host.inspectAccountSpaces()).resolves.toEqual([expect.objectContaining({ spaceId: DEEPSEEK_ID, status: "busy" })]);
    expect(electron.views).toHaveLength(1);

    await host.selectSpace(DEEPSEEK_ID);

    expect(hiddenContents.destroyed).toBe(false);
    await expect(host.navigateTo("https://chat.deepseek.com/a/chat/s/manual-browsing")).resolves.toBeUndefined();
    responseListener({ sender: hiddenContents }, createPageAgentSuccessResponse("deepseek", {
      bridgeJobId: request.envelope.bridgeJobId,
      sessionId: request.envelope.sessionId,
      correlationId: request.envelope.correlationId,
      commandId: request.envelope.commandId,
      target: "deepseek",
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: request.envelope.timeoutMs,
      attempt: request.envelope.attempt,
      frameMetadata: request.envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {},
    }));
    await expect(operation).resolves.toMatchObject({ status: "succeeded" });
    expect(hiddenContents.destroyed).toBe(false);
    expect(electron.baseWindows[0]!.destroyed).toBe(false);
    expect(host.tabs()).toHaveLength(1);
    host.releaseBridgeOwner("deepseek", "candidate-crm-ai:digest-focus", DEEPSEEK_ID);
    host.dispose();
  });

  it("terminates an unresponsive hidden worker instead of waiting for its outer timeout", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({ schemaVersion: 1, spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW }], runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID } });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    const operation = host.runBridge("deepseek", "https://chat.deepseek.com/", deepSeekBridgeEnvelope(0), "candidate-crm-ai:digest-hung", DEEPSEEK_ID, "deepseek", true);
    await vi.waitFor(() => expect(electron.views[0]?.webContents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    const hiddenContents = electron.views[0]!.webContents;
    const unresponsive = hiddenContents.on.mock.calls.find(([event]) => event === "unresponsive")?.[1] as (() => void) | undefined;

    expect(unresponsive).toBeTypeOf("function");
    unresponsive?.();

    await expect(operation).rejects.toThrow("page_agent_renderer_unresponsive");
    expect(hiddenContents.destroyed).toBe(true);
    expect(electron.baseWindows[0]!.destroyed).toBe(true);
    host.dispose();
  });

  it("keeps a passive owned worker outside the visible execution lane and denies popups and permissions", async () => {
    const persistentSession = allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    const envelope = hhBridgeEnvelope(0);
    const operation = host.runBridge("hh", "https://hh.ru/applicant/negotiations", envelope, "candidate-crm-v1", HH_ID, "hh", true);
    await vi.waitFor(() => expect(electron.views[0]?.webContents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    const runtimeContents = electron.views[0]!.webContents;

    expect(host.focus().executionSpaceId).toBeNull();
    expect(host.tabs()).toHaveLength(0);
    expect(electron.views[0]!.options).toMatchObject({ webPreferences: { disableDialogs: true } });
    expect(runtimeContents.setAudioMuted).toHaveBeenCalledWith(true);
    expect(runtimeContents.setBackgroundThrottling).toHaveBeenCalledWith(false);
    expect(electron.baseWindows[0]!.options).toMatchObject({
      x: 1919,
      y: 1079,
      show: false,
      opacity: 0.01,
      title: "NN Background Worker",
      backgroundColor: "#201e24",
    });
    expect(electron.baseWindows[0]!.setOpacity).toHaveBeenCalledWith(0.01);
    expect(electron.baseWindows[0]!.setAlwaysOnTop).toHaveBeenCalledWith(true);
    expect(electron.baseWindows[0]!.showInactive).toHaveBeenCalledOnce();
    const popupHandler = runtimeContents.setWindowOpenHandler.mock.calls.at(-1)?.[0] as ((details: { url: string }) => unknown) | undefined;
    expect(popupHandler?.({ url: "https://hh.ru/chat/1" })).toEqual({ action: "deny" });
    const permissionHandler = persistentSession.setPermissionRequestHandler.mock.calls[0]?.[0] as ((contents: unknown, permission: string, callback: (allowed: boolean) => void, details: unknown) => void) | undefined;
    const permissionResult = vi.fn();
    permissionHandler?.(runtimeContents, "media", permissionResult, { requestingUrl: "https://hh.ru/", mediaTypes: ["video"], isMainFrame: true });
    expect(permissionResult).toHaveBeenCalledWith(false);
    expect(electron.showMessageBox).not.toHaveBeenCalled();

    const request = parsePageAgentRequest(runtimeContents.send.mock.calls.find(([channel]) => channel === PAGE_AGENT_IPC.request)?.[1]);
    const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
    responseListener({ sender: runtimeContents }, createPageAgentSuccessResponse("hh", {
      bridgeJobId: request.envelope.bridgeJobId,
      sessionId: request.envelope.sessionId,
      correlationId: request.envelope.correlationId,
      commandId: request.envelope.commandId,
      target: "hh",
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: request.envelope.timeoutMs,
      attempt: request.envelope.attempt,
      frameMetadata: request.envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {},
    }));
    await expect(operation).resolves.toMatchObject({ status: "succeeded" });
    electron.baseWindows[0]!.destroy();
    expect(runtimeContents.destroyed).toBe(true);
    host.releaseBridgeOwner("hh", "candidate-crm-v1", HH_ID);
    host.dispose();
  });

  it("rejects a passive bridge without an explicit owner before opening any page", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({ schemaVersion: 1, spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }], runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null } });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();

    await expect(host.runBridge("hh", "https://hh.ru/applicant/negotiations", hhBridgeEnvelope(0), undefined, HH_ID, "hh", true))
      .rejects.toThrow("runtime_passive_owner_required");
    expect(electron.views).toHaveLength(0);
    expect(electron.baseWindows).toHaveLength(0);
    host.dispose();
  });

  it("fails closed before showing a virtual worker when transparent hosting is unavailable", async () => {
    allowPersistentSession();
    electron.setOpacitySupported(false);
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({ schemaVersion: 1, spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }], runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null } });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();

    await expect(host.runBridge("hh", "https://hh.ru/applicant/negotiations", hhBridgeEnvelope(0), "candidate-crm-v1", HH_ID, "hh", true))
      .rejects.toThrow("browser_virtual_page_transparency_unavailable");
    expect(electron.baseWindows).toHaveLength(1);
    expect(electron.baseWindows[0]!.showInactive).not.toHaveBeenCalled();
    expect(electron.baseWindows[0]!.destroyed).toBe(true);
    expect(electron.views[0]!.webContents.destroyed).toBe(true);
    host.dispose();
  });

  it("does not clear visible execution activity when a concurrent passive bridge finishes", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({ schemaVersion: 1, spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }], runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null } });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();

    const visibleEnvelope = hhBridgeEnvelope(0);
    const passiveEnvelope = {
      ...hhBridgeEnvelope(0),
      bridgeJobId: "bridge_hh_passive_2",
      correlationId: "correlation_passive_2",
      cancellation: { cancellationKey: "op_hh_passive_2" },
      payload: {
        ...hhBridgeEnvelope(0).payload,
        operationId: "op_hh_passive_2",
        correlationId: "correlation_passive_2",
      },
    };
    const visible = host.runVisibleBridge("hh", "https://hh.ru/search/vacancy", visibleEnvelope, HH_ID, "hh", "candidate-crm-hh");
    await vi.waitFor(() => expect(electron.views[0]?.webContents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    const passive = host.runBridge("hh", "https://hh.ru/applicant/negotiations", passiveEnvelope, "candidate-crm-v1", HH_ID, "hh", true);
    await vi.waitFor(() => expect(electron.views[1]?.webContents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    expect(host.execution()).not.toBeNull();

    const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
    const passiveRequest = parsePageAgentRequest(electron.views[1]!.webContents.send.mock.calls.find(([channel]) => channel === PAGE_AGENT_IPC.request)?.[1]);
    responseListener({ sender: electron.views[1]!.webContents }, createPageAgentSuccessResponse("hh", {
      bridgeJobId: passiveRequest.envelope.bridgeJobId,
      sessionId: passiveRequest.envelope.sessionId,
      correlationId: passiveRequest.envelope.correlationId,
      commandId: passiveRequest.envelope.commandId,
      target: "hh",
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: passiveRequest.envelope.timeoutMs,
      attempt: passiveRequest.envelope.attempt,
      frameMetadata: passiveRequest.envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {},
    }));
    await passive;
    expect(host.execution()).not.toBeNull();

    const visibleRequest = parsePageAgentRequest(electron.views[0]!.webContents.send.mock.calls.find(([channel]) => channel === PAGE_AGENT_IPC.request)?.[1]);
    responseListener({ sender: electron.views[0]!.webContents }, createPageAgentSuccessResponse("hh", {
      bridgeJobId: visibleRequest.envelope.bridgeJobId,
      sessionId: visibleRequest.envelope.sessionId,
      correlationId: visibleRequest.envelope.correlationId,
      commandId: visibleRequest.envelope.commandId,
      target: "hh",
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: visibleRequest.envelope.timeoutMs,
      attempt: visibleRequest.envelope.attempt,
      frameMetadata: visibleRequest.envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {},
    }));
    await visible;
    expect(host.execution()).toBeNull();
    host.releaseBridgeOwner("hh", "candidate-crm-v1", HH_ID);
    host.dispose();
  });

  it("cancels only the requests the ad blocker claims, and never those of automation views", async () => {
    const persistentSession = allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({ schemaVersion: 1, spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }], runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null } });
    const blocksRequest = vi.fn(() => true);
    const adBlock = { isEnabled: vi.fn(() => true), blocksRequest };
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs", { adBlock });
    await host.initialize();
    await host.selectSpace(HH_ID);

    expect(persistentSession.webRequest.onBeforeRequest).toHaveBeenCalledWith({ urls: ["http://*/*", "https://*/*"] }, expect.any(Function));
    const onBeforeRequest = persistentSession.webRequest.onBeforeRequest.mock.calls[0]?.[1] as (
      details: Record<string, unknown>,
      callback: (response: { cancel?: boolean }) => void,
    ) => void;
    const decide = (details: Record<string, unknown>) => {
      let response: { cancel?: boolean } | undefined;
      onBeforeRequest(details, (value) => { response = value; });
      return response;
    };
    const visibleContents = electron.views[0]!.webContents;

    expect(decide({ url: "https://ads.example.com/a.js", resourceType: "script", webContentsId: visibleContents.id })).toEqual({ cancel: true });

    blocksRequest.mockReturnValueOnce(false);
    expect(decide({ url: "https://cdn.example.com/app.js", resourceType: "script", webContentsId: visibleContents.id })).toEqual({});

    // A top-level document identifies itself; a subresource is attributed to its top frame.
    blocksRequest.mockClear();
    decide({ url: "https://news.example.org/", resourceType: "mainFrame", webContentsId: visibleContents.id });
    expect(blocksRequest).toHaveBeenLastCalledWith(expect.objectContaining({ documentUrl: "https://news.example.org/", resourceType: "mainFrame" }));
    decide({
      url: "https://ads.example.com/a.js",
      resourceType: "script",
      webContentsId: visibleContents.id,
      frame: { top: { detached: false, url: "https://news.example.org/article" } },
    });
    expect(blocksRequest).toHaveBeenLastCalledWith(expect.objectContaining({ documentUrl: "https://news.example.org/article" }));

    // An automation view never reaches the blocker at all.
    const operation = host.runBridge("hh", "https://hh.ru/", hhBridgeEnvelope(0), "candidate-crm-v1", HH_ID, "hh", true);
    await vi.waitFor(() => expect(electron.views[1]?.webContents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    blocksRequest.mockClear();
    expect(decide({ url: "https://ads.example.com/a.js", resourceType: "script", webContentsId: electron.views[1]!.webContents.id })).toEqual({});
    expect(blocksRequest).not.toHaveBeenCalled();

    // A disabled toggle short-circuits before any matching work happens.
    adBlock.isEnabled.mockReturnValue(false);
    expect(decide({ url: "https://ads.example.com/a.js", resourceType: "script", webContentsId: visibleContents.id })).toEqual({});
    expect(blocksRequest).not.toHaveBeenCalled();

    host.dispose();
    await expect(operation).rejects.toThrow();
  });

  it("does not reload a failed visible tab when a passive worker opens the same URL", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({ schemaVersion: 1, spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }], runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null } });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(HH_ID);
    const visibleContents = electron.views[0]!.webContents;
    const didFailLoad = visibleContents.on.mock.calls.find(([event]) => event === "did-fail-load")?.[1] as ((...args: unknown[]) => void) | undefined;
    didFailLoad?.({}, -105, "ERR_NAME_NOT_RESOLVED", "https://hh.ru/", true, 1, 1);
    visibleContents.loadURL.mockClear();
    const envelope = hhBridgeEnvelope(0);
    const operation = host.runBridge("hh", "https://hh.ru/", envelope, "candidate-crm-v1", HH_ID, "hh", true);
    await vi.waitFor(() => expect(electron.views[1]?.webContents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    const runtimeContents = electron.views[1]!.webContents;

    expect(visibleContents.loadURL).not.toHaveBeenCalled();
    expect(host.navigation()?.failure).toMatchObject({ kind: "load-failed" });

    const request = parsePageAgentRequest(runtimeContents.send.mock.calls.find(([channel]) => channel === PAGE_AGENT_IPC.request)?.[1]);
    const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
    responseListener({ sender: runtimeContents }, createPageAgentSuccessResponse("hh", {
      bridgeJobId: request.envelope.bridgeJobId,
      sessionId: request.envelope.sessionId,
      correlationId: request.envelope.correlationId,
      commandId: request.envelope.commandId,
      target: "hh",
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: request.envelope.timeoutMs,
      attempt: request.envelope.attempt,
      frameMetadata: request.envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {},
    }));
    await operation;
    host.releaseBridgeOwner("hh", "candidate-crm-v1", HH_ID);
    host.dispose();
  });

  it("settles an owned bridge when Electron clears WebContentsView.webContents before destroyed listeners run", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({ schemaVersion: 1, spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }], runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null } });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    const operation = host.runBridge("hh", "https://hh.ru/applicant/negotiations", hhBridgeEnvelope(0), "candidate-crm-v1", HH_ID, "hh", true);
    await vi.waitFor(() => expect(electron.views[0]?.webContents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    const view = electron.views[0]!;
    const contents = view.webContents;
    const destroyed = contents.on.mock.calls.find(([event]) => event === "destroyed")?.[1] as (() => void) | undefined;
    expect(destroyed).toBeTypeOf("function");

    (view as { webContents?: typeof contents }).webContents = undefined;
    expect(() => destroyed?.()).not.toThrow();
    await expect(operation).rejects.toThrow("page_agent_web_contents_destroyed");
    host.dispose();
  });

  it("continues waiting without resubmitting a DeepSeek prompt after a full-document navigation", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(DEEPSEEK_ID);
    const visibleContents = electron.views[0].webContents;
    await visibleContents.loadURL("https://chat.deepseek.com/a/chat/s/old");
    visibleContents.loadURL.mockClear();
    const envelope = deepSeekBridgeEnvelope(visibleContents.id);

    const operation = host.runBridge("deepseek", "https://chat.deepseek.com/", envelope);
    const runtimeContents = visibleContents;
    await vi.waitFor(() => expect(runtimeContents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    expect(electron.views).toHaveLength(1);
    expect(visibleContents.loadURL).toHaveBeenCalledWith("https://chat.deepseek.com/");
    const didStartNavigation = runtimeContents.on.mock.calls.filter(([event]) => event === "did-start-navigation").at(-1)?.[1] as ((details: { isMainFrame: boolean; isSameDocument: boolean; url: string }) => void) | undefined;
    const didFinishLoad = runtimeContents.on.mock.calls.filter(([event]) => event === "did-finish-load").at(-1)?.[1] as (() => void) | undefined;

    await new Promise((resolve) => setTimeout(resolve, 5));
    didStartNavigation?.({ isMainFrame: true, isSameDocument: false, url: "https://chat.deepseek.com/a/chat/s/123" });
    didFinishLoad?.();

    await vi.waitFor(() => expect(runtimeContents.send.mock.calls.filter(([channel]) => channel === PAGE_AGENT_IPC.request)).toHaveLength(2));
    const recovery = parsePageAgentRequest(runtimeContents.send.mock.calls.filter(([channel]) => channel === PAGE_AGENT_IPC.request).at(-1)?.[1]);
    if (recovery.target !== "deepseek") throw new Error("expected_deepseek_recovery");
    expect(recovery.envelope.payload).toMatchObject({
      commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
      promptHash: "prompt_hash_1",
      resumeWaitingOnly: true,
    });
    expect(recovery.envelope.payload.timeoutMs).toBeLessThan(envelope.timeoutMs);

    const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
    responseListener({ sender: runtimeContents }, createPageAgentSuccessResponse("deepseek", {
      bridgeJobId: recovery.envelope.bridgeJobId,
      sessionId: recovery.envelope.sessionId,
      correlationId: recovery.envelope.correlationId,
      commandId: recovery.envelope.commandId,
      target: "deepseek",
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: recovery.envelope.timeoutMs,
      attempt: recovery.envelope.attempt,
      frameMetadata: recovery.envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {},
    }));

    await expect(operation).resolves.toMatchObject({ status: "succeeded" });
    expect(runtimeContents.removeListener).toHaveBeenCalledWith("did-start-navigation", didStartNavigation);
    expect(runtimeContents.removeListener).toHaveBeenCalledWith("did-finish-load", didFinishLoad);
    host.dispose();
  });

  it("runs five DeepSeek Account Spaces concurrently without sharing a renderer", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const deepSeekIds = [
      DEEPSEEK_ID,
      DEEPSEEK_ALT_ID,
      "33333333-3333-4333-8333-333333333333",
      "44444444-4444-4444-8444-444444444444",
      "55555555-5555-4555-8555-555555555555",
    ];
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 2,
      spaces: deepSeekIds.map((id, index) => ({ id, kind: "deepseek" as const, label: `DeepSeek ${index + 1}`, createdAt: NOW, lastUsedAt: NOW })),
      operationalRoster: { hhSpaceIds: [], deepseekSpaceIds: deepSeekIds },
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
      deepSeekHealthBySpaceId: {},
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    const contents: Array<ReturnType<typeof electron.createWebContents>> = [];
    for (const spaceId of deepSeekIds) {
      await host.selectSpace(spaceId);
      contents.push(electron.views.at(-1)!.webContents);
    }

    const operations = contents.map((webContents, index) => {
      const base = deepSeekBridgeEnvelope(webContents.id);
      const operationId = `op_stage1_${index + 1}`;
      return host.runBridge("deepseek", null, {
        ...base,
        bridgeJobId: `bridge_deepseek_stage1_${index + 1}`,
        correlationId: `correlation_${index + 1}`,
        cancellation: { cancellationKey: operationId },
        payload: {
          ...base.payload,
          operationId,
          correlationId: `correlation_${index + 1}`,
          aiTaskId: `ai_vacancy_${index + 1}_stage1`,
          deepSeekSpaceId: deepSeekIds[index],
        },
      }, undefined, deepSeekIds[index]);
    });

    await vi.waitFor(() => expect(contents.every((webContents) => webContents.send.mock.calls.some(([channel]) => channel === PAGE_AGENT_IPC.request))).toBe(true));
    const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
    for (const webContents of contents) {
      const request = parsePageAgentRequest(webContents.send.mock.calls.find(([channel]) => channel === PAGE_AGENT_IPC.request)?.[1]);
      responseListener({ sender: webContents }, createPageAgentSuccessResponse("deepseek", {
        bridgeJobId: request.envelope.bridgeJobId,
        sessionId: request.envelope.sessionId,
        correlationId: request.envelope.correlationId,
        commandId: request.envelope.commandId,
        target: "deepseek",
        status: "succeeded",
        startedAt: NOW,
        finishedAt: NOW,
        timeoutMs: request.envelope.timeoutMs,
        attempt: request.envelope.attempt,
        frameMetadata: request.envelope.frameMetadata,
        evidenceRefs: [],
        diagnostics: {},
      }));
    }

    await expect(Promise.all(operations)).resolves.toHaveLength(5);
    expect(new Set(contents.map((webContents) => webContents.id)).size).toBe(5);
    expect(host.focus().executionSpaceId).toBeNull();
    host.dispose();
  });

  it("still admits only one page-agent job inside the same DeepSeek Account Space", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(DEEPSEEK_ID);
    const webContents = electron.views[0]!.webContents;
    const firstEnvelope = deepSeekBridgeEnvelope(webContents.id);
    const first = host.runBridge("deepseek", null, firstEnvelope, undefined, DEEPSEEK_ID);
    await vi.waitFor(() => expect(webContents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    const secondEnvelope = {
      ...firstEnvelope,
      bridgeJobId: "bridge_deepseek_stage1_same_space_2",
      cancellation: { cancellationKey: "op_stage1_same_space_2" },
      payload: { ...firstEnvelope.payload, operationId: "op_stage1_same_space_2" },
    };

    await expect(host.runBridge("deepseek", null, secondEnvelope, undefined, DEEPSEEK_ID)).rejects.toThrow("browser_execution_busy");
    const request = parsePageAgentRequest(webContents.send.mock.calls.find(([channel]) => channel === PAGE_AGENT_IPC.request)?.[1]);
    const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
    responseListener({ sender: webContents }, createPageAgentSuccessResponse("deepseek", {
      bridgeJobId: request.envelope.bridgeJobId,
      sessionId: request.envelope.sessionId,
      correlationId: request.envelope.correlationId,
      commandId: request.envelope.commandId,
      target: "deepseek",
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: request.envelope.timeoutMs,
      attempt: request.envelope.attempt,
      frameMetadata: request.envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {},
    }));
    await expect(first).resolves.toMatchObject({ status: "succeeded" });
    host.dispose();
  });

  it("keeps fresh-chat setup and prompt execution on the envelope resident when one Space has another root page", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.getBoundPage("deepseek", DEEPSEEK_ID);
    const hiddenRoot = electron.views[0].webContents;
    await host.manageTabs({ type: "new", spaceId: DEEPSEEK_ID, url: "https://chat.deepseek.com/a/chat/s/old", background: false });
    const visibleChat = electron.views[1].webContents;
    const envelope = deepSeekBridgeEnvelope(visibleChat.id);

    const operation = host.runBridge("deepseek", "https://chat.deepseek.com/", envelope, undefined, DEEPSEEK_ID);
    await vi.waitFor(() => expect(visibleChat.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    expect(hiddenRoot.send).not.toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.anything());
    expect(visibleChat.loadURL).toHaveBeenCalledWith("https://chat.deepseek.com/");
    const request = parsePageAgentRequest(visibleChat.send.mock.calls.find(([channel]) => channel === PAGE_AGENT_IPC.request)?.[1]);
    const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
    responseListener({ sender: visibleChat }, createPageAgentSuccessResponse("deepseek", {
      bridgeJobId: request.envelope.bridgeJobId,
      sessionId: request.envelope.sessionId,
      correlationId: request.envelope.correlationId,
      commandId: request.envelope.commandId,
      target: "deepseek",
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: request.envelope.timeoutMs,
      attempt: request.envelope.attempt,
      frameMetadata: request.envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {},
    }));
    await expect(operation).resolves.toMatchObject({ status: "succeeded" });
    host.dispose();
  });

  it("reloads a failed DeepSeek renderer before dispatching the next page-agent command", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(DEEPSEEK_ID);
    const contents = electron.views[0].webContents;
    await contents.loadURL("https://chat.deepseek.com/a/chat/s/failed");
    const rendererGone = contents.on.mock.calls.find(([event]) => event === "render-process-gone")?.[1] as ((event: unknown, details: { reason: string; exitCode: number }) => void) | undefined;
    rendererGone?.({}, { reason: "crashed", exitCode: 9 });
    contents.loadURL.mockClear();
    const envelope = deepSeekBridgeEnvelope(contents.id);

    const operation = host.runBridge("deepseek", null, envelope, undefined, DEEPSEEK_ID);
    await vi.waitFor(() => expect(contents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    const request = parsePageAgentRequest(contents.send.mock.calls.find(([channel]) => channel === PAGE_AGENT_IPC.request)?.[1]);
    const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
    responseListener({ sender: contents }, createPageAgentSuccessResponse("deepseek", {
      bridgeJobId: request.envelope.bridgeJobId,
      sessionId: request.envelope.sessionId,
      correlationId: request.envelope.correlationId,
      commandId: request.envelope.commandId,
      target: "deepseek",
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: request.envelope.timeoutMs,
      attempt: request.envelope.attempt,
      frameMetadata: request.envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {},
    }));
    await operation;

    expect(contents.loadURL).toHaveBeenCalledWith("https://chat.deepseek.com/a/chat/s/failed");
    host.dispose();
  });

  it("rejects an active page-agent job immediately when its renderer crashes", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(DEEPSEEK_ID);
    const contents = electron.views[0].webContents;
    const operation = host.runBridge("deepseek", null, deepSeekBridgeEnvelope(contents.id), undefined, DEEPSEEK_ID);
    await vi.waitFor(() => expect(contents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    const rendererGone = contents.on.mock.calls.find(([event]) => event === "render-process-gone")?.[1] as ((event: unknown, details: { reason: string; exitCode: number }) => void) | undefined;

    rendererGone?.({}, { reason: "crashed", exitCode: 9 });

    await expect(operation).rejects.toThrow("page_agent_renderer_gone");
    expect(host.tabs()).toEqual([expect.objectContaining({ isCrashed: true })]);
    host.dispose();
  });

  it("recovers a failed DeepSeek renderer at the canonical page when its URL was lost", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
    });
    const window = browserWindow() as unknown as { contentView: { addChildView: ReturnType<typeof vi.fn> } };
    const host = new BrowserHost(window as never, registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(DEEPSEEK_ID);
    const contents = electron.views[0].webContents;
    await contents.loadURL("");
    const rendererGone = contents.on.mock.calls.find(([event]) => event === "render-process-gone")?.[1] as ((event: unknown, details: { reason: string; exitCode: number }) => void) | undefined;
    rendererGone?.({}, { reason: "crashed", exitCode: 9 });
    contents.loadURL.mockClear();
    const envelope = deepSeekBridgeEnvelope(contents.id);

    const operation = host.runBridge("deepseek", null, envelope, undefined, DEEPSEEK_ID);
    await vi.waitFor(() => expect(contents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    const request = parsePageAgentRequest(contents.send.mock.calls.find(([channel]) => channel === PAGE_AGENT_IPC.request)?.[1]);
    const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
    responseListener({ sender: contents }, createPageAgentSuccessResponse("deepseek", {
      bridgeJobId: request.envelope.bridgeJobId,
      sessionId: request.envelope.sessionId,
      correlationId: request.envelope.correlationId,
      commandId: request.envelope.commandId,
      target: "deepseek",
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: request.envelope.timeoutMs,
      attempt: request.envelope.attempt,
      frameMetadata: request.envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {},
    }));
    await operation;

    expect(contents.loadURL).toHaveBeenCalledWith("https://chat.deepseek.com/");
    expect(window.contentView.addChildView).toHaveBeenLastCalledWith(electron.views[0]);
    host.dispose();
  });

  it("cancels DeepSeek navigation preparation immediately on pause", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(DEEPSEEK_ID);
    const contents = electron.views[0].webContents;
    await contents.loadURL("https://chat.deepseek.com/a/chat/s/old");
    let finishLoad: (() => void) | undefined;
    electron.setLoadBarrier(new Promise<void>((resolve) => { finishLoad = resolve; }));
    contents.loadURL.mockClear();
    const envelope = deepSeekBridgeEnvelope(contents.id);

    const operation = host.runBridge("deepseek", "https://chat.deepseek.com/", envelope, undefined, DEEPSEEK_ID);
    const outcome = operation.then(() => null, (error: Error) => error);
    await vi.waitFor(() => expect(contents.loadURL).toHaveBeenCalledWith("https://chat.deepseek.com/"));
    await host.cancelPageAgentJobs({ sessionId: envelope.sessionId, controlEpoch: 2, reason: "pause_session" });

    expect((await outcome)?.message).toBe("page_agent_pause_session");
    expect(contents.stop).toHaveBeenCalled();
    finishLoad?.();
    host.dispose();
  });

  it("synchronously cancels every hidden bridge when the system is suspended", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(DEEPSEEK_ID);
    const contents = electron.views[0].webContents;
    await contents.loadURL("https://chat.deepseek.com/a/chat/s/old");
    let finishLoad: (() => void) | undefined;
    electron.setLoadBarrier(new Promise<void>((resolve) => { finishLoad = resolve; }));
    contents.loadURL.mockClear();
    const operation = host.runBridge("deepseek", "https://chat.deepseek.com/", deepSeekBridgeEnvelope(contents.id), undefined, DEEPSEEK_ID);
    const outcome = operation.then(() => null, (error: Error) => error);
    await vi.waitFor(() => expect(contents.loadURL).toHaveBeenCalledWith("https://chat.deepseek.com/"));

    host.suspendBackgroundWork();

    expect((await outcome)?.message).toBe("page_agent_pause_session");
    expect(contents.stop).toHaveBeenCalled();
    finishLoad?.();
    host.dispose();
  });

  it("rebinds a stale DeepSeek tab id to the current resident in the same Account Space", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: null, deepseekSpaceId: DEEPSEEK_ID },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(DEEPSEEK_ID);
    const contents = electron.views[0].webContents;
    await contents.loadURL("https://chat.deepseek.com/");
    const envelope = deepSeekBridgeEnvelope(-1);

    const operation = host.runBridge("deepseek", null, envelope, undefined, DEEPSEEK_ID);
    await vi.waitFor(() => expect(contents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
    const request = parsePageAgentRequest(contents.send.mock.calls.find(([channel]) => channel === PAGE_AGENT_IPC.request)?.[1]);
    expect(request.envelope.tabId).toBe(contents.id);
    expect(request.envelope.frameMetadata.tabId).toBe(contents.id);

    const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
    responseListener({ sender: contents }, createPageAgentSuccessResponse("deepseek", {
      bridgeJobId: request.envelope.bridgeJobId,
      sessionId: request.envelope.sessionId,
      correlationId: request.envelope.correlationId,
      commandId: request.envelope.commandId,
      target: "deepseek",
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: request.envelope.timeoutMs,
      attempt: request.envelope.attempt,
      frameMetadata: request.envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {},
    }));

    await expect(operation).resolves.toMatchObject({ status: "succeeded" });
    host.dispose();
  });

  it("rejects and cancels a response whose correlation does not match its request", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(HH_ID);
    const webContents = electron.views[0].webContents;
    const envelope = hhBridgeEnvelope(webContents.id);
    const operation = host.runBridge("hh", null, envelope);
    const outcome = operation.then(() => null, (error: Error) => error);
    await Promise.resolve();
    const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
    const result: BridgeJobResultRecord = {
      bridgeJobId: envelope.bridgeJobId,
      sessionId: envelope.sessionId,
      correlationId: "wrong_correlation",
      commandId: envelope.commandId,
      target: "hh",
      status: "succeeded",
      startedAt: NOW,
      finishedAt: NOW,
      timeoutMs: envelope.timeoutMs,
      attempt: envelope.attempt,
      frameMetadata: envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {},
    };

    responseListener({ sender: webContents }, createPageAgentSuccessResponse("hh", result));

    expect((await outcome)?.message).toBe("page_agent_response_mismatch");
    const cancellation = webContents.send.mock.calls.find(([channel]) => channel === PAGE_AGENT_IPC.cancel)?.[1];
    expect(parsePageAgentCancellationRequest(cancellation).cancellationReason).toBe("page_agent_response_mismatch");
    host.dispose();
  });

  it("cancels in-flight jobs by older session epoch or explicit cancellation key", async () => {
    allowPersistentSession();
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost(browserWindow(), registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();
    await host.selectSpace(HH_ID);
    const webContents = electron.views[0].webContents;
    const operation = host.runBridge("hh", null, hhBridgeEnvelope(webContents.id));
    const outcome = operation.then(() => null, (error: Error) => error);
    await Promise.resolve();

    await host.cancelPageAgentJobs({ sessionId: "session_1", controlEpoch: 1, reason: "pause_session" });
    expect(webContents.send.mock.calls.filter(([channel]) => channel === PAGE_AGENT_IPC.cancel)).toHaveLength(0);

    await host.cancelPageAgentJobs({ sessionId: "session_1", controlEpoch: 2, reason: "pause_session" });
    expect((await outcome)?.message).toBe("page_agent_pause_session");
    expect(host.focus().executionSpaceId).toBeNull();

    const restartEnvelope = hhBridgeEnvelope(webContents.id);
    restartEnvelope.bridgeJobId = "bridge_hh_collect_restart";
    restartEnvelope.controlEpoch = 2;
    restartEnvelope.payload = { ...restartEnvelope.payload, operationId: "op_hh_collect_restart", controlEpoch: 2 };
    restartEnvelope.cancellation = { cancellationKey: restartEnvelope.payload.operationId };
    const restartOperation = host.runBridge("hh", null, restartEnvelope);
    const restartOutcome = restartOperation.then(() => null, (error: Error) => error);
    await Promise.resolve();
    await host.cancelPageAgentJobs({ sessionId: "other_session", controlEpoch: 0, cancellationKeys: ["op_hh_collect_restart"], reason: "restart_session" });
    expect((await restartOutcome)?.message).toBe("page_agent_restart_session");
    expect(host.focus().executionSpaceId).toBeNull();
    const cancellations = webContents.send.mock.calls
      .filter(([channel]) => channel === PAGE_AGENT_IPC.cancel)
      .map(([, value]) => parsePageAgentCancellationRequest(value));
    expect(cancellations.map((request) => request.cancellationReason)).toEqual(["pause_session", "restart_session"]);

    host.dispose();
  });

  it("releases the execution lock when a resident view cannot be created", async () => {
    electron.fromPartition.mockImplementation(() => { throw new Error("session_failed"); });
    const root = await mkdtemp(join(tmpdir(), "nn-browser-host-"));
    roots.push(root);
    const registry = new AccountSpaceRegistry(join(root, "account-spaces.v1.json"));
    await registry.write({
      schemaVersion: 1,
      spaces: [{ id: HH_ID, kind: "hh", label: "HH", createdAt: NOW, lastUsedAt: NOW }],
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: null },
    });
    const host = new BrowserHost({} as never, registry, vi.fn(), vi.fn(), "pageAgent.cjs");
    await host.initialize();

    await expect(host.runBridge("hh", null, hhBridgeEnvelope(0), undefined, HH_ID)).rejects.toThrow("session_failed");

    expect(host.focus().executionSpaceId).toBeNull();
  });
});

async function completeLatestHhBridge(webContents: ReturnType<typeof electron.createWebContents>): Promise<void> {
  await vi.waitFor(() => expect(webContents.send).toHaveBeenCalledWith(PAGE_AGENT_IPC.request, expect.any(Object)));
  const requestCall = [...webContents.send.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.request);
  const request = parsePageAgentRequest(requestCall?.[1]);
  const responseListener = [...electron.ipcOn.mock.calls].reverse().find(([channel]) => channel === PAGE_AGENT_IPC.response)?.[1];
  responseListener({ sender: webContents }, createPageAgentSuccessResponse("hh", {
    bridgeJobId: request.envelope.bridgeJobId,
    sessionId: request.envelope.sessionId,
    correlationId: request.envelope.correlationId,
    commandId: request.envelope.commandId,
    target: "hh",
    status: "succeeded",
    startedAt: NOW,
    finishedAt: NOW,
    timeoutMs: request.envelope.timeoutMs,
    attempt: request.envelope.attempt,
    frameMetadata: request.envelope.frameMetadata,
    evidenceRefs: [],
    diagnostics: {},
  }));
}

function hhBridgeEnvelope(tabId: number, timeoutMs = 30_000): BridgeJobEnvelope<HhCollectSearchPageCommand> {
  const payload: HhCollectSearchPageCommand = {
    commandId: HH_COMMAND_IDS.collectSearchPage,
    operationId: "op_hh_collect_1",
    sessionId: "session_1",
    correlationId: "correlation_1",
    controlEpoch: 1,
    sourceId: "source_1",
    sourceAttributionKey: "current_hh_search:source_1",
    url: "https://hh.ru/search/vacancy",
  };
  return {
    bridgeJobId: "bridge_hh_collect_1",
    sessionId: payload.sessionId,
    correlationId: payload.correlationId,
    controlEpoch: payload.controlEpoch,
    commandId: payload.commandId,
    tabId,
    executionWorld: "isolated",
    frameMetadata: { tabId, executionWorld: "isolated", url: payload.url },
    timeoutMs,
    cancellation: { cancellationKey: payload.operationId },
    attempt: 1,
    diagnostics: { target: "hh" },
    payload,
    createdAt: NOW,
  };
}

function hhExecuteResponseEnvelope(tabId: number, responseUrl: string): BridgeJobEnvelope<HhExecuteResponseFlowCommand> {
  const payload: HhExecuteResponseFlowCommand = {
    commandId: HH_COMMAND_IDS.executeResponseFlow,
    operationId: "op_hh_response_42",
    sessionId: "session_1",
    correlationId: "correlation_1",
    controlEpoch: 1,
    vacancyId: "42",
    canonicalUrl: "https://hh.ru/vacancy/42",
    responseUrl,
    responseAttemptId: "response_attempt_42",
    finalCoverLetterText: "Здравствуйте!",
    attemptNumber: 1,
    confirmRelocationWarning: true,
    nativeTestGatePassed: false,
    nativeTestResponseFormSnapshotId: null,
    authorization: {
      authority: "capital_runtime",
      decision: "allow",
      authorizationId: "authorization_42",
      sessionId: "session_1",
      vacancyId: "42",
      canonicalUrl: "https://hh.ru/vacancy/42",
      responseUrl,
      responseGateRecordId: "response_gate_42",
      capabilityFlag: "cap.response_submit.enabled",
      issuedAt: NOW,
      reasonCodes: [],
    },
  };
  return {
    bridgeJobId: "bridge_hh_response_42",
    sessionId: payload.sessionId,
    correlationId: payload.correlationId,
    controlEpoch: payload.controlEpoch,
    commandId: payload.commandId,
    tabId,
    executionWorld: "isolated",
    frameMetadata: { tabId, executionWorld: "isolated", url: responseUrl },
    timeoutMs: 90_000,
    cancellation: { cancellationKey: payload.operationId },
    attempt: 1,
    diagnostics: { target: "hh" },
    payload,
    createdAt: NOW,
  };
}

function deepSeekBridgeEnvelope(tabId: number): BridgeJobEnvelope<DeepSeekRunStageCommand> {
  const payload: DeepSeekRunStageCommand = {
    commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
    operationId: "op_stage1_1",
    sessionId: "session_1",
    correlationId: "correlation_1",
    controlEpoch: 1,
    aiTaskId: "ai_session_1_vacancy_1_stage1",
    stage: "stage1_route_fit_capsule",
    promptText: "Analyze this vacancy",
    promptHash: "prompt_hash_1",
    timeoutMs: 300_000,
    attemptNumber: 1,
    preSubmitAssistantCount: 0,
  };
  return {
    bridgeJobId: "bridge_deepseek_stage1_1",
    sessionId: payload.sessionId,
    correlationId: payload.correlationId,
    controlEpoch: payload.controlEpoch,
    commandId: payload.commandId,
    tabId,
    executionWorld: "isolated",
    frameMetadata: { tabId, executionWorld: "isolated", url: "https://chat.deepseek.com/" },
    timeoutMs: payload.timeoutMs,
    cancellation: { cancellationKey: payload.operationId },
    attempt: 1,
    diagnostics: { target: "deepseek" },
    payload,
    createdAt: NOW,
  };
}
