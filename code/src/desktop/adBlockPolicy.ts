/*
  Сетевая блокировка рекламы: чистая политика.

  Здесь живут только решения, не требующие Electron, файловой системы и сети:
  какой набор списков берём и когда запрос вообще имеет смысл проверять. Движок
  правил и его загрузка живут в `electron/adBlockFilters.ts`.

  Продуктовая граница, ради которой этот модуль отделён: фильтр не применяется
  к страницам, с которыми работает автоматизация. DOM-ридеры читают живую
  страницу, поэтому скрытый узел или зарезанный XHR гидрации выглядел бы как
  дрейф DOM-сигнатур, а не как работа блокировщика. Account Space продуктовый
  всегда, поэтому исключение делается по документу верхнего уровня, а не по
  Space, а список выведенных из-под фильтра хостов ведётся не здесь, а в
  `automationSurfaces.ts` — там его нельзя забыть пополнить.
*/

import { isUnfilteredDocumentHost } from "./automationSurfaces";

export { isUnfilteredDocumentHost, UNFILTERED_DOCUMENT_HOST_SUFFIXES } from "./automationSurfaces";

export type AdBlockFilterList = {
  id: string;
  title: string;
  url: string;
};

/* Совпадает с `resourceType` из Electron `webRequest`; повторён здесь, чтобы
   политика не зависела ни от Electron, ни от пакета движка правил. */
export type AdBlockResourceType =
  | "mainFrame"
  | "subFrame"
  | "stylesheet"
  | "script"
  | "image"
  | "font"
  | "object"
  | "xhr"
  | "ping"
  | "cspReport"
  | "media"
  | "webSocket"
  | "other";

export type AdBlockRequestDetails = {
  requestUrl: string;
  documentUrl: string | null;
  resourceType: AdBlockResourceType;
  authenticationWindow: boolean;
};

/* Узкий порт, через который оболочка браузера видит блокировщик: одно
   синхронное решение и признак включённости, без доступа к движку. */
export type AdBlockRequestFilter = {
  isEnabled(): boolean;
  blocksRequest(details: AdBlockRequestDetails): boolean;
};

/*
  Один сопровождающий на весь набор — это осознанный выбор.

  uBlock Origin для локали RU включает одновременно AdGuard Russian и RU AdList;
  сами мейнтейнеры uBO зафиксировали, что списки независимы, несовместимы и
  вместе дают случайные поломки (uBlock-issues#749). Плюс у RU AdList есть
  задокументированная история использования списка в личных конфликтах
  сопровождающего (uBlock-issues#941). Для продаваемого продукта это
  неприемлемый источник, поэтому берём семейство AdGuard целиком: три списка
  одного мейнтейнера согласованы между собой по определению.

  AdGuard Base уже включает материал EasyList, поэтому EasyList отдельно не
  добавляем — это дало бы дублирование правил без нового покрытия.
*/
export const AD_BLOCK_FILTER_LISTS: readonly AdBlockFilterList[] = [
  { id: "adguard_base", title: "AdGuard Base", url: "https://filters.adtidy.org/extension/ublock/filters/2.txt" },
  { id: "adguard_russian", title: "AdGuard Russian", url: "https://filters.adtidy.org/extension/ublock/filters/1.txt" },
  { id: "adguard_tracking", title: "AdGuard Tracking Protection", url: "https://filters.adtidy.org/extension/ublock/filters/3.txt" },
];

export const AD_BLOCK_ENGINE_CACHE_SCHEMA_VERSION = 1;
export const AD_BLOCK_LIST_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1_000;
export const AD_BLOCK_LIST_FETCH_TIMEOUT_MS = 60_000;

/* AdGuard Base — крупнейший список набора, сейчас около 6.5 МБ. Потолок взят
   с запасом, чтобы отсечь подменённый ответ, а не живой рост списка. */
export const AD_BLOCK_MAX_LIST_BYTES = 24 * 1_024 * 1_024;

export type AdBlockSkipReason =
  | "disabled"
  | "engine_not_ready"
  | "unsupported_request_scheme"
  | "unknown_document"
  | "unfiltered_document_host"
  | "authentication_window";

export type AdBlockEvaluation =
  | { evaluate: true }
  | { evaluate: false; reason: AdBlockSkipReason };

export type AdBlockEvaluationInput = {
  enabled: boolean;
  engineReady: boolean;
  requestUrl: string;
  documentUrl: string | null;
  authenticationWindow: boolean;
};

export function isFilterableWebUrl(value: string | null | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/*
  Решение принимается по документу верхнего уровня, а не по адресу запроса:
  реклама грузится с чужих хостов, и разрешать её только потому, что источник
  сторонний, бессмысленно. Всё, что не удалось однозначно отнести к обычной
  веб-странице, пропускается без фильтрации — сломанный сайт хуже показанного
  баннера.
*/
export function evaluateAdBlockRequest(input: AdBlockEvaluationInput): AdBlockEvaluation {
  if (!input.enabled) return { evaluate: false, reason: "disabled" };
  if (!input.engineReady) return { evaluate: false, reason: "engine_not_ready" };
  if (input.authenticationWindow) return { evaluate: false, reason: "authentication_window" };
  if (!isFilterableWebUrl(input.requestUrl)) return { evaluate: false, reason: "unsupported_request_scheme" };
  if (!isFilterableWebUrl(input.documentUrl)) return { evaluate: false, reason: "unknown_document" };
  if (isUnfilteredDocumentHost(new URL(input.documentUrl as string).hostname)) {
    return { evaluate: false, reason: "unfiltered_document_host" };
  }
  return { evaluate: true };
}

export type AdBlockEngineCacheMeta = {
  schemaVersion: number;
  engineVersion: number;
  catalogueRevision: string;
  fetchedAt: number;
};

export function adBlockCatalogueRevision(lists: readonly AdBlockFilterList[] = AD_BLOCK_FILTER_LISTS): string {
  const source = lists.map((list) => `${list.id}=${list.url}`).join("\n");
  let hash = 0x811c_9dc5;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x0100_0193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export function parseAdBlockEngineCacheMeta(value: unknown): AdBlockEngineCacheMeta | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  if (
    !Number.isSafeInteger(source.schemaVersion)
    || !Number.isSafeInteger(source.engineVersion)
    || typeof source.catalogueRevision !== "string"
    || !Number.isSafeInteger(source.fetchedAt)
    || Number(source.fetchedAt) < 0
  ) return null;
  return {
    schemaVersion: Number(source.schemaVersion),
    engineVersion: Number(source.engineVersion),
    catalogueRevision: source.catalogueRevision,
    fetchedAt: Number(source.fetchedAt),
  };
}

export function isAdBlockEngineCacheUsable(
  meta: AdBlockEngineCacheMeta | null,
  expected: { engineVersion: number; catalogueRevision: string },
): boolean {
  return meta !== null
    && meta.schemaVersion === AD_BLOCK_ENGINE_CACHE_SCHEMA_VERSION
    && meta.engineVersion === expected.engineVersion
    && meta.catalogueRevision === expected.catalogueRevision;
}

export function isAdBlockEngineCacheFresh(
  meta: AdBlockEngineCacheMeta,
  now: number,
  refreshIntervalMs = AD_BLOCK_LIST_REFRESH_INTERVAL_MS,
): boolean {
  /* Метка из будущего означает переведённые часы, а не свежий кэш. */
  return meta.fetchedAt <= now && now - meta.fetchedAt < refreshIntervalMs;
}
