import type { MenuItemConstructorOptions } from "electron";
import type { BrowserTab } from "../src/desktop/contracts";

type TabMenuActions = {
  close: () => void;
  closeOther: () => void;
  closeRight: () => void;
  copyUrl: () => void;
  duplicate: () => void;
  newTab: () => void;
  reload: () => void;
  toggleMuted: () => void;
};

export function buildTabContextMenuTemplate(
  tab: BrowserTab,
  position: { tabIndex: number; tabCount: number },
  actions: TabMenuActions,
): MenuItemConstructorOptions[] {
  const hasTabsRight = position.tabIndex >= 0 && position.tabIndex < position.tabCount - 1;
  return [
    { label: "Новая вкладка справа", click: actions.newTab },
    { type: "separator" },
    { label: "Перезагрузить", click: actions.reload },
    { label: "Дублировать", click: actions.duplicate },
    { label: tab.isAudioMuted ? "Включить звук на сайте" : "Выключить звук на сайте", click: actions.toggleMuted },
    { label: "Копировать адрес", enabled: Boolean(tab.url), click: actions.copyUrl },
    { type: "separator" },
    { label: "Закрыть", click: actions.close },
    { label: "Закрыть другие вкладки", enabled: position.tabCount > 1, click: actions.closeOther },
    { label: "Закрыть вкладки справа", enabled: hasTabsRight, click: actions.closeRight },
  ];
}
