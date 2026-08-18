import { APPROVED_RESULTS_EXPORT_HEADERS } from "./resultsExportSchema"

export const resultsExportHeaders = [...APPROVED_RESULTS_EXPORT_HEADERS]

export const emptyResultRows: Record<string, string>[] = []

export const emptyRuntimeTruthResultsTableProjection = {
  headers: resultsExportHeaders,
  reloadToken: "runtime-truth-results-empty-preview",
  rows: emptyResultRows,
  state: "ready" as const,
  title: "Результаты появятся после завершения сессии",
}

export const emptyResultsTableProjection = emptyRuntimeTruthResultsTableProjection
