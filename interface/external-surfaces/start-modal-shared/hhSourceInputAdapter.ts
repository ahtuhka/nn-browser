import type { SourceInputType } from "./sourceInputModel"
import { HH_SOURCE_INPUT_SIGNATURES as S } from "./hhSourceInputSignatures"

export type HhSourceDeclaredType = "search" | "vacancy" | null | "unknown"

type HhNormalizedSource =
  | { type: Extract<SourceInputType, "hh_search_url">; url: string; vacancyId?: undefined; issue?: undefined }
  | { type: Extract<SourceInputType, "hh_vacancy_url">; url: string; vacancyId: string; issue?: undefined }
  | { type?: undefined; url?: undefined; vacancyId?: undefined; issue: string }

export function hasHhSourceUrlLike(value: string) {
  const text = value.trim()
  return S.sourceUrlLikePattern.test(text) || S.relativeSourceUrlLikePattern.test(text)
}

export function normalizeHhSourceInputUrl(value: string, declaredType: HhSourceDeclaredType): HhNormalizedSource {
  const trimmed = value.trim()
  if (!trimmed) return { issue: "Добавьте ссылку на вакансию или поиск." }
  if (declaredType === "unknown") return { issue: "В колонке type допустимы только search или vacancy." }

  try {
    const url = new URL(hhHrefFromInput(trimmed))
    if (!isHhHost(url.hostname)) return { issue: "Нужны ссылки на вакансии." }

    const vacancyMatch = url.pathname.match(S.vacancyPathPattern)
    if (vacancyMatch) {
      if (declaredType === "search") return { issue: "В type указано search, но ссылка ведет на вакансию." }
      return { type: "hh_vacancy_url", url: `${S.canonicalOrigin}/vacancy/${vacancyMatch[1]}`, vacancyId: vacancyMatch[1] }
    }

    if (url.pathname === S.searchVacancyPath) {
      if (declaredType === "vacancy") return { issue: "В type указано vacancy, но ссылка ведет на поиск." }
      url.hash = ""
      dropHhTrackingParams(url)
      return { type: "hh_search_url", url: `${S.canonicalOrigin}${url.pathname}${url.search}` }
    }
  } catch {
    return { issue: "Ссылка не читается. Нужна ссылка на вакансию или поиск." }
  }

  return { issue: "Нужна ссылка на вакансию или поиск." }
}

export function vacancyIdFromHhSourceInput(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const normalized = normalizeHhSourceInputUrl(value, "vacancy")
  return normalized.type === "hh_vacancy_url" ? normalized.vacancyId : undefined
}

export function employerIdFromHhInput(value: string) {
  const trimmed = value.trim()
  if (/^\d{2,}$/.test(trimmed)) return trimmed

  try {
    const url = new URL(hhHrefFromInput(trimmed))
    if (!isHhHost(url.hostname)) return null
    return url.pathname.match(S.employerPathPattern)?.[1] ?? null
  } catch {
    return null
  }
}

function hhHrefFromInput(trimmed: string) {
  if (trimmed.startsWith("/")) return `${S.canonicalOrigin}${trimmed}`
  if (S.hostWithPathPattern.test(trimmed)) return `https://${trimmed}`
  return trimmed
}

function isHhHost(hostname: string) {
  const host = hostname.toLowerCase()
  return host === "hh.ru" || host.endsWith(".hh.ru")
}

function dropHhTrackingParams(url: URL) {
  for (const key of Array.from(url.searchParams.keys())) {
    if (S.trackingQueryParamPrefixPattern.test(key) || S.trackingQueryKeys.has(key)) url.searchParams.delete(key)
  }
}
