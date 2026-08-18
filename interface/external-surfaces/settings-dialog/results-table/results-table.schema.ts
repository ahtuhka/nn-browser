import type { ResultRow } from "./results-table.types"
import { APPROVED_RESULTS_EXPORT_HEADERS } from "../../../src/model/resultsExportSchema"

export const requiredHeaders = ["vacancy_title", "vacancy_description", "response_status", "route"]

export const clientExportHeaders = [...APPROVED_RESULTS_EXPORT_HEADERS]

export const searchableHeaders = [
  "vacancy_title",
  "employer_name",
  "location",
  "salary",
  "payment_frequency",
  "work_format",
  "schedule",
  "working_hours",
  "employment",
  "experience",
  "vacancy_description",
  "route",
  "route_policy_effect",
  "fit_capsule_short",
  "selected_resume_intended",
  "selected_resume_actual",
  "cover_letter_text",
  "response_status",
  "response_outcome",
  "display_reason",
  "not_sent_reason",
  "manual_response_context",
  "attention_context",
  "pending_state",
  "blocker_context",
  "response_attempt_summary",
  "native_test_state",
  "native_test_questions_summary",
  "native_test_answer_summary",
  "native_test_manual_reason",
]

export const val = (row: ResultRow, key: string) => (row[key] ?? "").trim()
export const keep = (items: Array<string | undefined>) => items.map((item) => (item ?? "").trim()).filter(Boolean)
export const norm = (cell: unknown) => (cell instanceof Date ? cell.toISOString().slice(0, 19).replace("T", " ") : cell == null ? "" : String(cell).trim())
export const rowKey = (row: ResultRow, index: number) => val(row, "vacancy_id") || val(row, "vacancy_url") || `${val(row, "employer_id")}:${val(row, "vacancy_title")}:${index}`
export const has = (text: string, words: string[]) => words.some((word) => text.includes(word))
export const facts = (row: ResultRow, keys: string[]) => keys.map((key) => val(row, key)).join(" ").toLowerCase()
export const boolish = (text: string) => /^(1|true|yes|y|да)$/i.test(text.trim())
export const falseish = (text: string) => /^(0|false|no|n|нет)$/i.test(text.trim())
export const userExportHeaders = (headers: string[]) => clientExportHeaders.filter((header) => headers.includes(header))
export const rowSearchText = (row: ResultRow) => searchableHeaders.map((header) => val(row, header)).join(" ").toLowerCase()
