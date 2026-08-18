import type { ResultsProjectionRecord } from "./ResultsProjectionRecord";
import { USER_FACING_RESULTS_XLSX_COLUMNS, type UserFacingResultsXlsxColumn, NORMAL_USER_SPREADSHEET_SHEET_NAME } from "./ResultsExportField";

export type ResultsExportSnapshot = {
  sheetName: typeof NORMAL_USER_SPREADSHEET_SHEET_NAME;
  columns: readonly UserFacingResultsXlsxColumn[];
  rows: Array<Record<UserFacingResultsXlsxColumn, string>>;
  generatedAt: string;
  delimiter: "tab";
};

export function buildResultsExportSnapshot(resultRows: ResultsProjectionRecord[], generatedAt: string): ResultsExportSnapshot {
  return {
    sheetName: NORMAL_USER_SPREADSHEET_SHEET_NAME,
    columns: USER_FACING_RESULTS_XLSX_COLUMNS,
    rows: resultRows.map((row) => {
      const output = {} as Record<UserFacingResultsXlsxColumn, string>;
      for (const column of USER_FACING_RESULTS_XLSX_COLUMNS) {
        const value = row[column];
        output[column] = value === undefined || value === null ? "" : String(value);
      }
      return output;
    }),
    generatedAt,
    delimiter: "tab",
  };
}
