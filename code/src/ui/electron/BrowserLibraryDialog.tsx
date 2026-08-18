import { useEffect, useRef, useState, type ReactNode } from "react";
import { Download, ExternalLink, FolderOpen, History, Pause, Play, Search, Star, Trash2, X } from "lucide-react";

import type { BrowserDownloadRecord, BrowserLibraryAction, BrowserLibraryPage, BrowserLibrarySection } from "../../desktop/contracts";

export type { BrowserLibrarySection } from "../../desktop/contracts";

const PAGE_SIZE = 50;

const libraryTabId = (section: BrowserLibrarySection) => `browser-library-tab-${section}`;
const libraryPanelId = (section: BrowserLibrarySection) => `browser-library-panel-${section}`;

export function BrowserLibraryDialog({ section, selectedSpaceId, refreshSignal, onSectionChange, onClose, onRequestPageFocus }: {
  section: BrowserLibrarySection | null;
  selectedSpaceId: string | null;
  refreshSignal?: unknown;
  onSectionChange: (section: BrowserLibrarySection) => void;
  onClose: () => void;
  onRequestPageFocus?: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const [page, setPage] = useState<BrowserLibraryPage | null>(null);
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [reloadVersion, setReloadVersion] = useState(0);
  const panelRef = useRef<HTMLElement>(null);
  const restorePanelFocusRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (section && !dialog.open) {
      const activeElement = document.activeElement;
      openerRef.current = activeElement instanceof HTMLElement && activeElement !== document.body ? activeElement : null;
      dialog.show();
      requestAnimationFrame(() => dialog.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')?.focus());
    }
    if (!section) {
      if (dialog.open) dialog.close();
      openerRef.current = null;
      setPage(null);
      setMessage(null);
      setQuery("");
      setDebouncedQuery("");
      setOffset(0);
      return;
    }
  }, [section]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setOffset(0);
      setDebouncedQuery(query);
    }, 180);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!section) return;
    let alive = true;
    setLoading(true);
    void window.nnDesktop.manageBrowserLibrary({ type: "list", section, query: debouncedQuery, offset, limit: PAGE_SIZE }).then((result) => {
      if (!alive) return;
      if (!result.ok) setMessage(result.error.message);
      else if (result.value.page) {
        setPage(result.value.page);
        if (restorePanelFocusRef.current) {
          restorePanelFocusRef.current = false;
          requestAnimationFrame(() => panelRef.current?.focus());
        }
      } else setMessage("Библиотека вернула пустой ответ.");
    }).catch(() => { if (alive) setMessage("Не удалось открыть локальную библиотеку браузера."); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [section, debouncedQuery, offset, refreshSignal, reloadVersion]);

  const run = async (action: BrowserLibraryAction) => {
    if (pending) return;
    setPending(true);
    setMessage(null);
    try {
      const result = await window.nnDesktop.manageBrowserLibrary(action);
      if (!result.ok) setMessage(result.error.message);
      else {
        restorePanelFocusRef.current = true;
        setReloadVersion((value) => value + 1);
      }
    } catch {
      setMessage("NN Browser не отвечает. Попробуйте ещё раз.");
    } finally {
      setPending(false);
    }
  };

  const close = (restoreFocus = true) => {
    const opener = openerRef.current;
    openerRef.current = null;
    if (dialogRef.current?.open) dialogRef.current.close();
    setPage(null);
    setMessage(null);
    setQuery("");
    onClose();
    if (restoreFocus && opener?.isConnected) requestAnimationFrame(() => opener.focus());
  };

  const openInTab = async (url: string, spaceId: string | null) => {
    if (!spaceId) {
      setMessage("Сначала откройте аккаунт, в котором должна появиться вкладка.");
      return;
    }
    setPending(true);
    setMessage(null);
    try {
      const result = await window.nnDesktop.manageTabs({ type: "new", spaceId, url });
      if (!result.ok) setMessage(result.error.message);
      else {
        close(false);
        if (onRequestPageFocus) requestAnimationFrame(onRequestPageFocus);
      }
    } catch {
      setMessage("Не удалось открыть страницу. Попробуйте ещё раз.");
    } finally {
      setPending(false);
    }
  };

  const normalizedQuery = debouncedQuery.trim();
  return (
    <dialog
      ref={dialogRef}
      className="browser-library-dialog"
      aria-labelledby="browser-library-title"
      onCancel={(event) => { event.preventDefault(); if (!pending) close(); }}
      onKeyDown={(event) => { if (event.key === "Escape" && !pending) { event.preventDefault(); close(); } }}
    >
      <header>
        <div>
          <h2 id="browser-library-title">Библиотека браузера</h2>
          <p>История, закладки и загрузки хранятся локально</p>
        </div>
        <button type="button" aria-label="Закрыть библиотеку" disabled={pending} onClick={() => close()}><X aria-hidden="true" size={19} /></button>
      </header>
      <nav
        className="browser-library-tabs"
        role="tablist"
        aria-label="Раздел библиотеки"
        onKeyDown={(event) => {
          if (!section || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const sections: BrowserLibrarySection[] = ["history", "bookmarks", "downloads"];
          const current = sections.indexOf(section);
          const index = event.key === "Home" ? 0 : event.key === "End" ? sections.length - 1 : (current + (event.key === "ArrowRight" ? 1 : -1) + sections.length) % sections.length;
          onSectionChange(sections[index]);
          requestAnimationFrame(() => dialogRef.current?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')?.focus());
        }}
      >
        <LibraryTab section="history" active={section === "history"} icon={<History aria-hidden="true" size={17} />} label="История" onClick={() => onSectionChange("history")} />
        <LibraryTab section="bookmarks" active={section === "bookmarks"} icon={<Star aria-hidden="true" size={17} />} label="Закладки" onClick={() => onSectionChange("bookmarks")} />
        <LibraryTab section="downloads" active={section === "downloads"} icon={<Download aria-hidden="true" size={17} />} label="Загрузки" onClick={() => onSectionChange("downloads")} />
      </nav>
      <label className="browser-library-search" htmlFor="browser-library-search-input">
        <Search aria-hidden="true" size={17} />
        <span className="visually-hidden">Поиск в библиотеке</span>
        <input id="browser-library-search-input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Искать в этом разделе" type="search" />
      </label>
      {message ? <p className="browser-library-message" role="status">{message}</p> : null}
      <div className="browser-library-content">
        <section
          ref={panelRef}
          id={libraryPanelId(section ?? "history")}
          role="tabpanel"
          aria-labelledby={libraryTabId(section ?? "history")}
          aria-busy={loading}
          tabIndex={0}
        >
          {(!page || page.section !== section) && loading ? <p className="browser-library-empty">Загружаем локальные данные…</p> : null}
          {page?.section === "history" && section === "history" ? <>
            <div className="browser-library-section-heading">
              <span>{normalizedQuery ? `${page.total} найдено` : page.total ? `${page.total} посещений` : "История пуста"}</span>
              <button type="button" className="browser-library-danger" disabled={pending || page.total === 0} onClick={() => void run({ type: "clear-history" })}><Trash2 aria-hidden="true" size={16} /> Очистить</button>
            </div>
            {page.items.length ? <ul className="browser-library-list">{page.items.map((visit) => (
              <li key={visit.id}>
                <button type="button" className="browser-library-open" disabled={pending} onClick={() => void openInTab(visit.url, visit.spaceId)}>
                  <span><strong>{visit.title || visit.url}</strong><small>{hostLabel(visit.url)} · {formatDate(visit.visitedAt)}</small></span>
                  <ExternalLink aria-hidden="true" size={16} />
                </button>
                <button type="button" className="browser-library-icon browser-library-danger" aria-label={`Удалить из истории ${visit.title || visit.url}`} disabled={pending} onClick={() => void run({ type: "remove-history", visitId: visit.id })}><Trash2 aria-hidden="true" size={16} /></button>
              </li>
            ))}</ul> : <EmptyState icon={<History aria-hidden="true" size={28} />} title={normalizedQuery ? "Ничего не найдено" : "Посещённых страниц пока нет"} text={normalizedQuery ? "Измените запрос или очистите строку поиска." : "Открытые сайты появятся здесь автоматически."} />}
          </> : null}
          {page?.section === "bookmarks" && section === "bookmarks" ? <>
            {page.items.length ? <ul className="browser-library-list">{page.items.map((bookmark) => (
              <li key={bookmark.id}>
                <button type="button" className="browser-library-open" disabled={pending || !selectedSpaceId} onClick={() => void openInTab(bookmark.url, selectedSpaceId)}>
                  <span><strong>{bookmark.title || bookmark.url}</strong><small>{hostLabel(bookmark.url)}</small></span>
                  <ExternalLink aria-hidden="true" size={16} />
                </button>
                <button type="button" className="browser-library-icon browser-library-danger" aria-label={`Удалить закладку ${bookmark.title || bookmark.url}`} disabled={pending} onClick={() => void run({ type: "remove-bookmark", bookmarkId: bookmark.id })}><Trash2 aria-hidden="true" size={16} /></button>
              </li>
            ))}</ul> : <EmptyState icon={<Star aria-hidden="true" size={28} />} title={normalizedQuery ? "Ничего не найдено" : "Закладок пока нет"} text={normalizedQuery ? "Измените запрос или очистите строку поиска." : "Добавьте текущую страницу звёздочкой в адресной строке или нажмите Ctrl+D."} />}
            {!selectedSpaceId && page.total ? <p className="browser-library-hint">Откройте аккаунт, чтобы открыть закладку в новой вкладке.</p> : null}
          </> : null}
          {page?.section === "downloads" && section === "downloads" ? (
            page.items.length ? <ul className="browser-library-list browser-download-list">{page.items.map((download) => (
              <DownloadRow key={download.id} download={download} pending={pending} onAction={run} />
            ))}</ul> : <EmptyState icon={<Download aria-hidden="true" size={28} />} title={normalizedQuery ? "Ничего не найдено" : "Загрузок пока нет"} text={normalizedQuery ? "Измените запрос или очистите строку поиска." : "Файлы, скачанные из ваших аккаунтов, появятся здесь."} />
          ) : null}
          {page?.section === section && page.total > PAGE_SIZE ? <nav className="browser-library-pagination" aria-label="Страницы библиотеки">
            <button type="button" disabled={pending || loading || page.offset === 0} onClick={() => setOffset(Math.max(0, page.offset - page.limit))}>Назад</button>
            <span>{page.total ? `${page.offset + 1}–${page.offset + page.items.length} из ${page.total}` : "0"}</span>
            <button type="button" disabled={pending || loading || page.nextOffset === null} onClick={() => { if (page.nextOffset !== null) setOffset(page.nextOffset); }}>Дальше</button>
          </nav> : null}
        </section>
      </div>
    </dialog>
  );
}

function LibraryTab({ section, active, icon, label, onClick }: { section: BrowserLibrarySection; active: boolean; icon: ReactNode; label: string; onClick: () => void }) {
  return <button id={libraryTabId(section)} type="button" role="tab" aria-controls={libraryPanelId(section)} aria-selected={active} tabIndex={active ? 0 : -1} onClick={onClick}>{icon}<span>{label}</span></button>;
}

function EmptyState({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return <div className="browser-library-empty">{icon}<strong>{title}</strong><p>{text}</p></div>;
}

function DownloadRow({ download, pending, onAction }: {
  download: BrowserDownloadRecord;
  pending: boolean;
  onAction: (action: BrowserLibraryAction) => Promise<void>;
}) {
  const progressing = download.state === "progressing";
  const progress = download.totalBytes > 0 ? Math.min(100, Math.round(download.receivedBytes / download.totalBytes * 100)) : null;
  return (
    <li>
      <div className="browser-download-copy">
        <strong>{download.filename}</strong>
        <small>{downloadState(download)} · {formatBytes(download.receivedBytes)}{download.totalBytes > 0 ? ` из ${formatBytes(download.totalBytes)}` : ""}</small>
        {progressing && progress !== null ? <progress value={progress} max={100} aria-label={`Загружено ${progress}%`} /> : null}
      </div>
      <div className="browser-download-actions">
        {progressing ? <>
          {download.isPaused
            ? <button type="button" className="browser-library-icon" aria-label="Продолжить загрузку" disabled={pending} onClick={() => void onAction({ type: "download", downloadId: download.id, action: "resume" })}><Play aria-hidden="true" size={16} /></button>
            : <button type="button" className="browser-library-icon" aria-label="Приостановить загрузку" disabled={pending} onClick={() => void onAction({ type: "download", downloadId: download.id, action: "pause" })}><Pause aria-hidden="true" size={16} /></button>}
          <button type="button" className="browser-library-icon browser-library-danger" aria-label="Отменить загрузку" disabled={pending} onClick={() => void onAction({ type: "download", downloadId: download.id, action: "cancel" })}><X aria-hidden="true" size={16} /></button>
        </> : <>
          <button type="button" className="browser-library-icon" aria-label="Открыть файл" disabled={pending || !download.filePath || download.state !== "completed"} onClick={() => void onAction({ type: "open-download", downloadId: download.id })}><ExternalLink aria-hidden="true" size={16} /></button>
          <button type="button" className="browser-library-icon" aria-label="Показать в папке" disabled={pending || !download.filePath} onClick={() => void onAction({ type: "show-download", downloadId: download.id })}><FolderOpen aria-hidden="true" size={16} /></button>
          <button type="button" className="browser-library-icon browser-library-danger" aria-label="Убрать из списка" disabled={pending} onClick={() => void onAction({ type: "remove-download", downloadId: download.id })}><Trash2 aria-hidden="true" size={16} /></button>
        </>}
      </div>
    </li>
  );
}

function downloadState(download: BrowserDownloadRecord): string {
  if (download.state === "progressing") return download.isPaused ? "Приостановлено" : "Скачивается";
  if (download.state === "completed") return "Готово";
  if (download.state === "cancelled") return "Отменено";
  return "Прервано";
}

function hostLabel(value: string): string {
  try { return new URL(value).hostname; } catch { return value; }
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function formatBytes(value: number): string {
  if (value < 1_024) return `${value} Б`;
  if (value < 1_048_576) return `${(value / 1_024).toFixed(value < 10_240 ? 1 : 0)} КБ`;
  if (value < 1_073_741_824) return `${(value / 1_048_576).toFixed(value < 10_485_760 ? 1 : 0)} МБ`;
  return `${(value / 1_073_741_824).toFixed(1)} ГБ`;
}
