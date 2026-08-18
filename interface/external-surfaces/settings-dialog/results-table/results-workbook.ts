import * as React from "react"
import { readSheet } from "read-excel-file/browser"

import type { ResultRow, ResultsTableState, ResultsWorkbookSource } from "./results-table.types"
import { norm, requiredHeaders, val } from "./results-table.schema"

declare global {
  interface Window {
    __NN_RESULTS_WORKBOOK_SOURCE__?: ResultsWorkbookSource
  }
}

export function previewSourceFromLocation(): ResultsWorkbookSource {
  const workbook = new URLSearchParams(window.location.search).get("workbook")
  if (workbook) return { kind: "url", label: workbook, url: workbook }
  if (window.__NN_RESULTS_WORKBOOK_SOURCE__) return window.__NN_RESULTS_WORKBOOK_SOURCE__

  return {
    kind: "loader",
    label: "missing_results_workbook",
    loadWorkbook: async () => null,
  }
}

async function blobFromSource(source: ResultsWorkbookSource) {
  if (source.kind === "blob") return source.blob
  if (source.kind === "loader") {
    const blob = await source.loadWorkbook()
    if (!blob) throw new Error("Нет данных")
    return blob
  }
  if (source.kind === "workspace") {
    const blob = await source.getLatestResultsWorkbook()
    if (!blob) throw new Error("Нет данных")
    return blob
  }

  const localUrl = requireLocalWorkbookUrl(source.url)
  // ALLOWED_LOCAL_ASSET_FETCH: This fetch reads a packaged extension asset or same-origin local workbook only.
  // It must not be changed to a remote URL without updating DIST_FOUNDATION_AUDIT.
  const response = await fetch(localUrl)
  if (!response.ok) throw new Error("Нет данных")
  return response.blob()
}

async function readRows(source: ResultsWorkbookSource) {
  const sheetRows = (await readSheet(await blobFromSource(source))) as unknown[][]
  if (!sheetRows.length) throw new Error("Нет данных")
  const headers = sheetRows[0].map((cell) => norm(cell).replace(/^\ufeff/, ""))
  const missing = requiredHeaders.filter((header) => !headers.includes(header))
  if (missing.length) throw new Error("Нет данных")

  const rows = sheetRows
    .slice(1)
    .map((cells) => Object.fromEntries(headers.map((header, index) => [header, norm(cells[index])])) as ResultRow)
    .filter((row) => val(row, "vacancy_title") && Object.values(row).some(Boolean))

  return { headers: headers.filter(Boolean), rows }
}

export function useWorkbookRows(source: ResultsWorkbookSource, reloadToken?: string | number) {
  const [data, setData] = React.useState<{ errorMessage: string; headers: string[]; rows: ResultRow[]; state: ResultsTableState }>({
    errorMessage: "",
    headers: [],
    rows: [],
    state: "loading",
  })

  React.useEffect(() => {
    let cancelled = false
    setData((current) => ({ ...current, state: "loading", errorMessage: "" }))
    readRows(source)
      .then((next) => !cancelled && setData({ ...next, state: "ready", errorMessage: "" }))
      .catch((error) => !cancelled && setData({ errorMessage: error instanceof Error ? error.message : "Нет данных", headers: [], rows: [], state: "error" }))
    return () => {
      cancelled = true
    }
  }, [reloadToken, source])

  return data
}

function requireLocalWorkbookUrl(url: string) {
  const absoluteUrl = new URL(url, window.location.href)
  if (absoluteUrl.origin !== window.location.origin) {
    throw new Error("Удаленные URL книг результатов запрещены в продуктовой сборке.")
  }

  return absoluteUrl.toString()
}
