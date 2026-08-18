import { describe, expect, it, vi } from "vitest";
import type { Event as ElectronEvent, Input, MouseInputEvent, WebContents } from "electron";
import {
  browserCommandForInput,
  browserCommandNeedsShellFocus,
  installBrowserShortcuts,
  type BrowserCommand,
  type BrowserShortcutInput,
} from "./browserShortcuts";

function shortcutInput(overrides: Partial<BrowserShortcutInput>): BrowserShortcutInput {
  return {
    type: "keyDown",
    code: "",
    isAutoRepeat: false,
    isComposing: false,
    shift: false,
    control: false,
    alt: false,
    meta: false,
    ...overrides,
  };
}

describe("browser shortcuts", () => {
  it.each<[string, Partial<BrowserShortcutInput>, BrowserCommand]>([
    ["Ctrl+L", { control: true, code: "KeyL" }, "focus-address"],
    ["Alt+D", { alt: true, code: "KeyD" }, "focus-address"],
    ["Ctrl+K", { control: true, code: "KeyK" }, "focus-address"],
    ["Ctrl+E", { control: true, code: "KeyE" }, "focus-address"],
    ["F6", { code: "F6" }, "focus-address"],
    ["F11", { code: "F11" }, "toggle-fullscreen"],
    ["Ctrl+T", { control: true, code: "KeyT" }, "new-tab"],
    ["Ctrl+Shift+T", { control: true, shift: true, code: "KeyT" }, "reopen-tab"],
    ["Ctrl+W", { control: true, code: "KeyW" }, "close-tab"],
    ["Ctrl+Tab", { control: true, code: "Tab" }, "next-tab"],
    ["Ctrl+Shift+Tab", { control: true, shift: true, code: "Tab" }, "previous-tab"],
    ["Ctrl+PageDown", { control: true, code: "PageDown" }, "next-tab"],
    ["Ctrl+PageUp", { control: true, code: "PageUp" }, "previous-tab"],
    ["Alt+Left", { alt: true, code: "ArrowLeft" }, "back"],
    ["Alt+Right", { alt: true, code: "ArrowRight" }, "forward"],
    ["Ctrl+R", { control: true, code: "KeyR" }, "reload"],
    ["Ctrl+Shift+R", { control: true, shift: true, code: "KeyR" }, "force-reload"],
    ["F5", { code: "F5" }, "reload"],
    ["Ctrl+F5", { control: true, code: "F5" }, "force-reload"],
    ["Shift+F5", { shift: true, code: "F5" }, "force-reload"],
    ["Ctrl+F", { control: true, code: "KeyF" }, "find"],
    ["Ctrl+G", { control: true, code: "KeyG" }, "find-next"],
    ["Ctrl+Shift+G", { control: true, shift: true, code: "KeyG" }, "find-previous"],
    ["F3", { code: "F3" }, "find-next"],
    ["Shift+F3", { shift: true, code: "F3" }, "find-previous"],
    ["Ctrl+P", { control: true, code: "KeyP" }, "print"],
    ["Ctrl+S", { control: true, code: "KeyS" }, "save-page"],
    ["Ctrl+H", { control: true, code: "KeyH" }, "open-history"],
    ["Ctrl+J", { control: true, code: "KeyJ" }, "open-downloads"],
    ["Ctrl+D", { control: true, code: "KeyD" }, "bookmark-page"],
    ["Ctrl+Shift+O", { control: true, shift: true, code: "KeyO" }, "open-bookmarks"],
    ["Ctrl+Shift+Delete", { control: true, shift: true, code: "Delete" }, "clear-browsing-data"],
    ["Ctrl+Shift+A", { control: true, shift: true, code: "KeyA" }, "open-tab-search"],
    ["Ctrl+Shift+B", { control: true, shift: true, code: "KeyB" }, "toggle-bookmarks-bar"],
    ["Ctrl+1", { control: true, code: "Digit1" }, "select-tab-1"],
    ["Ctrl+8", { control: true, code: "Numpad8" }, "select-tab-8"],
    ["Ctrl+9", { control: true, code: "Digit9" }, "select-last-tab"],
    ["Alt+Home", { alt: true, code: "Home" }, "home"],
  ])("recognizes %s", (_label, input, expected) => {
    expect(browserCommandForInput(shortcutInput(input))).toBe(expected);
  });

  it.each<[string, Partial<BrowserShortcutInput>]>([
    ["keyUp", { type: "keyUp", control: true, code: "KeyL" }],
    ["composition", { isComposing: true, control: true, code: "KeyL" }],
    ["auto-repeat", { isAutoRepeat: true, control: true, code: "KeyL" }],
    ["AltGr", { control: true, alt: true, code: "KeyL" }],
    ["AltGr navigation", { control: true, alt: true, code: "ArrowLeft" }],
    ["Ctrl+Shift+L", { control: true, shift: true, code: "KeyL" }],
    ["Ctrl+Shift+W", { control: true, shift: true, code: "KeyW" }],
    ["DevTools by default", { control: true, shift: true, code: "KeyI" }],
    ["F12 by default", { code: "F12" }],
    ["Escape without loading", { code: "Escape" }],
    ["Meta+L", { meta: true, code: "KeyL" }],
    ["plain key", { code: "KeyT" }],
    ["plain digit", { code: "Digit1" }],
  ])("rejects %s", (_label, input) => {
    expect(browserCommandForInput(shortcutInput(input))).toBeNull();
  });

  it("gates stop and DevTools commands behind explicit policy", () => {
    expect(browserCommandForInput(shortcutInput({ code: "Escape" }), { canStopLoading: true })).toBe("stop");
    expect(browserCommandForInput(shortcutInput({ code: "F12" }), { allowDevTools: true })).toBe("toggle-devtools");
    expect(browserCommandForInput(shortcutInput({ control: true, shift: true, code: "KeyI" }), { allowDevTools: true })).toBe("toggle-devtools");
  });

  it.each<BrowserCommand>([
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
  ])("moves %s into the shell before dispatch", (command) => {
    expect(browserCommandNeedsShellFocus(command)).toBe(true);
  });

  it("leaves page-owned commands focused in the page", () => {
    expect(browserCommandNeedsShellFocus("reload")).toBe(false);
  });

  it("handles browser commands and native page zoom, then removes both listeners", () => {
    type BeforeInputListener = (event: ElectronEvent, input: Input) => void;
    type BeforeMouseListener = (event: ElectronEvent, input: MouseInputEvent) => void;
    type ZoomListener = (event: ElectronEvent, direction: "in" | "out") => void;
    const listeners = new Map<string, BeforeInputListener | BeforeMouseListener | ZoomListener>();
    const on = vi.fn((event: string, listener: BeforeInputListener | BeforeMouseListener | ZoomListener) => { listeners.set(event, listener); });
    const removeListener = vi.fn();
    let zoomFactor = 1;
    let loading = false;
    const setZoomFactor = vi.fn((factor: number) => { zoomFactor = factor; });
    const webContents = { on, removeListener, getZoomFactor: () => zoomFactor, isLoadingMainFrame: () => loading, setZoomFactor } as unknown as WebContents;
    const onCommand = vi.fn();
    const onZoomChanged = vi.fn();
    const cleanup = installBrowserShortcuts(webContents, onCommand, true, { allowDevTools: true }, onZoomChanged);
    const preventDefault = vi.fn();
    const event = { preventDefault } as unknown as ElectronEvent;
    const keyboardListener = listeners.get("before-input-event") as BeforeInputListener;
    const mouseListener = listeners.get("before-mouse-event") as BeforeMouseListener;
    const zoomListener = listeners.get("zoom-changed") as ZoomListener;

    keyboardListener(event, shortcutInput({ control: true, code: "KeyC" }) as Input);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(onCommand).not.toHaveBeenCalled();

    keyboardListener(event, shortcutInput({ control: true, code: "KeyL" }) as Input);
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(onCommand).toHaveBeenCalledWith("focus-address");

    keyboardListener(event, shortcutInput({ control: true, shift: true, code: "Equal" }) as Input);
    expect(setZoomFactor).toHaveBeenLastCalledWith(1.1);
    mouseListener(event, { type: "mouseWheel", x: 0, y: 0, modifiers: ["control"], wheelTicksY: -1 } as MouseInputEvent);
    expect(setZoomFactor).toHaveBeenLastCalledWith(1);
    expect(onZoomChanged).toHaveBeenLastCalledWith(1);
    mouseListener(event, { type: "mouseWheel", x: 0, y: 0, modifiers: ["control"], wheelTicksY: 0, deltaY: 120 } as MouseInputEvent);
    expect(setZoomFactor).toHaveBeenLastCalledWith(1.1);
    zoomListener(event, "out");
    expect(setZoomFactor).toHaveBeenLastCalledWith(1);
    keyboardListener(event, shortcutInput({ control: true, code: "Digit0" }) as Input);
    expect(setZoomFactor).toHaveBeenLastCalledWith(1);

    preventDefault.mockClear();
    onCommand.mockClear();
    keyboardListener(event, shortcutInput({ code: "Escape" }) as Input);
    expect(preventDefault).not.toHaveBeenCalled();
    loading = true;
    keyboardListener(event, shortcutInput({ code: "Escape" }) as Input);
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(onCommand).toHaveBeenCalledWith("stop");
    keyboardListener(event, shortcutInput({ code: "F12" }) as Input);
    expect(onCommand).toHaveBeenCalledWith("toggle-devtools");

    cleanup();
    expect(removeListener).toHaveBeenCalledWith("before-input-event", keyboardListener);
    expect(removeListener).toHaveBeenCalledWith("before-mouse-event", mouseListener);
    expect(removeListener).toHaveBeenCalledWith("zoom-changed", zoomListener);
  });
});
