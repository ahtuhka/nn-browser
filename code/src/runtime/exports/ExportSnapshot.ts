export type ExportSnapshot = {
  exportKind: string;
  sessionId: string;
  generatedAt: string;
  fileName: string;
  format: "xlsx" | "tab_delimited_csv" | "txt" | "json" | "md";
  content: string;
};
