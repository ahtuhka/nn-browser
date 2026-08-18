import "../settings-dialog.css"
import "./results-table.css"

import * as React from "react"

import { ProductSwitch } from "../../../src/shared-ui/product-primitives"
import { Alert } from "../ui/alert"
import { Button } from "../ui/button"
import { Empty } from "../ui/empty"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "../ui/hover-card"
import { Input } from "../ui/input"
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group"
import { Spinner } from "../ui/spinner"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table"

import type { CopyState, ResultsTableViewProps } from "./results-table.types"
import { ResponseCell, VacancyCell, WorkCell } from "./ResultsTableCells"
import { download, filename, workbook } from "./results-export"
import { copyText } from "../../../src/shared-ui/copyText"
import { Icon } from "./results-icons"
import { needsManual } from "./results-display"
import { rowKey, rowSearchText, userExportHeaders, val } from "./results-table.schema"

function emptyText(total: number, manualOnly: boolean, query: string) {
  if (total === 0) return "Нет данных."
  if (manualOnly && query.trim()) return "В «Нужно внимание» ничего не найдено по этому запросу."
  if (manualOnly) return "В «Нужно внимание» сейчас пусто."
  if (query.trim()) return "По этому запросу ничего не найдено."
  return "Нет строк для показа."
}

function ResultsControls({
  manualOnly,
  query,
  rowsCount,
  setManualOnly,
  setQuery,
  visibleCount,
}: {
  manualOnly: boolean
  query: string
  rowsCount: number
  setManualOnly: (checked: boolean) => void
  setQuery: (query: string) => void
  visibleCount: number
}) {
  return (
    <div className="results-controls">
      <div className="results-count">
        {visibleCount} из {rowsCount}
      </div>
      <label className="results-manual-toggle">
        <ProductSwitch aria-label="Только ручные ответы" className="results-manual-switch" checked={manualOnly} onCheckedChange={setManualOnly} size="sm" />
        <span>Показывать только «Нужно внимание»</span>
      </label>
      <InputGroup className="results-search">
        <InputGroupAddon className="results-search-icon">
          <Icon name="search" size={17} />
        </InputGroupAddon>
        <InputGroupInput>
          <Input value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Поиск по результатам" />
        </InputGroupInput>
        {query ? (
          <InputGroupAddon>
            <Button variant="ghost" size="icon" className="results-search-clear" aria-label="Очистить поиск" onClick={() => setQuery("")}>
              <Icon name="x" size={14} />
            </Button>
          </InputGroupAddon>
        ) : null}
      </InputGroup>
    </div>
  )
}

export function ResultsTableView({ errorMessage = "", headers, onAddUnwantedEmployerRule, onAddUnwantedKeywordRule, rows, sessionId, state, title = "Результаты последней сессии", variant = "standalone" }: ResultsTableViewProps) {
  const [manualOnly, setManualOnly] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [copy, setCopy] = React.useState<{ key: string; state: Exclude<CopyState, "idle"> } | null>(null)
  const [hiddenRowKeys, setHiddenRowKeys] = React.useState<Set<string>>(() => new Set())
  const timer = React.useRef<number | null>(null)

  React.useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current)
    },
    [],
  )

  const keyedRows = React.useMemo(() => rows.map((row, index) => ({ row, stableKey: rowKey(row, index) })), [rows])
  const visible = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    return keyedRows.filter(({ row, stableKey }) => !hiddenRowKeys.has(stableKey) && (!manualOnly || needsManual(row)) && (!q || rowSearchText(row).includes(q)))
  }, [hiddenRowKeys, keyedRows, manualOnly, query])

  const exportHeaders = React.useMemo(() => userExportHeaders(headers), [headers])
  const canDownload = state === "ready" && visible.length > 0 && exportHeaders.length > 0
  const controls = (
    <ResultsControls
      manualOnly={manualOnly}
      query={query}
      rowsCount={rows.length}
      setManualOnly={setManualOnly}
      setQuery={setQuery}
      visibleCount={visible.length}
    />
  )
  const downloadActions = (
    <div className="results-download-actions">
      <Button variant="outline" size="sm" className="results-download-button" disabled={!canDownload} onClick={() => download(workbook(exportHeaders, visible.map(({ row }) => row)), filename(manualOnly, query, sessionId))}>
        <Icon name="download" size={14} />
        Скачать результаты
      </Button>
      <HoverCard openDelay={150} closeDelay={100}>
        <HoverCardTrigger asChild>
          <Button variant="ghost" size="icon" className="results-download-help" aria-label="Пояснение к скачиванию результатов">
            <Icon name="help" size={15} />
          </Button>
        </HoverCardTrigger>
        <HoverCardContent align="start" className="results-download-help-card">
          Все файлы с результатами и так находятся локально на вашем компьютере, и скачивание здесь является просто копированием того же файла в удобную для вас папку, если вы хотите поработать с ним отдельно.
        </HoverCardContent>
      </HoverCard>
    </div>
  )

  async function onCopy(letter: string, key: string) {
    let next: Exclude<CopyState, "idle"> = "copied"
    try {
      await copyText(letter)
    } catch {
      next = "failed"
    }
    setCopy({ key, state: next })
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopy(null), 1400)
  }

  return (
    <main className="results-page">
      <section className="results-shell" aria-label={title}>
        {variant === "section" ? (
          <header className="results-section-header">
            <h3 className="start-modal-section-title">{title}</h3>
          </header>
        ) : (
          <header className="results-standalone-header">
            <h1>{title}</h1>
          </header>
        )}

        <div className="results-toolbar">
          {downloadActions}
          {controls}
        </div>

        <div className="results-table-frame">
          {state === "loading" ? (
            <Empty className="results-state">
              <Spinner />
              <span>Загрузка...</span>
            </Empty>
          ) : state === "error" ? (
            <Alert className="results-state">{errorMessage || "Нет данных"}</Alert>
          ) : visible.length === 0 ? (
            <Empty className="results-state">{emptyText(rows.length, manualOnly, query)}</Empty>
          ) : (
            <Table className="results-table">
              <TableHeader>
                <TableRow>
                  <TableHead>Вакансия</TableHead>
                  <TableHead>Суть работы</TableHead>
                  <TableHead>Отклик</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map(({ row, stableKey }) => {
                  const key = stableKey
                  return (
                    <TableRow key={key} data-manual={needsManual(row)} data-status={val(row, "response_status") || "not_sent"}>
                      <TableCell>
                        <VacancyCell row={row} />
                      </TableCell>
                      <TableCell>
                        <WorkCell row={row} />
                      </TableCell>
                      <TableCell>
                        <ResponseCell
                          row={row}
                          copyState={copy?.key === key ? copy.state : "idle"}
                          onAddUnwantedEmployerRule={onAddUnwantedEmployerRule}
                          onAddUnwantedKeywordRule={onAddUnwantedKeywordRule}
                          onCopy={(letter) => onCopy(letter, key)}
                          onHide={() => setHiddenRowKeys((current) => new Set(current).add(key))}
                        />
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </div>
      </section>
    </main>
  )
}
