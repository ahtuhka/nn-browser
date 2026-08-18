import { serializeResultsRow, type ResultsExportHeader, type ResultsExportInputRow } from "../../model/resultsExportSchema"

export type ExportRow = Record<string, string> & Record<ResultsExportHeader, string>

export function exportCockpitRows(resultRows: readonly ResultsExportInputRow[]): ExportRow[] {
  return resultRows.map((row) => serializeResultsRow(row) as ExportRow)
}
