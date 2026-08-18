import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
  Канал обновлений ещё не настроен: публичного `NN_UPDATE_URL` нет, сертификата
  подписи нет, и `app-update.yml` в сборку не попадает. Эти тесты фиксируют, что
  отсутствие канала — обычное состояние, а не авария: dev-сборка и неподписанная
  упаковка обязаны запускаться и работать, просто без обновлений.
*/

const electronApp = vi.hoisted(() => ({ isPackaged: false }));
const updateConfigFile = vi.hoisted(() => ({ present: false }));

vi.mock("node:fs", () => ({ existsSync: () => updateConfigFile.present }));
vi.mock("electron", () => ({ app: electronApp }));
vi.mock("electron-updater", () => ({
  default: {
    autoUpdater: {
      autoDownload: true,
      autoInstallOnAppQuit: true,
      checkForUpdates: vi.fn(),
      downloadUpdate: vi.fn(),
      quitAndInstall: vi.fn(),
      on: vi.fn(),
      removeListener: vi.fn(),
    },
  },
}));

const { UpdateCoordinator } = await import("../../electron/updateCoordinator");

const originalResourcesPath = Object.getOwnPropertyDescriptor(process, "resourcesPath");

beforeEach(() => {
  Object.defineProperty(process, "resourcesPath", { configurable: true, value: "C:\\NN" });
});

afterEach(() => {
  if (originalResourcesPath) Object.defineProperty(process, "resourcesPath", originalResourcesPath);
  else Reflect.deleteProperty(process, "resourcesPath");
});

describe("update channel availability", () => {
  it("reports a development build instead of failing when the app is not packaged", async () => {
    electronApp.isPackaged = false;
    updateConfigFile.present = false;
    const coordinator = new UpdateCoordinator(() => true, vi.fn());

    expect(() => coordinator.initialize()).not.toThrow();
    expect(coordinator.snapshot()).toEqual({ status: "development", message: expect.any(String) });
    for (const action of ["check", "download", "install"] as const) {
      await expect(coordinator.perform(action)).rejects.toThrow("update_unavailable");
    }
    expect(() => coordinator.dispose()).not.toThrow();
  });

  it("reports an unconfigured channel when a packaged build ships without app-update.yml", async () => {
    electronApp.isPackaged = true;
    updateConfigFile.present = false;
    const coordinator = new UpdateCoordinator(() => true, vi.fn());

    expect(() => coordinator.initialize()).not.toThrow();
    expect(coordinator.snapshot()).toEqual({ status: "not_configured", message: expect.any(String) });
    for (const action of ["check", "download", "install"] as const) {
      await expect(coordinator.perform(action)).rejects.toThrow("update_unavailable");
    }
    expect(() => coordinator.dispose()).not.toThrow();
  });

  it("never announces a version the user could act on while the channel is missing", () => {
    electronApp.isPackaged = true;
    updateConfigFile.present = false;
    const onChange = vi.fn();
    const coordinator = new UpdateCoordinator(() => true, onChange);
    coordinator.initialize();

    expect(coordinator.snapshot()).not.toHaveProperty("version");
    expect(onChange).not.toHaveBeenCalled();
    coordinator.dispose();
  });
});
