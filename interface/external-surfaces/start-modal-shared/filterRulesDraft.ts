import type { EmployerFilterRules } from "./filterSettingsModel"
import { employerIdFromHhInput } from "./hhSourceInputAdapter"
import { KEYWORD_MIN_MEANINGFUL_LENGTH } from "./startModalConstants"

/* START: employer and keyword filters */
export type BooleanPreviewToken = { kind: "operator" | "paren" | "payload"; label: string }

const booleanOperators = new Set(["AND", "OR", "NOT"])
const booleanConditionHint = "слово, фразу в кавычках, ID или ссылку работодателя"

export function employerIdFrom(value: string) {
  return employerIdFromHhInput(value)
}

export function normalizeEmployerNameToken(value: string) {
  return value.trim().replace(/^"|"$/g, "").replace(/\s+/g, " ")
}

export function normalizeKeywordRule(value: string) {
  return value.trim().replace(/^"|"$/g, "").replace(/\s+/g, " ").replace(/ё/g, "е").toLowerCase()
}

export function buildKeywordRule(value: string): { error?: string; rule?: string } {
  const raw = value.trim()
  const normalized = normalizeKeywordRule(raw)
  const meaningful = normalized.replace(/\*/g, "").trim()

  if (!raw) return {}
  if (meaningful.length < KEYWORD_MIN_MEANINGFUL_LENGTH) return { error: "Добавьте слово или фразу минимум из двух символов." }
  if (!/[\p{L}\p{N}]/u.test(meaningful)) return { error: "Правило должно содержать буквы или цифры." }

  return { rule: raw.replace(/^"|"$/g, "") }
}

export function normalizeOperator(value: string) {
  const upper = value.toUpperCase()
  return booleanOperators.has(upper) ? upper : value
}

export function tokenizeBoolean(input: string) {
  const tokens: string[] = []
  const pattern = /"[^"]*"|\(|\)|[^\s()]+/g
  let match: RegExpExecArray | null

  while ((match = pattern.exec(input))) tokens.push(match[0])
  return tokens
}

export function booleanPreviewTokens(query: string): BooleanPreviewToken[] {
  return tokenizeBoolean(query).map((token) => {
    const normalized = normalizeOperator(token)
    if (normalized === "(" || normalized === ")") return { kind: "paren", label: normalized }
    if (booleanOperators.has(normalized)) return { kind: "operator", label: normalized }
    const id = employerIdFrom(token)
    return { kind: "payload", label: id ? `id:${id}` : token.replace(/^"|"$/g, "") }
  })
}

export function validateBoolean(input: string): { errors: string[] } {
  const tokens = tokenizeBoolean(input)
  const errors: string[] = []
  let index = 0

  function peek() {
    return normalizeOperator(tokens[index] ?? "")
  }

  function consume(expected?: string) {
    const token = peek()
    if (expected && token !== expected) return null
    index += 1
    return token
  }

  function parseTerm(): boolean {
    const token = peek()
    if (!token) {
      errors.push(`Добавьте условие: ${booleanConditionHint}.`)
      return false
    }
    if (token === "NOT") {
      consume("NOT")
      return parseTerm()
    }
    if (token === "(") {
      consume("(")
      const ok = parseExpression()
      if (peek() !== ")") errors.push("Закройте скобку: не хватает символа ).")
      else consume(")")
      return ok
    }
    if (token === ")" || token === "AND" || token === "OR") {
      errors.push(`После оператора должно быть условие: ${booleanConditionHint}.`)
      return false
    }
    consume()
    return true
  }

  function parseExpression(): boolean {
    let ok = parseTerm()
    while (peek() === "AND" || peek() === "OR") {
      consume()
      ok = parseTerm() && ok
    }
    return ok
  }

  if (!input.trim()) return { errors: [] }
  parseExpression()
  if (index < tokens.length) errors.push(`Уберите лишний фрагмент или добавьте оператор AND/OR перед: ${tokens[index]}.`)

  return { errors: Array.from(new Set(errors)) }
}

export function validateEmployerRules(rules: EmployerFilterRules) {
  if (rules.mode !== "advanced") return []
  return validateBoolean(rules.booleanQuery).errors
}
/* END: employer and keyword filters */
