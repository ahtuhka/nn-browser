import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UpdateCoordinator } from "../../electron/updateCoordinator";

const updater = vi.hoisted(() => {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const autoUpdater = {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    checkForUpdates: vi.fn<() => Promise<unknown>>(),
    downloadUpdate: vi.fn<() => Promise<unknown>>(),
    quitAndInstall: vi.fn(),
    on: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
      const eventListeners = listeners.get(event) ?? new Set();
      eventListeners.add(listener);
      listeners.set(event, eventListeners);
    }),
    removeListener: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
      listeners.get(event)?.delete(listener);
    }),
  };
  return {
    autoUpdater,
    emit(event: string, ...args: unknown[]) {
      for (const listener of listeners.get(event) ?? []) listener(...args);
    },
    reset() {
      listeners.clear();
      autoUpdater.checkForUpdates.mockReset().mockResolvedValue(null);
      autoUpdater.downloadUpdate.mockReset().mockResolvedValue(null);
      autoUpdater.quitAndInstall.mockReset();
      autoUpdater.on.mockClear();
      autoUpdater.removeListener.mockClear();
    },
  };
});

vi.mock("node:fs", () => ({ existsSync: () => true }));
vi.mock("electron", () => ({ app: { isPackaged: true } }));
vi.mock("electron-updater", () => ({ default: { autoUpdater: updater.autoUpdater } }));

const INITIAL_DELAY_MS = 12_000;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1_000;
const originalResourcesPath = Object.getOwnPropertyDescriptor(process, "resourcesPath");

beforeEach(() => {
  updater.reset();
  Object.defineProperty(process, "resourcesPath", { configurable: true, value: "C:\\NN" });
});

afterEach(() => {
  vi.useRealTimers();
  if (originalResourcesPath) Object.defineProperty(process, "resourcesPath", originalResourcesPath);
  else Reflect.deleteProperty(process, "resourcesPath");
});

describe("desktop update coordinator", () => {
  it("checks periodically without overlapping an in-flight check and stops after disposal", async () => {
    vi.useFakeTimers();
    let finishFirstCheck: (() => void) | undefined;
    updater.autoUpdater.checkForUpdates
      .mockImplementationOnce(() => new Promise((resolve) => { finishFirstCheck = () => resolve(null); }))
      .mockResolvedValue(null);
    const coordinator = new UpdateCoordinator(() => true, vi.fn());
    coordinator.initialize();

    await vi.advanceTimersByTimeAsync(INITIAL_DELAY_MS);
    expect(updater.autoUpdater.checkForUpdates).toHaveBeenCalledOnce();

    const concurrentCheck = coordinator.perform("check");
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS * 2);
    expect(updater.autoUpdater.checkForUpdates).toHaveBeenCalledOnce();

    finishFirstCheck?.();
    await concurrentCheck;
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
    expect(updater.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(2);

    coordinator.dispose();
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
    expect(updater.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(2);
  });

  it("does not let an old scheduled check create a timer chain after reinitialization", async () => {
    vi.useFakeTimers();
    let finishOldCheck: (() => void) | undefined;
    updater.autoUpdater.checkForUpdates
      .mockImplementationOnce(() => new Promise((resolve) => { finishOldCheck = () => resolve(null); }))
      .mockResolvedValue(null);
    const coordinator = new UpdateCoordinator(() => true, vi.fn());
    coordinator.initialize();
    await vi.advanceTimersByTimeAsync(INITIAL_DELAY_MS);
    expect(updater.autoUpdater.checkForUpdates).toHaveBeenCalledOnce();

    coordinator.dispose();
    coordinator.initialize();
    finishOldCheck?.();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(INITIAL_DELAY_MS);
    expect(updater.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
    expect(updater.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(3);

    coordinator.dispose();
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
    expect(updater.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(3);
  });

  it("installs only an explicitly requested download in the current updater state", async () => {
    vi.useFakeTimers();
    const coordinator = new UpdateCoordinator(() => true, vi.fn());
    coordinator.initialize();
    const invalidatingEvents: Array<[string, unknown[]]> = [
      ["checking-for-update", []],
      ["update-available", [{ version: "1.2.4" }]],
      ["update-not-available", []],
      ["error", [new Error("offline")]],
    ];

    for (const [event, args] of invalidatingEvents) {
      updater.emit("update-available", { version: "1.2.3" });
      await coordinator.perform("download");
      updater.emit("update-downloaded", { version: "1.2.3" });
      expect(coordinator.snapshot().status).toBe("downloaded");
      updater.emit(event, ...args);
      await expect(coordinator.perform("install")).rejects.toThrow("update_unavailable");
    }
    expect(updater.autoUpdater.quitAndInstall).not.toHaveBeenCalled();

    updater.emit("update-downloaded", { version: "1.2.3" });
    expect(coordinator.snapshot().status).not.toBe("downloaded");
    updater.emit("update-available", { version: "1.2.4" });
    await coordinator.perform("download");
    updater.emit("update-downloaded", { version: "1.2.3" });
    expect(coordinator.snapshot().status).toBe("downloading");
    updater.emit("update-downloaded", { version: "1.2.4" });
    await coordinator.perform("install");
    expect(updater.autoUpdater.quitAndInstall).toHaveBeenCalledOnce();

    coordinator.dispose();
    await expect(coordinator.perform("install")).rejects.toThrow("update_unavailable");
    expect(updater.autoUpdater.quitAndInstall).toHaveBeenCalledOnce();
  });

  it("waits out an old download before attaching a new lifecycle", async () => {
    vi.useFakeTimers();
    let finishOldDownload: (() => void) | undefined;
    updater.autoUpdater.downloadUpdate.mockImplementationOnce(() => new Promise((resolve) => {
      finishOldDownload = () => resolve(null);
    }));
    const coordinator = new UpdateCoordinator(() => true, vi.fn());
    coordinator.initialize();
    updater.emit("update-available", { version: "1.2.3" });
    const oldDownload = coordinator.perform("download");
    await Promise.resolve();

    coordinator.dispose();
    coordinator.initialize();
    expect(coordinator.snapshot().status).toBe("checking");
    updater.emit("update-downloaded", { version: "1.2.3" });
    expect(coordinator.snapshot().status).toBe("checking");

    finishOldDownload?.();
    await oldDownload;
    await Promise.resolve();
    expect(coordinator.snapshot().status).toBe("idle");
    coordinator.dispose();
  });
});
