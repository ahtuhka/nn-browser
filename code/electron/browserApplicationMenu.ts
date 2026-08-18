import { Menu, type MenuItemConstructorOptions } from "electron";
import type { BrowserHistoryEntry, BrowserTab } from "../src/desktop/contracts";

export type BrowserApplicationMenuState = {
  allowDevTools: boolean;
  canCloseTab: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  canReopenClosedTab: boolean;
  hasActivePage: boolean;
  isBookmarked?: boolean;
};

export type BrowserApplicationMenuActions = {
  about?: () => void;
  back: () => void;
  bookmarkAllTabs?: () => void;
  bookmarkPage?: () => void;
  clearBrowsingData?: () => void;
  closeTab: () => void;
  find: () => void;
  findNext?: () => void;
  findPrevious?: () => void;
  forceReload?: () => void;
  forward: () => void;
  newPrivateWindow?: () => void;
  newTab: () => void;
  newTabGroup?: () => void;
  newWindow?: () => void;
  openBookmarks?: () => void;
  openDownloads?: () => void;
  openExtensions?: () => void;
  openHelp?: () => void;
  openHistory?: () => void;
  openPasswords?: () => void;
  openProfiles?: () => void;
  openSettings?: () => void;
  openTabGroups?: () => void;
  print: () => void;
  reload: () => void;
  reopenClosedTab?: () => void;
  savePage?: () => void;
  toggleBookmarksBar?: () => void;
  toggleDevTools?: () => void;
  toggleFullscreen: () => void;
  translatePage?: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  zoomReset: () => void;
};

export function buildBrowserApplicationMenuTemplate(state: BrowserApplicationMenuState, actions: BrowserApplicationMenuActions): MenuItemConstructorOptions[] {
  const active = state.hasActivePage;
  return [
    {
      label: "Файл",
      submenu: [
        { label: "Новая вкладка", accelerator: "CmdOrCtrl+T", click: actions.newTab },
        ...(actions.newTabGroup ? [{ label: "Новая группа вкладок", click: actions.newTabGroup }] : []),
        ...(actions.newWindow ? [{ label: "Новое окно", accelerator: "CmdOrCtrl+N", click: actions.newWindow }] : []),
        ...(actions.newPrivateWindow ? [{ label: "Новое приватное окно", accelerator: "CmdOrCtrl+Shift+N", click: actions.newPrivateWindow }] : []),
        { type: "separator" },
        ...(actions.savePage ? [{ label: "Сохранить страницу как…", accelerator: "CmdOrCtrl+S", enabled: active, click: actions.savePage }] : []),
        { label: "Печать…", accelerator: "CmdOrCtrl+P", enabled: active, click: actions.print },
        { type: "separator" },
        { label: "Закрыть вкладку", accelerator: "CmdOrCtrl+W", enabled: state.canCloseTab, click: actions.closeTab },
        { label: "Закрыть окно", role: "close", accelerator: "CmdOrCtrl+Shift+W" },
        { label: "Выход", role: "quit" },
      ],
    },
    {
      label: "Правка",
      submenu: [
        { label: "Отменить", role: "undo" },
        { label: "Повторить", role: "redo" },
        { type: "separator" },
        { label: "Вырезать", role: "cut" },
        { label: "Копировать", role: "copy" },
        { label: "Вставить", role: "paste" },
        { label: "Выделить всё", role: "selectAll" },
        { type: "separator" },
        { label: "Найти на странице", accelerator: "CmdOrCtrl+F", enabled: active, click: actions.find },
        ...(actions.findNext ? [{ label: "Следующее совпадение", accelerator: "CmdOrCtrl+G", enabled: active, click: actions.findNext }] : []),
        ...(actions.findPrevious ? [{ label: "Предыдущее совпадение", accelerator: "CmdOrCtrl+Shift+G", enabled: active, click: actions.findPrevious }] : []),
      ],
    },
    {
      label: "Вид",
      submenu: [
        { label: "Обновить", accelerator: "CmdOrCtrl+R", enabled: active, click: actions.reload },
        ...(actions.forceReload ? [{ label: "Обновить без кэша", accelerator: "CmdOrCtrl+Shift+R", enabled: active, click: actions.forceReload }] : []),
        { type: "separator" },
        { label: "Уменьшить масштаб", accelerator: "CmdOrCtrl+-", enabled: active, click: actions.zoomOut },
        { label: "Увеличить масштаб", accelerator: "CmdOrCtrl+Plus", enabled: active, click: actions.zoomIn },
        { label: "Сбросить масштаб", accelerator: "CmdOrCtrl+0", enabled: active, click: actions.zoomReset },
        { type: "separator" },
        { label: "Полноэкранный режим", accelerator: "F11", click: actions.toggleFullscreen },
      ],
    },
    {
      label: "История",
      submenu: [
        { label: "Назад", accelerator: "Alt+Left", enabled: state.canGoBack, click: actions.back },
        { label: "Вперёд", accelerator: "Alt+Right", enabled: state.canGoForward, click: actions.forward },
        ...(actions.reopenClosedTab ? [{ label: "Открыть закрытую вкладку", accelerator: "CmdOrCtrl+Shift+T", enabled: state.canReopenClosedTab, click: actions.reopenClosedTab }] : []),
        { type: "separator" },
        ...(actions.openHistory ? [{ label: "История", accelerator: "CmdOrCtrl+H", click: actions.openHistory }] : []),
        ...(actions.openDownloads ? [{ label: "Загрузки", accelerator: "CmdOrCtrl+J", click: actions.openDownloads }] : []),
      ],
    },
    {
      label: "Закладки",
      visible: Boolean(actions.bookmarkPage || actions.bookmarkAllTabs || actions.openBookmarks || actions.toggleBookmarksBar),
      submenu: [
        ...(actions.bookmarkPage ? [{ label: state.isBookmarked ? "Удалить страницу из закладок" : "Добавить страницу в закладки", accelerator: "CmdOrCtrl+D", enabled: active, click: actions.bookmarkPage }] : []),
        ...(actions.bookmarkAllTabs ? [{ label: "Добавить все вкладки в закладки", accelerator: "CmdOrCtrl+Shift+D", click: actions.bookmarkAllTabs }] : []),
        ...(actions.openBookmarks ? [{ label: "Диспетчер закладок", accelerator: "CmdOrCtrl+Shift+O", click: actions.openBookmarks }] : []),
        ...(actions.toggleBookmarksBar ? [{ label: "Показать или скрыть панель закладок", accelerator: "CmdOrCtrl+Shift+B", click: actions.toggleBookmarksBar }] : []),
      ],
    },
    {
      label: "Инструменты",
      submenu: [
        ...(actions.openProfiles ? [{ label: "Профили", click: actions.openProfiles }] : []),
        ...(actions.openPasswords ? [{ label: "Пароли и автозаполнение", click: actions.openPasswords }] : []),
        ...(actions.openTabGroups ? [{ label: "Группы вкладок", click: actions.openTabGroups }] : []),
        ...(actions.openExtensions ? [{ label: "Расширения", click: actions.openExtensions }] : []),
        ...(actions.translatePage ? [{ label: "Перевести страницу", enabled: active, click: actions.translatePage }] : []),
        ...(actions.clearBrowsingData ? [{ label: "Удалить данные о просмотренных страницах…", accelerator: "CmdOrCtrl+Shift+Delete", click: actions.clearBrowsingData }] : []),
        ...(state.allowDevTools && actions.toggleDevTools ? [{ label: "Инструменты разработчика", accelerator: "CmdOrCtrl+Shift+I", enabled: active, click: actions.toggleDevTools }] : []),
        ...(actions.openSettings ? [{ type: "separator" as const }, { label: "Настройки", click: actions.openSettings }] : []),
      ],
    },
    {
      label: "Справка",
      submenu: [
        ...(actions.openHelp ? [{ label: "Справочный центр", accelerator: "F1", click: actions.openHelp }] : []),
        ...(actions.about ? [{ label: "О браузере", click: actions.about }] : []),
      ],
    },
  ];
}

export function buildNavigationHistoryMenuTemplate(
  history: BrowserHistoryEntry[],
  direction: "back" | "forward",
  navigate: (index: number) => void,
): MenuItemConstructorOptions[] {
  const current = history.find((entry) => entry.current);
  if (!current) return [];
  return history
    .filter((entry) => direction === "back" ? entry.index < current.index : entry.index > current.index)
    .sort((left, right) => direction === "back" ? right.index - left.index : left.index - right.index)
    .slice(0, 20)
    .map((entry) => ({
      label: compactMenuLabel(entry.title || entry.url),
      sublabel: entry.url,
      click: () => navigate(entry.index),
    }));
}

export function buildTabSearchMenuTemplate(
  tabs: BrowserTab[],
  selectedTabId: string | null,
  select: (tabId: string) => void,
): MenuItemConstructorOptions[] {
  return tabs.map((tab) => ({
    label: compactMenuLabel(tab.title || tab.url || "Новая вкладка"),
    sublabel: tab.url,
    type: "radio",
    checked: tab.id === selectedTabId,
    click: () => select(tab.id),
  }));
}

function compactMenuLabel(value: string): string {
  const normalized = value.replace(/\s+/gu, " ").trim();
  return normalized.length > 72 ? `${normalized.slice(0, 71)}…` : normalized;
}

export function createBrowserApplicationMenu(state: BrowserApplicationMenuState, actions: BrowserApplicationMenuActions): Menu {
  return Menu.buildFromTemplate(buildBrowserApplicationMenuTemplate(state, actions));
}
