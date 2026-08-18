import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ENGINE_VERSION, FiltersEngine, Request as AdBlockRequest, type ElectronRequestType } from "@ghostery/adblocker";
import {
  AD_BLOCK_ENGINE_CACHE_SCHEMA_VERSION,
  AD_BLOCK_FILTER_LISTS,
  AD_BLOCK_LIST_REFRESH_INTERVAL_MS,
  adBlockCatalogueRevision,
  evaluateAdBlockRequest,
  isAdBlockEngineCacheFresh,
  isAdBlockEngineCacheUsable,
  parseAdBlockEngineCacheMeta,
  type AdBlockEngineCacheMeta,
  type AdBlockFilterList,
  type AdBlockRequestDetails,
  type AdBlockRequestFilter,
} from "../src/desktop/adBlockPolicy";
import { writeFileAtomic } from "./atomicFile";

/*
  Движок сетевой блокировки.

  Границы, которые здесь удерживаются намеренно:

  - только сетевые правила. Косметика, скриптлеты, extended selectors, HTML
    filtering и CSP-инъекции выключены в конфигурации движка. Косметика
    потребовала бы preload на удалённых страницах, а скриптлеты — произвольного
    JS в странице; и то и другое запрещено доверенной границей продукта;
  - исключающие правила (`@@`) загружаются обязательно. Они и есть та часть
    списков, которая чинит сайты, ломающиеся от блокировки;
  - решение о блокировке всегда синхронное. `onBeforeRequest` не может ждать
    загрузку списков, поэтому до готовности движка не блокируется ничего.

  Списки скачиваются из сети — это единственное место, где браузер перестаёт
  быть полностью локальным, и пользователь предупреждён об этом подписью под
  тумблером. Ответы кэшируются сериализованным движком, поэтому обращение
  наружу происходит не чаще одного раза в сутки, а не при каждом запуске.
*/

const ENGINE_CONFIG = {
  loadNetworkFilters: true,
  loadExceptionFilters: true,
  loadCosmeticFilters: false,
  loadGenericCosmeticsFilters: false,
  loadExtendedSelectors: false,
  loadCSPFilters: false,
  enableHtmlFiltering: false,
  enableMutationObserver: false,
  enablePushInjectionsOnNavigationEvents: false,
  enableCompression: true,
  enableOptimizations: true,
  enableInMemoryCache: true,
  guessRequestTypeFromUrl: false,
} as const;

const ENGINE_FILE_NAME = "network-filters.bin";
const META_FILE_NAME = "network-filters.json";
const RETRY_AFTER_FAILURE_MS = 30 * 60 * 1_000;

export type AdBlockListFetch = (list: AdBlockFilterList) => Promise<string>;

export type AdBlockDiagnostic =
  | { kind: "ready"; source: "cache" | "network"; listCount: number }
  | { kind: "refresh_failed"; listId: string | null };

export type AdBlockFiltersOptions = {
  cacheDirectory: string;
  fetchList: AdBlockListFetch;
  lists?: readonly AdBlockFilterList[];
  now?: () => number;
  onDiagnostic?: (diagnostic: AdBlockDiagnostic) => void;
};

export class AdBlockFilters implements AdBlockRequestFilter {
  readonly #cacheDirectory: string;
  readonly #fetchList: AdBlockListFetch;
  readonly #lists: readonly AdBlockFilterList[];
  readonly #now: () => number;
  readonly #onDiagnostic: (diagnostic: AdBlockDiagnostic) => void;
  readonly #catalogueRevision: string;
  #engine: FiltersEngine | null = null;
  #enabled = false;
  #disposed = false;
  #loadInFlight: Promise<void> | null = null;
  #nextAttemptAt = 0;
  #refreshTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: AdBlockFiltersOptions) {
    this.#cacheDirectory = options.cacheDirectory;
    this.#fetchList = options.fetchList;
    this.#lists = options.lists ?? AD_BLOCK_FILTER_LISTS;
    this.#now = options.now ?? Date.now;
    this.#onDiagnostic = options.onDiagnostic ?? (() => undefined);
    this.#catalogueRevision = adBlockCatalogueRevision(this.#lists);
  }

  /*
    Выключение не только перестаёт блокировать, но и отпускает движок:
    пользователь, снявший галочку, не должен продолжать платить за него
    памятью, а следующее включение переиспользует дисковый кэш.
  */
  setEnabled(enabled: boolean): void {
    if (this.#disposed || this.#enabled === enabled) return;
    this.#enabled = enabled;
    if (!enabled) {
      this.#engine = null;
      this.#clearRefreshTimer();
      return;
    }
    void this.#ensureEngine();
  }

  isEnabled(): boolean {
    return this.#enabled;
  }

  isReady(): boolean {
    return this.#enabled && this.#engine !== null;
  }

  blocksRequest(input: AdBlockRequestDetails): boolean {
    const decision = evaluateAdBlockRequest({
      enabled: this.#enabled,
      engineReady: this.#engine !== null,
      requestUrl: input.requestUrl,
      documentUrl: input.documentUrl,
      authenticationWindow: input.authenticationWindow,
    });
    if (!decision.evaluate) return false;
    const engine = this.#engine;
    if (!engine) return false;
    try {
      return engine.match(AdBlockRequest.fromRawDetails({
        /* `AdBlockResourceType` перечисляет ровно значения Electron, а
           `ElectronRequestType` движка — те же самые. */
        type: input.resourceType satisfies ElectronRequestType,
        url: input.requestUrl,
        sourceUrl: input.documentUrl ?? undefined,
      })).match;
    } catch {
      /* Ошибка сопоставления не должна стоить пользователю страницы. */
      return false;
    }
  }

  async whenReady(): Promise<void> {
    await this.#loadInFlight;
  }

  dispose(): void {
    this.#disposed = true;
    this.#enabled = false;
    this.#engine = null;
    this.#clearRefreshTimer();
  }

  async #ensureEngine(): Promise<void> {
    if (this.#loadInFlight) return this.#loadInFlight;
    const operation = this.#load().finally(() => {
      if (this.#loadInFlight === operation) this.#loadInFlight = null;
    });
    this.#loadInFlight = operation;
    return operation;
  }

  async #load(): Promise<void> {
    if (this.#disposed || !this.#enabled) return;
    if (this.#now() < this.#nextAttemptAt) return;

    const cached = await this.#readCache();
    if (cached) {
      this.#adopt(cached.engine, "cache");
      if (isAdBlockEngineCacheFresh(cached.meta, this.#now())) {
        this.#scheduleRefresh(cached.meta.fetchedAt + AD_BLOCK_LIST_REFRESH_INTERVAL_MS - this.#now());
        return;
      }
    }

    const refreshed = await this.#refreshFromNetwork();
    if (refreshed) {
      this.#scheduleRefresh(AD_BLOCK_LIST_REFRESH_INTERVAL_MS);
      return;
    }
    /* Просроченный кэш лучше отсутствия блокировки: работаем на нём дальше. */
    this.#nextAttemptAt = this.#now() + RETRY_AFTER_FAILURE_MS;
    this.#scheduleRefresh(RETRY_AFTER_FAILURE_MS);
  }

  async #refreshFromNetwork(): Promise<boolean> {
    const sources: string[] = [];
    for (const list of this.#lists) {
      if (this.#disposed || !this.#enabled) return false;
      try {
        sources.push(await this.#fetchList(list));
      } catch {
        this.#onDiagnostic({ kind: "refresh_failed", listId: list.id });
        return false;
      }
    }
    if (this.#disposed || !this.#enabled) return false;

    let engine: FiltersEngine;
    try {
      engine = FiltersEngine.parse(sources.join("\n"), ENGINE_CONFIG);
    } catch {
      this.#onDiagnostic({ kind: "refresh_failed", listId: null });
      return false;
    }

    this.#adopt(engine, "network");
    await this.#writeCache(engine);
    this.#nextAttemptAt = 0;
    return true;
  }

  async #readCache(): Promise<{ engine: FiltersEngine; meta: AdBlockEngineCacheMeta } | null> {
    try {
      const meta = parseAdBlockEngineCacheMeta(JSON.parse(await readFile(join(this.#cacheDirectory, META_FILE_NAME), "utf8")) as unknown);
      if (!isAdBlockEngineCacheUsable(meta, { engineVersion: ENGINE_VERSION, catalogueRevision: this.#catalogueRevision })) return null;
      const engine = FiltersEngine.deserialize(await readFile(join(this.#cacheDirectory, ENGINE_FILE_NAME)));
      return { engine, meta: meta as AdBlockEngineCacheMeta };
    } catch {
      /* Повреждённый или чужой кэш просто перечитывается из сети. */
      return null;
    }
  }

  async #writeCache(engine: FiltersEngine): Promise<void> {
    const meta: AdBlockEngineCacheMeta = {
      schemaVersion: AD_BLOCK_ENGINE_CACHE_SCHEMA_VERSION,
      engineVersion: ENGINE_VERSION,
      catalogueRevision: this.#catalogueRevision,
      fetchedAt: this.#now(),
    };
    try {
      await writeFileAtomic(join(this.#cacheDirectory, ENGINE_FILE_NAME), engine.serialize());
      await writeFileAtomic(join(this.#cacheDirectory, META_FILE_NAME), `${JSON.stringify(meta, null, 2)}\n`);
    } catch {
      /* Без кэша блокировка продолжает работать, просто дороже стартует. */
    }
  }

  #adopt(engine: FiltersEngine, source: "cache" | "network"): void {
    if (this.#disposed || !this.#enabled) return;
    this.#engine = engine;
    this.#onDiagnostic({ kind: "ready", source, listCount: this.#lists.length });
  }

  #scheduleRefresh(delayMs: number): void {
    this.#clearRefreshTimer();
    if (this.#disposed || !this.#enabled) return;
    const timer = setTimeout(() => {
      this.#refreshTimer = null;
      void this.#ensureEngine();
    }, Math.max(60_000, Math.min(delayMs, AD_BLOCK_LIST_REFRESH_INTERVAL_MS)));
    timer.unref();
    this.#refreshTimer = timer;
  }

  #clearRefreshTimer(): void {
    if (this.#refreshTimer) clearTimeout(this.#refreshTimer);
    this.#refreshTimer = null;
  }
}
