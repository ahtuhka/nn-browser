import "@/index.css"
import "./journal-surface-v2.css"

import * as React from "react"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { copyText } from "@/copyText"

import { count, eventLine, eventView, exportBriefJournal, formatJournalDateTime, matches, project, type JournalEntry, type RuntimeEvent, type Tab, type Tone } from "./journal-model"

type IconName = "copy" | "download" | "search" | "x"
type DialogStateProps = {
  modal?: boolean
  onOpenChange?: (open: boolean) => void
  open?: boolean
}

function Icon({ name }: { name: IconName }) {
  return (
    <svg aria-hidden="true" fill="none" focusable="false" height="15" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24" width="15">
      {name === "copy" ? <><rect width="13" height="13" x="8" y="8" rx="2" /><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" /></> : null}
      {name === "download" ? <><path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><path d="M5 21h14" /></> : null}
      {name === "search" ? <><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></> : null}
      {name === "x" ? <><path d="M18 6 6 18" /><path d="m6 6 12 12" /></> : null}
    </svg>
  )
}

function Status({ children, tone }: { children: React.ReactNode; tone: Tone }) {
  return (
    <span className="j2-status" data-tone={tone}>
      {children}
    </span>
  )
}

function Meta({ items }: { items: string[] }) {
  return items.length ? (
    <div className="j2-meta">
      {items.map((item) => <span key={item}>{item}</span>)}
    </div>
  ) : null
}

function Story({ lines }: { lines: string[] }) {
  return lines.length ? (
    <div className="j2-story">
      {lines.map((line) => <span data-role={line.startsWith("Что сделать:") || line.startsWith("Проверьте") ? "action" : line.startsWith("Время") || line.startsWith("Потерянное время") ? "time" : undefined} key={line}>{line}</span>)}
    </div>
  ) : null
}

function Details({ events }: { events: RuntimeEvent[] }) {
  return (
    <details className="j2-details">
      <summary>Показать события ({count(events.length, ["событие", "события", "событий"])})</summary>
      <div>{events.map((event) => <span key={event.id}><time dateTime={event.at}>{formatJournalDateTime(event.at)}</time> · {eventView(event).message}</span>)}</div>
    </details>
  )
}

function EntryCard({ entry }: { entry: JournalEntry }) {
  const title = entry.url ? <a href={entry.url} target="_blank" rel="noreferrer">{entry.subtitle}</a> : <strong>{entry.subtitle}</strong>
  return (
    <article className="j2-card" data-kind={entry.type}>
      <div className="j2-cardBody">
        <header className="j2-cardTop">
          <div className="j2-title">{title}</div>
          <p>{entry.detail}</p>
        </header>
        <Story lines={entry.story} />
        <Meta items={entry.meta} />
        <Details events={entry.events} />
      </div>
      <aside aria-label="Статус и время" className="j2-cardRail">
        <Status tone={entry.tone}>{entry.status}</Status>
        <time dateTime={entry.at}>{formatJournalDateTime(entry.at)}</time>
      </aside>
    </article>
  )
}

function EventCard({ event }: { event: RuntimeEvent }) {
  const view = eventView(event)
  return (
    <article className="j2-event">
      <header>
        <Status tone={view.tone}>{view.scope}</Status>
        <time dateTime={event.at}>{formatJournalDateTime(view.at)}</time>
        <strong>{view.heading}</strong>
      </header>
      <p>{view.message}</p>
      {view.context ? <span>{view.context}</span> : null}
      <Meta items={view.meta} />
    </article>
  )
}

function Empty({ loading, query }: { loading: boolean; query: string }) {
  return <div className="j2-empty">{loading ? "Загружаем данные." : query ? "По этому запросу ничего не найдено." : "Нет данных."}</div>
}

function downloadText(text: string, tab: Tab) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }))
  const link = Object.assign(document.createElement("a"), {
    download: `NN_${tab === "brief" ? "session_journal" : "event_ledger"}_${new Date().toISOString().slice(0, 16).replace("T", "_").replace(":", "-")}.txt`,
    href: url,
  })
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 800)
}

export function JournalSurfaceV2({ events, loading = false, results }: { events: RuntimeEvent[]; loading?: boolean; results?: React.ReactNode }) {
  const [tab, setTab] = React.useState<Tab>("brief")
  const [query, setQuery] = React.useState("")
  const [copyState, setCopyState] = React.useState<"idle" | "copied" | "failed">("idle")
  const copyTimer = React.useRef<number | null>(null)
  React.useEffect(() => () => { if (copyTimer.current) window.clearTimeout(copyTimer.current) }, [])
  const journal = React.useMemo(() => project(events), [events])
  const q = query.trim().toLowerCase()
  const brief = React.useMemo(() => journal.entries.filter((entry) => !q || matches(entry, q)), [journal.entries, q])
  const rawEvents = React.useMemo(() => journal.events.filter((event) => !q || matches(event, q)), [journal.events, q])
  /* На вкладке результатов копировать и скачивать нечего: у таблицы свой
     экспорт в XLSX, а текстовая выгрузка журнала к ней не относится. */
  const exportText = tab === "results" ? "" : tab === "brief" ? exportBriefJournal(journal.entries) : journal.events.map(eventLine).join("\n")
  const vacancyCount = journal.entries.filter((entry) => entry.type === "vacancy").length
  const counter = loading ? "Загрузка" : tab === "events" ? count(rawEvents.length, ["событие", "события", "событий"]) : `${count(vacancyCount, ["вакансия", "вакансии", "вакансий"])} · ${count(journal.events.length, ["событие", "события", "событий"])}`

  async function onCopy() {
    try {
      await copyText(exportText)
      setCopyState("copied")
    } catch {
      setCopyState("failed")
    }
    if (copyTimer.current) window.clearTimeout(copyTimer.current)
    copyTimer.current = window.setTimeout(() => setCopyState("idle"), 1400)
  }

  return (
    <section aria-label="Журнал" className="j2-shell">
      <header className="j2-toolbar">
        <div className="j2-heading"><h1>Журнал</h1><span>{counter}</span></div>
        <label className="j2-search">
          <Icon name="search" />
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Вакансия, событие, причина, статус..." />
          {query ? <button aria-label="Очистить поиск" onClick={() => setQuery("")} type="button"><Icon name="x" /></button> : null}
        </label>
        <div className="j2-actions">
          <Button disabled={!exportText} onClick={onCopy} size="sm" variant="outline"><Icon name="copy" />{copyState === "copied" ? "Скопировано" : copyState === "failed" ? "Не скопировано" : "Копировать"}</Button>
          <span className="sr-only" aria-live="polite">{copyState === "copied" ? "Текст скопирован." : copyState === "failed" ? "Не удалось скопировать текст. Скачайте TXT." : ""}</span>
          <Button disabled={!exportText} onClick={() => downloadText(exportText, tab)} size="sm" variant="outline"><Icon name="download" />Скачать TXT</Button>
        </div>
      </header>

      <Tabs className="j2-tabs" value={tab} onValueChange={(value) => setTab(value as Tab)}>
        <div className="j2-viewbar">
          <TabsList className="j2-tabList"><TabsTrigger value="brief">Кратко</TabsTrigger><TabsTrigger value="events">Подробно</TabsTrigger>{results ? <TabsTrigger value="results">Результаты</TabsTrigger> : null}</TabsList>
          <div className="j2-summary">{journal.summary.map((item) => <span key={item.label}><strong>{item.value}</strong> {item.label}</span>)}</div>
        </div>

        <TabsContent className="j2-content" value="brief">
          <h2>Краткий журнал сессии</h2>
          {brief.length ? <div className="j2-list">{brief.map((entry) => <EntryCard entry={entry} key={entry.id} />)}</div> : <Empty loading={loading} query={query} />}
        </TabsContent>

        <TabsContent className="j2-content" value="events">
          <h2>Подробные события</h2>
          {rawEvents.length ? <div className="j2-list j2-listDense">{rawEvents.map((event) => <EventCard event={event} key={event.id} />)}</div> : <Empty loading={loading} query={query} />}
        </TabsContent>

        {results ? (
          <TabsContent className="j2-content" value="results">
            <h2>Найденные и обработанные вакансии</h2>
            {results}
          </TabsContent>
        ) : null}
      </Tabs>
    </section>
  )
}

export function JournalSurfaceDialog({ events, loading = false, modal = true, results, onOpenChange, open }: { events: RuntimeEvent[]; loading?: boolean; results?: React.ReactNode } & DialogStateProps) {
  return (
    <Dialog modal={modal} open={open} onOpenChange={onOpenChange}>
      <DialogContent className="j2-dialogContent">
        <DialogTitle className="sr-only">Журнал сессии</DialogTitle>
        <DialogDescription className="sr-only">Краткий и подробный журнал текущей сессии NN.</DialogDescription>
        <JournalSurfaceV2 events={events} loading={loading} results={results} />
      </DialogContent>
    </Dialog>
  )
}
