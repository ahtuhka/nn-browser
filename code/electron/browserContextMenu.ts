import { clipboard, Menu, type BrowserWindow, type ContextMenuParams, type MenuItemConstructorOptions, type WebContents } from "electron";

import { isAllowedSpaceUrl } from "../src/desktop/contracts";

type PageContextMenuParams = Pick<ContextMenuParams,
  "dictionarySuggestions" | "editFlags" | "frameURL" | "hasImageContents" | "isEditable" | "linkText" | "linkURL" | "mediaType" | "misspelledWord" | "pageURL" | "selectionText" | "srcURL" | "x" | "y"
> & { mediaFlags: Pick<ContextMenuParams["mediaFlags"], "canSave"> };

type PageContextMenuActions = {
  addToDictionary: (word: string) => void;
  back: () => void;
  canGoBack: boolean;
  canGoForward: boolean;
  copyImage: (x: number, y: number) => void;
  copyLink: (url: string) => void;
  download: (url: string) => void;
  forward: () => void;
  inspect?: (x: number, y: number) => void;
  openLinkCurrent?: (url: string) => void;
  openLinkNewBackground?: (url: string) => void;
  openLinkNewForeground?: (url: string) => void;
  openMediaNewTab?: (url: string) => void;
  print: () => void;
  reload: () => void;
  replaceMisspelling: (word: string) => void;
  savePage?: () => void;
  searchSelection?: (text: string) => void;
};

export type PageContextMenuInstallOptions = {
  allowInspect?: boolean;
  includePageActions?: boolean;
  includeLinkNavigation?: boolean;
  navigate?: (action: "back" | "forward" | "reload") => void | Promise<void>;
  navigateTo?: (url: string) => void | Promise<void>;
  openInTab?: (url: string, foreground: boolean) => void | Promise<void>;
  savePage?: (webContents: WebContents) => void | Promise<void>;
};

export function buildOmniboxContextMenuTemplate(pasteAction: "go" | "search" | null, paste: () => void): MenuItemConstructorOptions[] {
  return [
    { label: "Отменить", role: "undo" },
    { label: "Повторить", role: "redo" },
    { type: "separator" },
    { label: "Вырезать", role: "cut" },
    { label: "Копировать", role: "copy" },
    { label: "Вставить", role: "paste" },
    ...(pasteAction ? [{ label: pasteAction === "go" ? "Вставить и перейти" : "Вставить и найти", click: paste } satisfies MenuItemConstructorOptions] : []),
    { label: "Удалить", role: "delete" },
    { type: "separator" },
    { label: "Выделить всё", role: "selectAll" },
  ];
}

export function buildPageContextMenuTemplate(params: PageContextMenuParams, actions: PageContextMenuActions, includePageActions = true, allowInspect = false, includeLinkNavigation = true): MenuItemConstructorOptions[] {
  const sections: MenuItemConstructorOptions[][] = [];
  if (params.misspelledWord && params.dictionarySuggestions.length) {
    sections.push(params.dictionarySuggestions.slice(0, 5).map((word) => ({ label: word, click: () => actions.replaceMisspelling(word) })));
  }
  if (params.misspelledWord) sections.push([{ label: "Добавить в словарь", click: () => actions.addToDictionary(params.misspelledWord) }]);
  if (params.linkURL && isAllowedSpaceUrl(params.linkURL)) {
    sections.push([
      ...(includeLinkNavigation ? [
        ...(actions.openLinkCurrent ? [{ label: "Открыть ссылку", click: () => actions.openLinkCurrent!(params.linkURL) }] : []),
        ...(actions.openLinkNewBackground || actions.openLinkNewForeground ? [{
          label: "Открыть ссылку в новой вкладке",
          click: () => (actions.openLinkNewBackground ?? actions.openLinkNewForeground)!(params.linkURL),
        }] : []),
      ] : []),
      { label: "Сохранить ссылку как…", click: () => actions.download(params.linkURL) },
      { label: "Копировать адрес ссылки", click: () => actions.copyLink(params.linkURL) },
    ]);
  }
  if (params.srcURL && params.mediaType !== "none" && isAllowedSpaceUrl(params.srcURL)) {
    const mediaName = params.mediaType === "image" ? "изображение" : params.mediaType === "audio" ? "аудио" : params.mediaType === "video" ? "видео" : "файл";
    sections.push([
      ...(actions.openMediaNewTab ? [{ label: `Открыть ${mediaName} в новой вкладке`, click: () => actions.openMediaNewTab!(params.srcURL) }] : []),
      ...(params.mediaFlags.canSave ? [{ label: `Сохранить ${mediaName} как…`, click: () => actions.download(params.srcURL) }] : []),
      ...(params.mediaType === "image" && params.hasImageContents ? [{ label: "Копировать изображение", click: () => actions.copyImage(params.x, params.y) }] : []),
      ...(params.mediaType === "image" ? [{ label: "Копировать адрес изображения", click: () => actions.copyLink(params.srcURL) }] : []),
    ]);
  }
  if (params.isEditable) {
    sections.push([
      { label: "Отменить", role: "undo", enabled: params.editFlags.canUndo },
      { label: "Повторить", role: "redo", enabled: params.editFlags.canRedo },
      { type: "separator" },
      { label: "Вырезать", role: "cut", enabled: params.editFlags.canCut },
      { label: "Копировать", role: "copy", enabled: params.editFlags.canCopy },
      { label: "Вставить", role: "paste", enabled: params.editFlags.canPaste },
      ...(params.editFlags.canEditRichly ? [{ label: "Вставить только текст", role: "pasteAndMatchStyle" as const, enabled: params.editFlags.canPaste }] : []),
      { label: "Удалить", role: "delete", enabled: params.editFlags.canDelete },
      { type: "separator" },
      { label: "Выделить всё", role: "selectAll", enabled: params.editFlags.canSelectAll },
    ]);
  } else if (params.selectionText.trim()) {
    const selection = params.selectionText.trim().slice(0, 200);
    const label = selection.length > 50 ? `${selection.slice(0, 49)}…` : selection;
    sections.push([
      { label: "Копировать", role: "copy" },
      ...(actions.searchSelection ? [{ label: `Найти «${label}»`, click: () => actions.searchSelection!(selection) }] : []),
    ]);
  }
  const safePage = isAllowedSpaceUrl(params.frameURL) || isAllowedSpaceUrl(params.pageURL);
  if (includePageActions && safePage) sections.push([
    { label: "Назад", enabled: actions.canGoBack, click: actions.back },
    { label: "Вперёд", enabled: actions.canGoForward, click: actions.forward },
    { label: "Обновить страницу", click: actions.reload },
    ...(actions.savePage ? [{ label: "Сохранить страницу как…", click: actions.savePage }] : []),
    { label: "Печать…", click: actions.print },
  ]);
  if (allowInspect && actions.inspect && safePage) sections.push([{ label: "Исследовать элемент", click: () => actions.inspect!(params.x, params.y) }]);
  return sections.flatMap((section, index) => index ? [{ type: "separator" as const }, ...section] : section);
}

export function installPageContextMenu(window: BrowserWindow, webContents: WebContents, options: boolean | PageContextMenuInstallOptions = true): () => void {
  const { allowInspect = false, includePageActions = true, includeLinkNavigation = true, navigate, navigateTo, openInTab, savePage } = typeof options === "boolean" ? { includePageActions: options, includeLinkNavigation: options } : options;
  const listener = (_event: Electron.Event, params: ContextMenuParams) => {
    const history = webContents.navigationHistory;
    const template = buildPageContextMenuTemplate(params, {
      addToDictionary: (word) => { webContents.session.addWordToSpellCheckerDictionary(word); },
      back: () => { if (navigate) runAction(() => navigate("back")); },
      canGoBack: history.canGoBack(),
      canGoForward: history.canGoForward(),
      copyImage: (x, y) => webContents.copyImageAt(x, y),
      copyLink: (url) => clipboard.writeText(url),
      download: (url) => webContents.downloadURL(url),
      forward: () => { if (navigate) runAction(() => navigate("forward")); },
      inspect: allowInspect ? (x, y) => webContents.inspectElement(x, y) : undefined,
      openLinkCurrent: navigateTo ? (url) => runAction(() => navigateTo(url)) : undefined,
      openLinkNewBackground: openInTab ? (url) => runAction(() => openInTab(url, false)) : undefined,
      openLinkNewForeground: openInTab ? (url) => runAction(() => openInTab(url, true)) : undefined,
      openMediaNewTab: openInTab ? (url) => runAction(() => openInTab(url, false)) : undefined,
      print: () => { webContents.print({ printBackground: true }); },
      reload: () => { if (navigate) runAction(() => navigate("reload")); },
      replaceMisspelling: (word) => webContents.replaceMisspelling(word),
      savePage: savePage ? () => runAction(() => savePage(webContents)) : undefined,
      searchSelection: includePageActions && (openInTab || navigateTo) ? (text) => {
        const url = `https://www.google.com/search?q=${encodeURIComponent(text)}`;
        if (openInTab) runAction(() => openInTab(url, true));
        else if (navigateTo) runAction(() => navigateTo(url));
      } : undefined,
    }, includePageActions && Boolean(navigate), allowInspect, includeLinkNavigation && Boolean(navigateTo || openInTab));
    if (!template.length) return;
    Menu.buildFromTemplate(template).popup({
      window,
      frame: params.frame ?? undefined,
      sourceType: params.menuSourceType,
    });
  };
  webContents.on("context-menu", listener);
  return () => webContents.removeListener("context-menu", listener);
}

function runAction(action: () => void | Promise<void>): void {
  try {
    void Promise.resolve(action()).catch(() => undefined);
  } catch {
    // Context-menu actions cannot surface synchronous callback failures.
  }
}
