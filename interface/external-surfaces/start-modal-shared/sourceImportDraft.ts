import type { SourceColumnMapping, SourceImportDraft, SourceImportRow, SourceImportSummary, SourceInput, SourceValidationState, SessionPlanDraft } from "./sourceInputModel"
import { MAX_SOURCE_FILE_SIZE_BYTES, SUPPORTED_SOURCE_FILE_EXTENSIONS } from "./startModalConstants"
import { hasHhSourceUrlLike, normalizeHhSourceInputUrl } from "./hhSourceInputAdapter"
import { readSheet } from "read-excel-file/browser"

const SOURCE_IMPORT_ERROR_MESSAGES = {
  unsupportedFile: "Поддерживаются только CSV, TXT и XLSX.",
  tooLarge: "Файл слишком большой. Максимальный размер для стартовой модалки - 5 МБ.",
  readFailed: "Не удалось прочитать файл.",
  textNoLinks: "В TXT не найдено ссылок на вакансии или поиск. Добавьте ссылки отдельными строками или загрузите CSV/XLSX с колонкой ссылок.",
  xlsxReadFailed: "Не удалось прочитать XLSX. Сохраните таблицу как CSV/TXT или проверьте первый лист файла.",
} as const

export const emptySummary: SourceImportSummary = {
  totalRows: 0,
  validEnabled: 0,
  invalid: 0,
  disabled: 0,
  duplicate: 0,
  vacancy: 0,
  search: 0,
}

export const emptySourceImportDraft: SourceImportDraft = {
  status: "empty",
  fileName: null,
  detectedColumns: [],
  mapping: {},
  tableRows: [],
  rows: [],
  sourceInputs: [],
  validationSummary: emptySummary,
  launchKind: null,
  error: null,
}

export function createFailedSourceImportDraft(fileName: string, error: string): SourceImportDraft {
  return {
    ...emptySourceImportDraft,
    status: "failed",
    fileName,
    error,
  }
}


/* START: source import model */
const columnAliases: Record<keyof SourceColumnMapping, string[]> = {
  url: ["url", "link", "ссылка", "адрес", "вакансия", "поиск"],
  type: ["type", "тип"],
  label: ["label", "name", "title", "название", "имя"],
  enabled: ["enabled", "active", "включено", "активно"],
  notes: ["notes", "note", "comment", "комментарий", "заметки"],
  tags: ["tags", "tag", "теги"],
}

function cleanCell(value: unknown) {
  if (value instanceof Date) return value.toISOString()
  return String(value ?? "").trim()
}

function cleanHeader(value: unknown) {
  return cleanCell(value).replace(/^\uFEFF/, "").replace(/\s+/g, " ")
}

function canonical(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, " ")
}

function hasHhUrlLike(value: string) {
  return hasHhSourceUrlLike(value)
}

function isHeaderRow(row: string[]) {
  const normalized = row.map(canonical)
  return Object.values(columnAliases).some((aliases) => aliases.some((alias) => normalized.includes(alias)))
}

function detectDelimiter(text: string) {
  const sample = text.split(/\r?\n/).find((line) => line.trim()) ?? ""
  const candidates = ["\t", ";", ","]
  return candidates
    .map((delimiter) => ({ delimiter, columns: parseCsvLine(sample, delimiter).length }))
    .sort((a, b) => b.columns - a.columns)[0]?.delimiter ?? ","
}

function parseCsvLine(line: string, delimiter: string) {
  const cells: string[] = []
  let cell = ""
  let quoted = false

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    const next = line[index + 1]
    if (char === '"' && quoted && next === '"') {
      cell += '"'
      index += 1
    } else if (char === '"') quoted = !quoted
    else if (char === delimiter && !quoted) {
      cells.push(cleanCell(cell))
      cell = ""
    } else cell += char
  }

  cells.push(cleanCell(cell))
  return cells
}

function parseCsvRows(text: string) {
  const delimiter = detectDelimiter(text)
  const rows: string[][] = []
  let line = ""
  let quoted = false

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    const next = text[index + 1]
    if (char === '"' && quoted && next === '"') {
      line += '""'
      index += 1
    } else if (char === '"') {
      quoted = !quoted
      line += char
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && next === "\n") index += 1
      if (line.trim()) rows.push(parseCsvLine(line, delimiter))
      line = ""
    } else line += char
  }

  if (line.trim()) rows.push(parseCsvLine(line, delimiter))
  return rows
}

const textSourceUrlPattern = /(?:https?:\/\/)?(?:[a-z0-9-]+\.)?hh\.ru\/(?:vacancy\/\d+|search\/vacancy)(?:[^\s"'<>]*)?|\/(?:vacancy\/\d+|search\/vacancy)(?:[^\s"'<>]*)?/gi

function trimExtractedSourceUrl(value: string) {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/[),.;!?…\]]+$/g, "")
    .trim()
}

function parseTextSourceRows(text: string) {
  const matches = Array.from(text.matchAll(textSourceUrlPattern))
    .map((match) => trimExtractedSourceUrl(match[0] ?? ""))
    .filter(Boolean)

  if (!matches.length) throw new Error(SOURCE_IMPORT_ERROR_MESSAGES.textNoLinks)
  return matches.map((url) => [url])
}

function normalizeTable(rows: string[][]) {
  const nonEmptyRows = rows.filter((row) => row.some((cell) => cell.trim()))
  if (!nonEmptyRows.length) return { columns: [], tableRows: [] as Array<Record<string, string>> }

  const headered = isHeaderRow(nonEmptyRows[0])
  const columns = headered
    ? nonEmptyRows[0].map((cell, index) => cleanHeader(cell) || `column_${index + 1}`)
    : ["url", "type", "label", "enabled", "notes", "tags"].slice(0, Math.max(1, nonEmptyRows[0].length))
  const dataRows = headered ? nonEmptyRows.slice(1) : nonEmptyRows
  const tableRows = dataRows.map((row) => Object.fromEntries(columns.map((column, index) => [column, cleanCell(row[index])])) as Record<string, string>)

  return { columns, tableRows }
}

export async function parseSourceFile(file: File): Promise<SourceImportDraft> {
  try {
    const extension = file.name.split(".").pop()?.toLowerCase()
    if (!extension || !SUPPORTED_SOURCE_FILE_EXTENSIONS.includes(extension as (typeof SUPPORTED_SOURCE_FILE_EXTENSIONS)[number])) throw new Error(SOURCE_IMPORT_ERROR_MESSAGES.unsupportedFile)
    if (file.size > MAX_SOURCE_FILE_SIZE_BYTES) throw new Error(SOURCE_IMPORT_ERROR_MESSAGES.tooLarge)

    const rows = extension === "xlsx" ? await readXlsxRows(file) : extension === "txt" ? parseTextSourceRows(await readTextFile(file)) : parseCsvRows(await readTextFile(file))
    const { columns, tableRows } = normalizeTable(rows)
    const mapping = detectMapping(columns, tableRows)
    return buildSourceDraft({ status: "ready", fileName: file.name, detectedColumns: columns, mapping, tableRows, error: null })
  } catch (error) {
    return createFailedSourceImportDraft(file.name, error instanceof Error ? error.message : SOURCE_IMPORT_ERROR_MESSAGES.readFailed)
  }
}

export function applySourceColumnMapping(draft: SourceImportDraft, mapping: SourceColumnMapping): SourceImportDraft {
  return buildSourceDraft({ ...draft, status: "ready", mapping, error: null })
}

function detectMapping(columns: string[], tableRows: Array<Record<string, string>>): SourceColumnMapping {
  const mapping: SourceColumnMapping = {}

  for (const column of columns) {
    const normalized = canonical(column)
    for (const [field, aliases] of Object.entries(columnAliases) as Array<[keyof SourceColumnMapping, string[]]>) {
      if (!mapping[field] && aliases.includes(normalized)) mapping[field] = column
    }
  }

  if (!mapping.url) {
    const bestUrlColumn = columns
      .map((column) => ({ column, hits: tableRows.filter((row) => hasHhUrlLike(row[column] ?? "")).length }))
      .sort((a, b) => b.hits - a.hits)[0]
    if (bestUrlColumn?.hits) mapping.url = bestUrlColumn.column
    else if (columns.length === 1) mapping.url = columns[0]
  }

  return mapping
}

function parseEnabled(value: string) {
  const normalized = canonical(value)
  if (!normalized) return true
  if (["1", "true", "yes", "y", "да", "on", "вкл", "enabled"].includes(normalized)) return true
  if (["0", "false", "no", "n", "нет", "off", "выкл", "disabled"].includes(normalized)) return false
  return null
}

function parseDeclaredType(value: string): "search" | "vacancy" | null | "unknown" {
  const normalized = canonical(value)
  if (!normalized) return null
  if (["search", "hh_search_url", "поиск"].includes(normalized)) return "search"
  if (["vacancy", "hh_vacancy_url", "вакансия"].includes(normalized)) return "vacancy"
  return "unknown"
}

function splitTags(value: string) {
  return value
    .split(/[,;|]/)
    .map((tag) => tag.trim())
    .filter(Boolean)
}

function buildSourceDraft(base: Omit<SourceImportDraft, "rows" | "sourceInputs" | "validationSummary" | "launchKind">): SourceImportDraft {
  if (!base.mapping.url) {
    return {
      ...base,
      status: "needs_mapping",
      rows: [],
      sourceInputs: [],
      validationSummary: { ...emptySummary, totalRows: base.tableRows.length },
      launchKind: null,
      error: "Выберите колонку со ссылками.",
    }
  }

  const seen = new Set<string>()
  const rows: SourceImportRow[] = []
  const sourceInputs: SourceInput[] = []

  base.tableRows.forEach((raw, index) => {
    const rowNumber = index + 2
    const originalUrl = raw[base.mapping.url ?? ""] ?? ""
    const enabled = parseEnabled(base.mapping.enabled ? raw[base.mapping.enabled] ?? "" : "")
    const declaredType = parseDeclaredType(base.mapping.type ? raw[base.mapping.type] ?? "" : "")
    const normalized = normalizeHhSourceInputUrl(originalUrl, declaredType)
    const label = base.mapping.label ? raw[base.mapping.label] ?? "" : ""
    const notes = base.mapping.notes ? raw[base.mapping.notes] ?? "" : ""
    const tags = splitTags(base.mapping.tags ? raw[base.mapping.tags] ?? "" : "")
    let status: SourceValidationState = "valid"
    let issue = normalized.issue ?? null

    if (enabled === null) {
      status = "invalid"
      issue = "В enabled используйте пустое значение, true/false, да/нет или 1/0."
    } else if (enabled === false) {
      status = "disabled"
      issue = "Строка выключена через enabled=false."
    } else if (normalized.issue || !normalized.url || !normalized.type) {
      status = "invalid"
    } else if (seen.has(normalized.url)) {
      status = "duplicate"
      issue = "Дубликат, такая ссылка уже есть выше."
    } else {
      seen.add(normalized.url)
      sourceInputs.push({
        sourceId: `uploaded:${index + 1}`,
        type: normalized.type,
        url: normalized.url,
        label: label || (normalized.type === "hh_search_url" ? "Поиск" : "Вакансия"),
        enabled: true,
        notes,
        tags,
        importRowNumber: rowNumber,
        validationState: "valid",
        sourceAttributionKey: normalized.url,
        vacancyId: normalized.vacancyId,
        originalUrl,
      })
    }

    rows.push({
      rowNumber,
      raw,
      status,
      originalUrl,
      normalizedUrl: normalized.url ?? "",
      type: normalized.type ?? null,
      label,
      issue,
    })
  })

  const validationSummary: SourceImportSummary = {
    totalRows: rows.length,
    validEnabled: sourceInputs.length,
    invalid: rows.filter((row) => row.status === "invalid").length,
    disabled: rows.filter((row) => row.status === "disabled").length,
    duplicate: rows.filter((row) => row.status === "duplicate").length,
    vacancy: sourceInputs.filter((source) => source.type === "hh_vacancy_url").length,
    search: sourceInputs.filter((source) => source.type === "hh_search_url").length,
  }
  const launchKind =
    validationSummary.vacancy && validationSummary.search
      ? "planned_sources"
      : validationSummary.search
        ? "uploaded_search_table"
        : validationSummary.vacancy
          ? "uploaded_vacancy_table"
          : null

  return { ...base, status: "ready", rows, sourceInputs, validationSummary, launchKind, error: null }
}

export function createCurrentContextSessionPlan(): SessionPlanDraft {
  const now = new Date().toISOString()
  return {
    planId: "start-current-context",
    name: "Current vacancy source",
    createdAt: now,
    updatedAt: now,
    launchKind: "current_context",
    sources: [],
    draftSettingsRef: null,
    validationSummary: emptySummary,
    sourceStats: { sourcesTotal: 0, sourcesEnabled: 0, sourcesInvalid: 0, exactDuplicateSourceRows: 0 },
    uploadedFileName: null,
    sourceResolutionBranch: "active_hh_tab",
  }
}

export function createUploadedSourceSessionPlan(draft: SourceImportDraft): SessionPlanDraft | null {
  if (!draft.launchKind || !draft.sourceInputs.length) return null
  const now = new Date().toISOString()
  return {
    planId: `start-uploaded-sources-${now}`,
    name: draft.fileName ?? "Uploaded vacancy sources",
    createdAt: now,
    updatedAt: now,
    launchKind: draft.launchKind,
    sources: draft.sourceInputs,
    draftSettingsRef: null,
    validationSummary: draft.validationSummary,
    sourceStats: {
      sourcesTotal: draft.validationSummary.totalRows,
      sourcesEnabled: draft.validationSummary.validEnabled,
      sourcesInvalid: draft.validationSummary.invalid,
      exactDuplicateSourceRows: draft.validationSummary.duplicate,
    },
    uploadedFileName: draft.fileName,
  }
}
/* END: source import model */

/* START: source file readers */
async function readTextFile(file: File) {
  return decodeTextBytes(new Uint8Array(await file.arrayBuffer()))
}

function decodeTextBytes(bytes: Uint8Array) {
  if (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) return new TextDecoder("utf-8").decode(bytes.slice(3))
  if (bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder("utf-16le").decode(bytes.slice(2))
  if (bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder("utf-16be").decode(bytes.slice(2))

  const sampleLength = Math.min(bytes.length, 4096)
  let evenNulls = 0
  let oddNulls = 0
  for (let index = 0; index < sampleLength; index += 1) {
    if (bytes[index] !== 0) continue
    if (index % 2 === 0) evenNulls += 1
    else oddNulls += 1
  }

  if (oddNulls > sampleLength / 8 && oddNulls > evenNulls * 2) return new TextDecoder("utf-16le").decode(bytes)
  if (evenNulls > sampleLength / 8 && evenNulls > oddNulls * 2) return new TextDecoder("utf-16be").decode(bytes)
  return new TextDecoder("utf-8").decode(bytes)
}

async function readXlsxRows(file: File) {
  try {
    const rows = await readSheet(file)
    if (!rows.length) throw new Error(SOURCE_IMPORT_ERROR_MESSAGES.xlsxReadFailed)
    return rows.map((row) => row.map(cleanCell))
  } catch (error) {
    throw new Error(error instanceof Error && error.message ? error.message : SOURCE_IMPORT_ERROR_MESSAGES.xlsxReadFailed)
  }
}
/* END: source file readers */
