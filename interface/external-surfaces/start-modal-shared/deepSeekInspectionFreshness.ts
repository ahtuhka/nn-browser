/*
  Как часто мастер запуска перепроверяет доступность аккаунтов DeepSeek.

  Проверка открывает страницы провайдера и потому медленная. Раньше она шла при
  каждом заходе на шаг выбора аккаунтов, поэтому обычная ходьба по мастеру —
  шаг назад, шаг вперёд — каждый раз заново тормозила запуск.

  Одной проверки на открытие мастера достаточно. Повтор нужен только если окно
  простояло открытым настолько долго, что состояние аккаунтов могло устареть
  само по себе. Кнопка «Обновить» рядом со списком — явное действие человека,
  она работает всегда и обновляет ту же отметку времени.

  Правило действует только внутри мастера запуска: в обычной работе за
  состоянием аккаунтов следит рантайм по своей логике.
*/

import { useRef, useState } from "react"

export const DEEPSEEK_INSPECTION_MAX_AGE_MS = 15 * 60_000

/** `lastInspectedAt === 0` означает «в этом мастере ещё не проверяли». */
export function shouldInspectDeepSeekAccounts(lastInspectedAt: number, now: number): boolean {
  if (lastInspectedAt <= 0) return true
  return now - lastInspectedAt >= DEEPSEEK_INSPECTION_MAX_AGE_MS
}

/** Держит отметку последней проверки и признак «проверка идёт». */
export function useDeepSeekAccountInspection(onInspect?: () => Promise<void> | void) {
  const lastInspectedAt = useRef(0)
  const [pending, setPending] = useState(false)

  async function inspect() {
    if (!onInspect) return
    lastInspectedAt.current = Date.now()
    setPending(true)
    try { await onInspect() } finally { setPending(false) }
  }

  function inspectIfStale() {
    if (shouldInspectDeepSeekAccounts(lastInspectedAt.current, Date.now())) void inspect()
  }

  return { pending, inspect, inspectIfStale }
}
