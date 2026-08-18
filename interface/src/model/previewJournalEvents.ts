import type { RuntimeEvent } from "@journal-surface-v2/model"
import type { CockpitStartSnapshot } from "./cockpitUiState"
import type { RunMode } from "./cockpitRuntimeViewProjection"

type SnapshotLike = Pick<CockpitStartSnapshot, "runMode"> & Partial<CockpitStartSnapshot>

export function createPreviewJournalEvents(runMode: RunMode, snapshot?: SnapshotLike): RuntimeEvent[] {
  const snapshotRunMode = snapshot?.runMode ?? runMode
  return [
    event("e-session-start", "09:00:00", "start_or_resume", "session", "Сессия запущена", "info", { runMode: snapshotRunMode }),
    event("e-session-snapshot", "09:00:02", "session_snapshot_created", "session", "Настройки запуска сохранены", "info", { runMode: snapshotRunMode }),
    event("e-source-valid", "09:00:08", "source_validated", "source", "Источник принят", "success"),
    event("e-source-page", "09:01:04", "source_page_collected", "source", "Страница поиска собрана", "success"),
    event("e-source-done", "09:02:10", "source_collection_completed", "source", "Источник собран", "success"),
  ]
}

export function appendJournalEvent(events: RuntimeEvent[], kind: string, title: string, tone: RuntimeEvent["tone"] = "info", params: Record<string, unknown> = {}) {
  return [...events, event(`e-${kind}-${events.length + 1}`, timeNow(), kind, "session", title, tone, params)]
}

function event(id: string, at: string, kind: string, scope: RuntimeEvent["scope"], title: string, tone: RuntimeEvent["tone"], params: Record<string, unknown> = {}): RuntimeEvent {
  return { at, id, kind, params, scope, title, tone }
}

function timeNow() {
  return new Date().toLocaleTimeString("ru-RU", { hour12: false })
}
