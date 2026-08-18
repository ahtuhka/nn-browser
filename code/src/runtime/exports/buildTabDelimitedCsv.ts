function escapeTabDelimitedCell(value: string): string {
  const normalized = value.replace(/\r?\n/g, " ").replace(/\t/g, " ").trim();
  if (normalized.includes('"')) return normalized.replace(/"/g, '""');
  return normalized;
}

export function buildTabDelimitedCsv(columns: readonly string[], rows: Array<Record<string, string>>): string {
  const header = columns.join("\t");
  const body = rows.map((row) => columns.map((column) => escapeTabDelimitedCell(row[column] ?? "")).join("\t"));
  return [header, ...body].join("\n");
}
