import { existsSync } from "node:fs";
import { join } from "node:path";
import { app } from "electron";
import electronUpdater from "electron-updater";
import type { DesktopUpdateState, UpdateAction } from "../src/desktop/contracts";

const { autoUpdater } = electronUpdater;
const INITIAL_UPDATE_CHECK_DELAY_MS = 12_000;
const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1_000;
const UPDATE_CHECK_BUSY_RETRY_MS = 5 * 60 * 1_000;

export class UpdateCoordinator {
  #state: DesktopUpdateState;
  #checkTimer: ReturnType<typeof setTimeout> | null = null;
  #checkInFlight: Promise<void> | null = null;
  #downloadInFlight: Promise<void> | null = null;
  #requestedDownloadVersion: string | null = null;
  #lifecycle = 0;
  #initialized = false;
  #ready = false;
  readonly #removeListeners: Array<() => void> = [];
  readonly #isSafeToInstall: () => boolean;
  readonly #onChange: () => void;

  constructor(isSafeToInstall: () => boolean, onChange: () => void) {
    this.#isSafeToInstall = isSafeToInstall;
    this.#onChange = onChange;
    this.#state = app.isPackaged
      ? { status: "not_configured", message: "Канал обновлений не настроен для этой сборки." }
      : { status: "development", message: "Обновления приложения отключены в dev-сборке." };
  }

  initialize(): void {
    if (this.#initialized || !app.isPackaged || !existsSync(join(process.resourcesPath, "app-update.yml"))) return;
    this.#initialized = true;
    const lifecycle = ++this.#lifecycle;

    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    const pending = [this.#checkInFlight, this.#downloadInFlight].filter((operation): operation is Promise<void> => Boolean(operation));
    if (pending.length > 0) {
      this.#setState({ status: "checking", message: "Завершаем предыдущую проверку обновлений…" });
      void Promise.allSettled(pending).then(() => this.#beginLifecycle(lifecycle));
      return;
    }
    this.#beginLifecycle(lifecycle);
  }

  #beginLifecycle(lifecycle: number): void {
    if (!this.#initialized || lifecycle !== this.#lifecycle) return;
    this.#ready = true;
    const isCurrent = () => this.#ready && this.#initialized && lifecycle === this.#lifecycle;
    const checking = () => {
      if (!isCurrent()) return;
      this.#requestedDownloadVersion = null;
      this.#setState({ status: "checking", message: "Проверяем подписанное обновление…" } as const);
    };
    const available = (info: { version: string }) => {
      if (!isCurrent()) return;
      this.#requestedDownloadVersion = null;
      this.#setState({ status: "available", version: info.version, message: `Доступна версия ${info.version}.` });
    };
    const notAvailable = () => {
      if (!isCurrent()) return;
      this.#requestedDownloadVersion = null;
      this.#setState({ status: "idle", message: "Electron, Chromium и компоненты NN актуальны." } as const);
    };
    const progress = (download: { percent: number }) => {
      if (!isCurrent() || !this.#requestedDownloadVersion) return;
      this.#setState({ status: "downloading", version: this.#requestedDownloadVersion, message: `Скачиваем подписанное обновление: ${Math.floor(download.percent)}%.` });
    };
    const downloaded = (info: { version: string }) => {
      if (!isCurrent() || this.#requestedDownloadVersion !== info.version) return;
      this.#requestedDownloadVersion = null;
      this.#setState({ status: "downloaded", version: info.version, message: `Версия ${info.version} готова к установке.` });
    };
    const failed = () => {
      if (!isCurrent()) return;
      this.#requestedDownloadVersion = null;
      this.#setState({ status: "error", message: "Сервис обновлений временно недоступен." } as const);
    };
    autoUpdater.on("checking-for-update", checking);
    autoUpdater.on("update-available", available);
    autoUpdater.on("update-not-available", notAvailable);
    autoUpdater.on("download-progress", progress);
    autoUpdater.on("update-downloaded", downloaded);
    autoUpdater.on("error", failed);
    this.#removeListeners.push(
      () => autoUpdater.removeListener("checking-for-update", checking),
      () => autoUpdater.removeListener("update-available", available),
      () => autoUpdater.removeListener("update-not-available", notAvailable),
      () => autoUpdater.removeListener("download-progress", progress),
      () => autoUpdater.removeListener("update-downloaded", downloaded),
      () => autoUpdater.removeListener("error", failed),
    );
    this.#setState({ status: "idle", message: "Автопроверка подписанных обновлений включена." });
    this.#scheduleCheck(INITIAL_UPDATE_CHECK_DELAY_MS, lifecycle);
  }

  dispose(): void {
    if (this.#checkTimer) clearTimeout(this.#checkTimer);
    this.#checkTimer = null;
    this.#requestedDownloadVersion = null;
    this.#ready = false;
    this.#lifecycle += 1;
    for (const remove of this.#removeListeners.splice(0)) remove();
    this.#initialized = false;
  }

  snapshot(): DesktopUpdateState {
    return this.#state;
  }

  async perform(action: UpdateAction): Promise<void> {
    if (!this.#initialized || !this.#ready || !app.isPackaged || this.#state.status === "not_configured" || this.#state.status === "development") throw new Error("update_unavailable");
    if (action === "check") {
      if (this.#downloadInFlight || this.#requestedDownloadVersion) throw new Error("update_unavailable");
      if (!this.#checkInFlight) {
        this.#checkInFlight = Promise.resolve()
          .then(() => autoUpdater.checkForUpdates())
          .then(() => undefined)
          .catch((error: unknown) => {
            if (this.#initialized && this.#ready) this.#setState({ status: "error", message: "Сервис обновлений временно недоступен." });
            throw error;
          })
          .finally(() => { this.#checkInFlight = null; });
      }
      await this.#checkInFlight;
      return;
    }
    if (action === "download") {
      if (this.#state.status !== "available" || this.#requestedDownloadVersion) throw new Error("update_unavailable");
      const requestedVersion = this.#state.version;
      this.#requestedDownloadVersion = requestedVersion;
      this.#setState({ status: "downloading", version: requestedVersion, message: "Скачиваем подписанное обновление…" });
      const operation = Promise.resolve().then(() => autoUpdater.downloadUpdate()).then(() => undefined);
      this.#downloadInFlight = operation;
      try {
        await operation;
      } catch (error) {
        if (this.#requestedDownloadVersion === requestedVersion) {
          this.#requestedDownloadVersion = null;
          this.#setState({ status: "error", message: "Не удалось скачать подписанное обновление." });
        }
        throw error;
      } finally {
        if (this.#downloadInFlight === operation) this.#downloadInFlight = null;
      }
      return;
    }
    if (this.#state.status !== "downloaded" || !this.#isSafeToInstall()) throw new Error("update_unavailable");
    autoUpdater.quitAndInstall(false, true);
  }

  #scheduleCheck(delay: number, lifecycle: number): void {
    if (!this.#initialized || lifecycle !== this.#lifecycle) return;
    const timer = setTimeout(() => {
      if (this.#checkTimer === timer) this.#checkTimer = null;
      if (!this.#initialized || lifecycle !== this.#lifecycle) return;
      if (this.#downloadInFlight || this.#requestedDownloadVersion) {
        this.#scheduleCheck(UPDATE_CHECK_BUSY_RETRY_MS, lifecycle);
        return;
      }
      void this.perform("check")
        .catch(() => undefined)
        .finally(() => this.#scheduleCheck(UPDATE_CHECK_INTERVAL_MS, lifecycle));
    }, delay);
    this.#checkTimer = timer;
    timer.unref();
  }

  #setState(state: DesktopUpdateState): void {
    this.#state = state;
    this.#onChange();
  }
}
