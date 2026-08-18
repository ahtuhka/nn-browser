import { describe, expect, it, vi } from "vitest";

import {
  buildBrowserApplicationMenuTemplate,
  buildNavigationHistoryMenuTemplate,
  buildTabSearchMenuTemplate,
  type BrowserApplicationMenuActions,
  type BrowserApplicationMenuState,
} from "./browserApplicationMenu";

const state: BrowserApplicationMenuState = {
  allowDevTools: false,
  canCloseTab: true,
  canGoBack: true,
  canGoForward: false,
  canReopenClosedTab: true,
  hasActivePage: true,
};

function actions(): BrowserApplicationMenuActions {
  return {
    back: vi.fn(),
    closeTab: vi.fn(),
    find: vi.fn(),
    forward: vi.fn(),
    newTab: vi.fn(),
    print: vi.fn(),
    reload: vi.fn(),
    toggleFullscreen: vi.fn(),
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    zoomReset: vi.fn(),
  };
}

function submenu(template: ReturnType<typeof buildBrowserApplicationMenuTemplate>, label: string) {
  const menu = template.find((item) => item.label === label);
  expect(menu).toBeDefined();
  return menu!.submenu as Electron.MenuItemConstructorOptions[];
}

function item(template: ReturnType<typeof buildBrowserApplicationMenuTemplate>, menu: string, label: string) {
  const found = submenu(template, menu).find((candidate) => candidate.label === label);
  expect(found, `missing ${menu} > ${label}`).toBeDefined();
  return found!;
}

describe("browser application menu", () => {
  it("maps core Chromium commands to standard accelerators", () => {
    const template = buildBrowserApplicationMenuTemplate(state, actions());

    expect(item(template, "Файл", "Новая вкладка").accelerator).toBe("CmdOrCtrl+T");
    expect(item(template, "Файл", "Закрыть вкладку").accelerator).toBe("CmdOrCtrl+W");
    expect(item(template, "Правка", "Найти на странице").accelerator).toBe("CmdOrCtrl+F");
    expect(item(template, "Вид", "Обновить").accelerator).toBe("CmdOrCtrl+R");
    expect(item(template, "Вид", "Полноэкранный режим").accelerator).toBe("F11");
    expect(item(template, "История", "Назад").accelerator).toBe("Alt+Left");
  });

  it("keeps native edit, close, and quit roles", () => {
    const template = buildBrowserApplicationMenuTemplate(state, actions());

    for (const role of ["undo", "redo", "cut", "copy", "paste", "selectAll"]) {
      expect(submenu(template, "Правка").some((candidate) => candidate.role === role)).toBe(true);
    }
    expect(item(template, "Файл", "Закрыть окно").role).toBe("close");
    expect(item(template, "Файл", "Выход").role).toBe("quit");
  });

  it("uses state to disable commands that cannot run", () => {
    const template = buildBrowserApplicationMenuTemplate({ ...state, canCloseTab: false, canGoBack: false, hasActivePage: false }, actions());

    expect(item(template, "Файл", "Закрыть вкладку").enabled).toBe(false);
    expect(item(template, "Файл", "Печать…").enabled).toBe(false);
    expect(item(template, "Вид", "Обновить").enabled).toBe(false);
    expect(item(template, "История", "Назад").enabled).toBe(false);
  });

  it("adds optional Chromium surfaces and dispatches their hooks", () => {
    const callbacks = {
      ...actions(),
      bookmarkPage: vi.fn(),
      clearBrowsingData: vi.fn(),
      newPrivateWindow: vi.fn(),
      newWindow: vi.fn(),
      openDownloads: vi.fn(),
      openHistory: vi.fn(),
      openPasswords: vi.fn(),
      reopenClosedTab: vi.fn(),
      savePage: vi.fn(),
      toggleBookmarksBar: vi.fn(),
    };
    const template = buildBrowserApplicationMenuTemplate(state, callbacks);

    for (const [menu, label, callback] of [
      ["Файл", "Новое окно", callbacks.newWindow],
      ["Файл", "Новое приватное окно", callbacks.newPrivateWindow],
      ["Файл", "Сохранить страницу как…", callbacks.savePage],
      ["История", "Открыть закрытую вкладку", callbacks.reopenClosedTab],
      ["История", "История", callbacks.openHistory],
      ["История", "Загрузки", callbacks.openDownloads],
      ["Закладки", "Добавить страницу в закладки", callbacks.bookmarkPage],
      ["Закладки", "Показать или скрыть панель закладок", callbacks.toggleBookmarksBar],
      ["Инструменты", "Пароли и автозаполнение", callbacks.openPasswords],
      ["Инструменты", "Удалить данные о просмотренных страницах…", callbacks.clearBrowsingData],
    ] as const) {
      (item(template, menu, label).click as unknown as () => void)();
      expect(callback).toHaveBeenCalledOnce();
    }
  });

  it("requires both policy and a hook before exposing DevTools", () => {
    const callbacks = { ...actions(), toggleDevTools: vi.fn() };
    const denied = buildBrowserApplicationMenuTemplate(state, callbacks);
    const allowed = buildBrowserApplicationMenuTemplate({ ...state, allowDevTools: true }, callbacks);

    expect(submenu(denied, "Инструменты").some((candidate) => candidate.label === "Инструменты разработчика")).toBe(false);
    (item(allowed, "Инструменты", "Инструменты разработчика").click as unknown as () => void)();
    expect(callbacks.toggleDevTools).toHaveBeenCalledOnce();
  });
});

describe("browser toolbar native menus", () => {
  it("orders navigation history from the current page outwards", () => {
    const navigate = vi.fn();
    const history = [
      { index: 0, title: "First", url: "https://example.com/first", current: false },
      { index: 1, title: "Second", url: "https://example.com/second", current: false },
      { index: 2, title: "Current", url: "https://example.com/current", current: true },
      { index: 3, title: "Fourth", url: "https://example.com/fourth", current: false },
      { index: 4, title: "Fifth", url: "https://example.com/fifth", current: false },
    ];

    const back = buildNavigationHistoryMenuTemplate(history, "back", navigate);
    const forward = buildNavigationHistoryMenuTemplate(history, "forward", navigate);

    expect(back.map((candidate) => candidate.label)).toEqual(["Second", "First"]);
    expect(forward.map((candidate) => candidate.label)).toEqual(["Fourth", "Fifth"]);
    (back[0].click as unknown as () => void)();
    (forward[1].click as unknown as () => void)();
    expect(navigate.mock.calls).toEqual([[1], [4]]);
  });

  it("builds a selectable native tab list with the current tab marked", () => {
    const select = vi.fn();
    const tabs = [
      { id: "tab-1", spaceId: "space-1", title: "HH вакансии", url: "https://hh.ru/search", isLoading: false, isCrashed: false, isAudioMuted: false, isAudible: false },
      { id: "tab-2", spaceId: "space-2", title: "DeepSeek", url: "https://chat.deepseek.com/a/chat/s/1", isLoading: false, isCrashed: false, isAudioMuted: false, isAudible: false },
    ];

    const template = buildTabSearchMenuTemplate(tabs, "tab-2", select);

    expect(template.map((candidate) => candidate.label)).toEqual(["HH вакансии", "DeepSeek"]);
    expect(template.map((candidate) => candidate.checked)).toEqual([false, true]);
    expect(template.every((candidate) => candidate.type === "radio")).toBe(true);
    (template[0].click as unknown as () => void)();
    expect(select).toHaveBeenCalledWith("tab-1");
  });
});
