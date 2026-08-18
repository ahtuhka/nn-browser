import type { DesktopWindowBackdrop } from "./contracts";

// Mica появилась в Windows 11 22H2 (сборка 22621). На Windows 10 и вне Windows
// системного материала нет вовсе.
export const MICA_MINIMUM_WINDOWS_BUILD = 22621;

export type WindowBackdropEnvironment = {
  platform: NodeJS.Platform;
  osRelease: string;
  // Эффекты прозрачности можно выключить в параметрах Windows. Тогда DWM не
  // рисует материал, и прозрачный фон окна дал бы не матовое стекло, а сквозную
  // дыру: сквозь панель были бы видны чужие окна. Для нас это равно отсутствию
  // материала.
  transparencyEffectsEnabled: boolean;
};

export function selectWindowBackdrop(environment: WindowBackdropEnvironment): DesktopWindowBackdrop {
  if (environment.platform !== "win32") return "none";
  if (!environment.transparencyEffectsEnabled) return "none";
  const build = Number.parseInt(environment.osRelease.split(".")[2] ?? "", 10);
  if (!Number.isFinite(build) || build < MICA_MINIMUM_WINDOWS_BUILD) return "none";
  return "mica";
}
