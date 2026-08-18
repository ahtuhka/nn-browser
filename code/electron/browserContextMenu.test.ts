import { EventEmitter } from "node:events";
import type { BrowserWindow, ContextMenuParams, WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";

const electronMocks = vi.hoisted(() => ({ popup: vi.fn(), writeText: vi.fn() }));

vi.mock("electron", () => ({
  clipboard: { writeText: electronMocks.writeText },
  Menu: { buildFromTemplate: (template: unknown) => ({ popup: (options: unknown) => electronMocks.popup(template, options) }) },
}));

import { buildOmniboxContextMenuTemplate, buildPageContextMenuTemplate, installPageContextMenu } from "./browserContextMenu";

const editFlags = { canCopy: true, canCut: true, canDelete: true, canEditRichly: false, canPaste: true, canRedo: false, canSelectAll: true, canUndo: false };

function params(overrides: Partial<Parameters<typeof buildPageContextMenuTemplate>[0]> = {}): Parameters<typeof buildPageContextMenuTemplate>[0] {
  return {
    dictionarySuggestions: [],
    editFlags,
    frameURL: "https://hh.ru/frame",
    hasImageContents: true,
    isEditable: false,
    linkText: "",
    linkURL: "",
    mediaType: "none",
    mediaFlags: { canSave: true },
    misspelledWord: "",
    pageURL: "https://hh.ru/vacancy/1",
    selectionText: "",
    srcURL: "",
    x: 17,
    y: 29,
    ...overrides,
  };
}

function actions() {
  return {
    addToDictionary: vi.fn(),
    back: vi.fn(),
    canGoBack: true,
    canGoForward: false,
    copyImage: vi.fn(),
    copyLink: vi.fn(),
    download: vi.fn(),
    forward: vi.fn(),
    inspect: vi.fn(),
    openLinkCurrent: vi.fn(),
    openLinkNewBackground: vi.fn(),
    openLinkNewForeground: vi.fn(),
    openMediaNewTab: vi.fn(),
    print: vi.fn(),
    reload: vi.fn(),
    replaceMisspelling: vi.fn(),
    savePage: vi.fn(),
    searchSelection: vi.fn(),
  };
}

function item(template: ReturnType<typeof buildPageContextMenuTemplate>, label: string) {
  const found = template.find((candidate) => candidate.label === label);
  expect(found, `missing menu item: ${label}`).toBeDefined();
  return found!;
}

function click(template: ReturnType<typeof buildPageContextMenuTemplate>, label: string): void {
  (item(template, label).click as unknown as () => void)();
}

describe("page context menu", () => {
  it("distinguishes paste-and-go from paste-and-search", () => {
    const paste = vi.fn();
    const go = buildOmniboxContextMenuTemplate("go", paste);
    const search = buildOmniboxContextMenuTemplate("search", paste);
    const disabled = buildOmniboxContextMenuTemplate(null, paste);

    (go.find((candidate) => candidate.label === "Вставить и перейти")?.click as () => void)();
    (search.find((candidate) => candidate.label === "Вставить и найти")?.click as () => void)();

    expect(paste).toHaveBeenCalledTimes(2);
    expect(go.map((candidate) => candidate.label).filter(Boolean)).toEqual([
      "Отменить", "Повторить", "Вырезать", "Копировать", "Вставить", "Вставить и перейти", "Удалить", "Выделить всё",
    ]);
    expect(search.some((candidate) => candidate.label === "Вставить и найти")).toBe(true);
    expect(disabled.some((candidate) => candidate.label?.startsWith("Вставить и"))).toBe(false);
  });

  it("builds safe link actions for current and Chromium-style background tabs", () => {
    const callbacks = actions();
    const template = buildPageContextMenuTemplate(params({ linkText: "Vacancy", linkURL: "https://hh.ru/vacancy/2" }), callbacks);

    click(template, "Открыть ссылку");
    click(template, "Открыть ссылку в новой вкладке");
    click(template, "Сохранить ссылку как…");
    click(template, "Копировать адрес ссылки");

    expect(callbacks.openLinkCurrent).toHaveBeenCalledWith("https://hh.ru/vacancy/2");
    expect(callbacks.openLinkNewBackground).toHaveBeenCalledWith("https://hh.ru/vacancy/2");
    expect(callbacks.openLinkNewForeground).not.toHaveBeenCalled();
    expect(callbacks.download).toHaveBeenCalledWith("https://hh.ru/vacancy/2");
    expect(callbacks.copyLink).toHaveBeenCalledWith("https://hh.ru/vacancy/2");
  });

  it("opens, saves, and copies an image without adding scripted media controls", () => {
    const callbacks = actions();
    const template = buildPageContextMenuTemplate(params({ mediaType: "image", srcURL: "https://hh.ru/logo.png" }), callbacks);

    click(template, "Открыть изображение в новой вкладке");
    click(template, "Сохранить изображение как…");
    click(template, "Копировать изображение");
    click(template, "Копировать адрес изображения");

    expect(callbacks.openMediaNewTab).toHaveBeenCalledWith("https://hh.ru/logo.png");
    expect(callbacks.download).toHaveBeenCalledWith("https://hh.ru/logo.png");
    expect(callbacks.copyImage).toHaveBeenCalledWith(17, 29);
    expect(callbacks.copyLink).toHaveBeenCalledWith("https://hh.ru/logo.png");
    expect(template.some((candidate) => /картинк|воспроиз|PiP/iu.test(candidate.label ?? ""))).toBe(false);
  });

  it("gates image copy and media save using native context flags", () => {
    const template = buildPageContextMenuTemplate(params({
      hasImageContents: false,
      mediaFlags: { canSave: false },
      mediaType: "image",
      srcURL: "https://hh.ru/empty.png",
    }), actions());

    expect(template.some((candidate) => candidate.label === "Сохранить изображение как…")).toBe(false);
    expect(template.some((candidate) => candidate.label === "Копировать изображение")).toBe(false);
    expect(template.some((candidate) => candidate.label === "Копировать адрес изображения")).toBe(true);
  });

  it("caps search selection at 200 characters", () => {
    const callbacks = actions();
    const template = buildPageContextMenuTemplate(params({ selectionText: `  ${"x".repeat(240)}  ` }), callbacks);
    const search = template.find((candidate) => candidate.label?.startsWith("Найти «"));

    expect(template.some((candidate) => candidate.role === "copy")).toBe(true);
    expect(search).toBeDefined();
    (search!.click as unknown as () => void)();
    expect(callbacks.searchSelection).toHaveBeenCalledWith("x".repeat(200));
  });

  it("keeps native edit roles and spelling replacements", () => {
    const callbacks = actions();
    const template = buildPageContextMenuTemplate(params({
      dictionarySuggestions: ["слово"],
      editFlags: { ...editFlags, canEditRichly: true },
      isEditable: true,
      misspelledWord: "слва",
      selectionText: "editable selection",
    }), callbacks);

    click(template, "слово");
    click(template, "Добавить в словарь");
    expect(callbacks.replaceMisspelling).toHaveBeenCalledWith("слово");
    expect(callbacks.addToDictionary).toHaveBeenCalledWith("слва");
    expect(template.some((candidate) => candidate.role === "undo" && candidate.enabled === false)).toBe(true);
    expect(template.some((candidate) => candidate.role === "paste" && candidate.enabled === true)).toBe(true);
    expect(template.some((candidate) => candidate.role === "pasteAndMatchStyle")).toBe(true);
    expect(template.some((candidate) => candidate.label?.startsWith("Найти «"))).toBe(false);
  });

  it("builds page navigation, save, reload, and print actions", () => {
    const callbacks = actions();
    const template = buildPageContextMenuTemplate(params(), callbacks);

    expect(item(template, "Назад").enabled).toBe(true);
    expect(item(template, "Вперёд").enabled).toBe(false);
    for (const label of ["Назад", "Вперёд", "Обновить страницу", "Сохранить страницу как…", "Печать…"]) click(template, label);
    expect(callbacks.back).toHaveBeenCalledOnce();
    expect(callbacks.forward).toHaveBeenCalledOnce();
    expect(callbacks.reload).toHaveBeenCalledOnce();
    expect(callbacks.savePage).toHaveBeenCalledOnce();
    expect(callbacks.print).toHaveBeenCalledOnce();
  });

  it("drops link, media, and page URL actions for unsafe schemes", () => {
    const template = buildPageContextMenuTemplate(params({
      frameURL: "data:text/html,unsafe",
      linkURL: "javascript:alert(1)",
      mediaType: "image",
      pageURL: "file:///tmp/page.html",
      srcURL: "file:///tmp/image.png",
    }), actions(), true, true);

    expect(template).toEqual([]);
  });

  it("gates Inspect Element behind allowInspect", () => {
    const callbacks = actions();
    const hidden = buildPageContextMenuTemplate(params(), callbacks, true, false);
    const visible = buildPageContextMenuTemplate(params(), callbacks, true, true);

    expect(hidden.some((candidate) => candidate.label === "Исследовать элемент")).toBe(false);
    click(visible, "Исследовать элемент");
    expect(callbacks.inspect).toHaveBeenCalledWith(17, 29);
  });

  it("opens selection search in a foreground tab when tab routing is available", () => {
    const webContents = new FakeWebContents();
    const openInTab = vi.fn();
    const remove = installPageContextMenu({} as BrowserWindow, webContents as unknown as WebContents, { openInTab });

    webContents.emit("context-menu", {}, params({ selectionText: "electron context" }) as ContextMenuParams);
    const template = electronMocks.popup.mock.lastCall?.[0] as ReturnType<typeof buildPageContextMenuTemplate>;
    click(template, "Найти «electron context»");

    expect(openInTab).toHaveBeenCalledWith("https://www.google.com/search?q=electron%20context", true);
    expect(webContents.loadURL).not.toHaveBeenCalled();
    remove();
  });

  it("offers new-tab link actions when only tab routing is available", () => {
    const webContents = new FakeWebContents();
    const openInTab = vi.fn();
    const remove = installPageContextMenu({} as BrowserWindow, webContents as unknown as WebContents, {
      includePageActions: false,
      openInTab,
    });

    webContents.emit("context-menu", {}, params({ linkURL: "https://hh.ru/vacancy/2" }) as ContextMenuParams);
    const template = electronMocks.popup.mock.lastCall?.[0] as ReturnType<typeof buildPageContextMenuTemplate>;
    expect(template.some((candidate) => candidate.label === "Открыть ссылку")).toBe(false);
    click(template, "Открыть ссылку в новой вкладке");

    expect(openInTab).toHaveBeenCalledWith("https://hh.ru/vacancy/2", false);
    remove();
  });

  it("routes page navigation through guarded callbacks and handles rejected actions", async () => {
    const webContents = new FakeWebContents();
    const navigate = vi.fn(async () => { throw new Error("blocked"); });
    const navigateTo = vi.fn(async () => { throw new Error("blocked"); });
    const remove = installPageContextMenu({} as BrowserWindow, webContents as unknown as WebContents, { navigate, navigateTo });

    webContents.emit("context-menu", {}, params({ linkURL: "https://hh.ru/vacancy/2", selectionText: "guarded search" }) as ContextMenuParams);
    const template = electronMocks.popup.mock.lastCall?.[0] as ReturnType<typeof buildPageContextMenuTemplate>;
    for (const label of ["Назад", "Вперёд", "Обновить страницу", "Открыть ссылку", "Найти «guarded search»"]) click(template, label);
    await Promise.resolve();

    expect(navigate.mock.calls).toEqual([["back"], ["forward"], ["reload"]]);
    expect(navigateTo.mock.calls).toEqual([
      ["https://hh.ru/vacancy/2"],
      ["https://www.google.com/search?q=guarded%20search"],
    ]);
    expect(webContents.navigationHistory.goBack).not.toHaveBeenCalled();
    expect(webContents.navigationHistory.goForward).not.toHaveBeenCalled();
    expect(webContents.reload).not.toHaveBeenCalled();
    expect(webContents.loadURL).not.toHaveBeenCalled();
    remove();
  });

  it("does not offer remote link navigation in shell mode", () => {
    const webContents = new FakeWebContents();
    const remove = installPageContextMenu({} as BrowserWindow, webContents as unknown as WebContents, false);

    webContents.emit("context-menu", {}, params({ linkURL: "https://hh.ru/vacancy/2" }) as ContextMenuParams);
    const template = electronMocks.popup.mock.lastCall?.[0] as ReturnType<typeof buildPageContextMenuTemplate>;

    expect(template.some((candidate) => candidate.label === "Открыть ссылку")).toBe(false);
    expect(template.some((candidate) => candidate.label === "Копировать адрес ссылки")).toBe(true);
    remove();
  });
});

class FakeWebContents extends EventEmitter {
  navigationHistory = {
    canGoBack: () => false,
    canGoForward: () => false,
    goBack: vi.fn(),
    goForward: vi.fn(),
  };
  session = { addWordToSpellCheckerDictionary: vi.fn() };
  copyImageAt = vi.fn();
  downloadURL = vi.fn();
  inspectElement = vi.fn();
  loadURL = vi.fn();
  print = vi.fn();
  reload = vi.fn();
  replaceMisspelling = vi.fn();
}
