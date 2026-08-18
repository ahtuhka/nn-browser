import type { Event as ElectronEvent, Input, MouseInputEvent, MouseWheelInputEvent, WebContents } from "electron";
import type { BrowserCommand } from "../src/desktop/contracts";

export type { BrowserCommand } from "../src/desktop/contracts";

export type BrowserShortcutInput = Pick<
  Input,
  "type" | "code" | "isAutoRepeat" | "isComposing" | "shift" | "control" | "alt" | "meta"
>;

export type BrowserShortcutPolicy = {
  allowDevTools?: boolean;
  canStopLoading?: boolean;
};

const ZOOM_FACTORS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5] as const;

const SHELL_FOCUS_COMMANDS = new Set<BrowserCommand>([
  "focus-address",
  "new-tab",
  "find",
  "find-next",
  "find-previous",
  "open-history",
  "open-downloads",
  "open-bookmarks",
  "open-passwords",
  "open-tab-search",
]);

export function browserCommandNeedsShellFocus(command: BrowserCommand): boolean {
  return SHELL_FOCUS_COMMANDS.has(command);
}

export function nextZoomFactor(current: number, direction: 1 | -1): number {
  const next = direction > 0
    ? ZOOM_FACTORS.find((factor) => factor > current + 0.001)
    : [...ZOOM_FACTORS].reverse().find((factor) => factor < current - 0.001);
  return next ?? (direction > 0 ? ZOOM_FACTORS.at(-1)! : ZOOM_FACTORS[0]);
}

export function browserCommandForInput(input: BrowserShortcutInput, policy: BrowserShortcutPolicy = {}): BrowserCommand | null {
  if (input.type !== "keyDown" || input.isComposing || input.isAutoRepeat) return null;

  if (!input.control && !input.alt && !input.meta && !input.shift && input.code === "F6") return "focus-address";
  if (!input.control && !input.alt && !input.meta && input.code === "F3") return input.shift ? "find-previous" : "find-next";
  if (!input.control && !input.alt && !input.meta && !input.shift && input.code === "F11") return "toggle-fullscreen";
  if (!input.control && !input.alt && !input.meta && input.code === "F5") return input.shift ? "force-reload" : "reload";
  if (!input.control && !input.alt && !input.meta && !input.shift && input.code === "Escape" && policy.canStopLoading) return "stop";
  if (!input.control && !input.alt && !input.meta && !input.shift && input.code === "F12" && policy.allowDevTools) return "toggle-devtools";

  if (input.control && !input.alt && !input.meta) {
    if (input.code === "Tab") return input.shift ? "previous-tab" : "next-tab";
    if (input.shift) {
      if (input.code === "KeyA") return "open-tab-search";
      if (input.code === "KeyB") return "toggle-bookmarks-bar";
      if (input.code === "KeyT") return "reopen-tab";
      if (input.code === "KeyR" || input.code === "F5") return "force-reload";
      if (input.code === "KeyG") return "find-previous";
      if (input.code === "KeyO") return "open-bookmarks";
      if (input.code === "Delete") return "clear-browsing-data";
      if (input.code === "KeyI" && policy.allowDevTools) return "toggle-devtools";
      return null;
    }
    if (input.code === "F5") return "force-reload";
    if (input.code === "PageDown") return "next-tab";
    if (input.code === "PageUp") return "previous-tab";
    const tabNumber = /^(?:Digit|Numpad)([1-9])$/u.exec(input.code)?.[1];
    if (tabNumber) return tabNumber === "9" ? "select-last-tab" : `select-tab-${tabNumber}` as BrowserCommand;
    if (input.code === "KeyL" || input.code === "KeyK" || input.code === "KeyE") return "focus-address";
    if (input.code === "KeyT") return "new-tab";
    if (input.code === "KeyW") return "close-tab";
    if (input.code === "KeyR") return "reload";
    if (input.code === "KeyF") return "find";
    if (input.code === "KeyG") return "find-next";
    if (input.code === "KeyP") return "print";
    if (input.code === "KeyS") return "save-page";
    if (input.code === "KeyH") return "open-history";
    if (input.code === "KeyJ") return "open-downloads";
    if (input.code === "KeyD") return "bookmark-page";
  }

  if (input.alt && !input.control && !input.meta && !input.shift) {
    if (input.code === "ArrowLeft") return "back";
    if (input.code === "ArrowRight") return "forward";
    if (input.code === "Home") return "home";
    if (input.code === "KeyD") return "focus-address";
  }

  return null;
}

export function installBrowserShortcuts(
  webContents: WebContents,
  onCommand: (command: BrowserCommand) => void,
  enablePageZoom = false,
  policy: Pick<BrowserShortcutPolicy, "allowDevTools"> = {},
  onZoomChanged: (factor: number) => void = () => undefined,
): () => void {
  const setZoom = (factor: number) => {
    webContents.setZoomFactor(factor);
    onZoomChanged(factor);
  };
  const keyboardListener = (event: ElectronEvent, input: Input) => {
    if (enablePageZoom && input.type === "keyDown" && input.control && !input.alt && !input.meta && !input.isComposing && !input.isAutoRepeat) {
      const direction = input.code === "Equal" || input.code === "NumpadAdd" ? 1 : input.code === "Minus" || input.code === "NumpadSubtract" ? -1 : null;
      if (direction || input.code === "Digit0" || input.code === "Numpad0") {
        event.preventDefault();
        setZoom(direction ? nextZoomFactor(webContents.getZoomFactor(), direction) : 1);
        return;
      }
    }
    const command = browserCommandForInput(input, {
      allowDevTools: policy.allowDevTools === true,
      canStopLoading: input.code === "Escape" && webContents.isLoadingMainFrame(),
    });
    if (!command) return;
    event.preventDefault();
    onCommand(command);
  };
  const mouseListener = (event: ElectronEvent, mouse: MouseInputEvent) => {
    if (mouse.type !== "mouseWheel" || !mouse.modifiers?.some((modifier) => modifier === "control" || modifier === "ctrl")) return;
    const wheel = mouse as MouseWheelInputEvent;
    const delta = wheel.wheelTicksY || wheel.deltaY || 0;
    if (!delta) return;
    event.preventDefault();
    setZoom(nextZoomFactor(webContents.getZoomFactor(), delta > 0 ? 1 : -1));
  };
  const zoomListener = (_event: ElectronEvent, direction: "in" | "out") => {
    setZoom(nextZoomFactor(webContents.getZoomFactor(), direction === "in" ? 1 : -1));
  };

  webContents.on("before-input-event", keyboardListener);
  if (enablePageZoom) {
    webContents.on("before-mouse-event", mouseListener);
    webContents.on("zoom-changed", zoomListener);
  }
  return () => {
    webContents.removeListener("before-input-event", keyboardListener);
    if (enablePageZoom) {
      webContents.removeListener("before-mouse-event", mouseListener);
      webContents.removeListener("zoom-changed", zoomListener);
    }
  };
}
