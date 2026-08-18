import { ArrowDown, ArrowUp, LogIn, RefreshCw } from "lucide-react"
import { useState } from "react"

export type DeepSeekAccountOption = {
  spaceId: string
  label: string
  status: "ready" | "login_required" | "cooldown" | "busy" | "loading" | "unavailable"
  reason?: string
  retryAt?: string
}

export function DeepSeekAccountRoster({ accounts, onChange, onConnectAccount, onOpenAccount, onRefresh, refreshing, selectedIds }: {
  accounts: readonly DeepSeekAccountOption[]
  onChange: (spaceIds: string[]) => void
  onConnectAccount?: () => void
  onOpenAccount?: (spaceId: string) => void
  onRefresh?: () => void
  refreshing?: boolean
  selectedIds: readonly string[]
}) {
  const [announcement, setAnnouncement] = useState("")
  const selected = new Set(selectedIds)
  const move = (spaceId: string, delta: -1 | 1) => {
    const next = [...selectedIds]
    const index = next.indexOf(spaceId)
    const target = index + delta
    if (index < 0 || target < 0 || target >= next.length) return
    ;[next[index], next[target]] = [next[target], next[index]]
    onChange(next)
    setAnnouncement(`${accounts.find((account) => account.spaceId === spaceId)?.label ?? "Аккаунт"}: позиция ${target + 1} из ${next.length}`)
  }

  return (
    <section className="smp-account-step">
      <div className="smp-account-step-heading">
        <div>
          <h3>Аккаунты DeepSeek для этой сессии</h3>
          <p>Каждая новая вакансия получает следующий готовый аккаунт. Повтор одного этапа остаётся в том же аккаунте.</p>
        </div>
        {onRefresh ? <button className="smp-account-refresh" disabled={refreshing} onClick={onRefresh} type="button"><RefreshCw aria-hidden="true" className={refreshing ? "is-spinning" : undefined} size={18} />Проверить</button> : null}
      </div>
      <fieldset aria-busy={refreshing} className="smp-account-roster" disabled={refreshing}>
        <legend className="smp-sr-only">Выберите аккаунты DeepSeek и порядок ротации</legend>
        {accounts.length ? accounts.map((account) => {
          const checked = selected.has(account.spaceId)
          const order = selectedIds.indexOf(account.spaceId)
          const selectable = account.status === "ready"
          return (
            <div className={`smp-account-row status-${account.status}`} key={account.spaceId} title={account.label}>
              <label className="smp-account-choice">
                <input aria-describedby={checked ? `deepseek-order-${account.spaceId}` : undefined} checked={checked} disabled={!selectable && !checked} onChange={(event) => onChange(event.currentTarget.checked ? [...selectedIds, account.spaceId] : selectedIds.filter((spaceId) => spaceId !== account.spaceId))} type="checkbox" />
                <span aria-hidden="true" className="smp-account-order">{checked ? order + 1 : ""}</span>
                {checked ? <span className="smp-sr-only" id={`deepseek-order-${account.spaceId}`}>Позиция {order + 1} из {selectedIds.length}</span> : null}
                <span className="smp-account-copy"><strong>{account.label}</strong><small>{accountStatusLabel(account.status)}{account.status === "ready" ? "" : ` · ${accountReasonLabel(account)}`}</small></span>
              </label>
              <div className="smp-account-actions">
                {checked ? <><button aria-label={`Поднять ${account.label}`} disabled={order <= 0} onClick={() => move(account.spaceId, -1)} type="button"><ArrowUp aria-hidden="true" size={17} /></button><button aria-label={`Опустить ${account.label}`} disabled={order < 0 || order >= selectedIds.length - 1} onClick={() => move(account.spaceId, 1)} type="button"><ArrowDown aria-hidden="true" size={17} /></button></> : null}
                {!selectable && onOpenAccount ? <button className="smp-account-login" onClick={() => onOpenAccount(account.spaceId)} type="button"><LogIn aria-hidden="true" size={17} />Открыть</button> : null}
              </div>
            </div>
          )
        }) : (
          <div className="smp-account-empty">
            <strong>Нет аккаунта DeepSeek</strong>
            <span>Он нужен, чтобы ИИ оценивал вакансии и готовил письма. Хватит одного бесплатного аккаунта.</span>
            {onConnectAccount ? <button className="smp-account-login" onClick={onConnectAccount} type="button"><LogIn aria-hidden="true" size={17} />Подключить DeepSeek</button> : null}
          </div>
        )}
      </fieldset>
      <p aria-live="polite" className="smp-account-summary">Будут использоваться: {selectedIds.length} из {accounts.length}</p>
      <p aria-atomic="true" aria-live="polite" className="smp-sr-only">{announcement}</p>
    </section>
  )
}

function accountStatusLabel(status: DeepSeekAccountOption["status"]): string {
  if (status === "ready") return "Готов"
  if (status === "login_required") return "Нужно войти"
  if (status === "cooldown") return "Временно отдыхает"
  if (status === "busy") return "Сейчас занят"
  if (status === "loading") return "Загружается"
  return "Пока недоступен"
}

function accountReasonLabel(account: DeepSeekAccountOption): string {
  if (account.status === "login_required") return "откройте аккаунт и войдите"
  if (account.status === "cooldown") return account.retryAt ? `вернётся в ротацию после ${new Date(account.retryAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}` : "проверим снова позже"
  if (account.status === "busy") return "дождитесь завершения текущего ответа"
  if (account.status === "loading") return "подождите и проверьте снова"
  if (account.reason === "wrong_origin") return "откройте DeepSeek в этом Space"
  return "откройте аккаунт и проверьте страницу"
}
