import type { ResultsTableProps } from "./results-table.types"
import { ResultsTableView } from "./ResultsTableView"
import { previewSourceFromLocation, useWorkbookRows } from "./results-workbook"

export type { CopyState, ResultRow, ResultsTableProps, ResultsTableState, ResultsTableVariant, ResultsTableViewProps, ResultsWorkbookSource } from "./results-table.types"
export { previewSourceFromLocation, ResultsTableView }

/*
  Compact Results table module.
  - The host owns the broader Results surface: workspace path/status, "Данные и хранение", diagnostics and session-data management.
  - Продуктовая интеграция должна предпочитать ResultsTableView с RuntimeTruthProjection.resultRows.
  - ResultsTable reads XLSX only for this portable-preview/import-like mode; exported XLSX must not become product truth.
*/

export function ResultsTable({ reloadToken, source, title, variant }: ResultsTableProps) {
  const data = useWorkbookRows(source, reloadToken)
  return <ResultsTableView {...data} title={title} variant={variant} />
}
