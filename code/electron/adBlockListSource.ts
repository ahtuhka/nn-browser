import { session, type Session } from "electron";
import {
  AD_BLOCK_LIST_FETCH_TIMEOUT_MS,
  AD_BLOCK_MAX_LIST_BYTES,
  type AdBlockFilterList,
} from "../src/desktop/adBlockPolicy";
import type { AdBlockListFetch } from "./adBlockFilters";

/*
  Загрузка списков блокировки.

  Изолирована в отдельной непостоянной сессии: запрос за списками не должен
  видеть куки ни одного Account Space и не должен ничего оставлять на диске.
  Идёт через сетевой стек Chromium, а не через Node — так он подчиняется
  системным настройкам прокси ровно как обычная навигация браузера.
*/

const LIST_SESSION_PARTITION = "nn-ad-block-lists";

let listSession: Session | null = null;

function requireListSession(): Session {
  /* Без `persist:` раздел живёт только в памяти процесса. */
  listSession ??= session.fromPartition(LIST_SESSION_PARTITION, { cache: false });
  return listSession;
}

export function createAdBlockListFetch(fetchSession: Session | null = null): AdBlockListFetch {
  return async (list: AdBlockFilterList): Promise<string> => {
    const url = new URL(list.url);
    if (url.protocol !== "https:" || url.username || url.password) throw new Error("ad_block_list_source_rejected");

    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), AD_BLOCK_LIST_FETCH_TIMEOUT_MS);
    timeout.unref();
    try {
      const response = await (fetchSession ?? requireListSession()).fetch(url.toString(), {
        method: "GET",
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        signal: abort.signal,
      });
      if (!response.ok) throw new Error("ad_block_list_unavailable");

      const declaredLength = Number(response.headers.get("content-length") ?? Number.NaN);
      if (Number.isFinite(declaredLength) && declaredLength > AD_BLOCK_MAX_LIST_BYTES) throw new Error("ad_block_list_too_large");

      const body = await response.arrayBuffer();
      if (body.byteLength > AD_BLOCK_MAX_LIST_BYTES) throw new Error("ad_block_list_too_large");
      return new TextDecoder("utf-8").decode(body);
    } finally {
      clearTimeout(timeout);
    }
  };
}
