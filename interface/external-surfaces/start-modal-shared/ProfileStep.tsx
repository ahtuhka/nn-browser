import { useEffect, useState } from "react"

import type { ProfileFieldKey } from "./candidateProfileModel"
import { profileFields } from "./candidateProfileFields"
import { ProgressBar, UiTextarea } from "./startModalUi"

/* START STEP 03: profile */
export function ProfileStep({
  activeKey,
  completion,
  contractError,
  contractLoading,
  contractPending,
  contractReady,
  draft,
  onActive,
  onChange,
  onCompileContract,
}: {
  activeKey: ProfileFieldKey
  completion: { completed: number; percent: number; total: number }
  contractError: string
  contractLoading: boolean
  contractPending: boolean
  contractReady: boolean
  draft: Record<ProfileFieldKey, string>
  onActive: (key: ProfileFieldKey) => void
  onChange: (key: ProfileFieldKey, value: string) => void
  onCompileContract: () => void
}) {
  return (
    <div className="smp-profile-layout">
      <aside className="smp-profile-nav">
        <strong>Профиль для ИИ</strong>
        <ProgressBar value={completion.percent} />
        <nav aria-label="Разделы профиля">
          {profileFields.map((field, index) => {
            const filled = Boolean(draft[field.key].trim())
            return (
              <button aria-current={activeKey === field.key ? "location" : undefined} data-active={activeKey === field.key} key={field.key} onClick={() => document.getElementById(`smp-profile-${field.key}`)?.scrollIntoView({ behavior: "smooth", block: "center" })} type="button">
                <span data-filled={filled}>{filled ? "✓" : index + 1}</span>
                {field.navTitle}
              </button>
            )
          })}
        </nav>
      </aside>

      <div className="smp-profile-body">
        <p className="smp-muted smp-profile-note">Это не резюме для HR. Это контекст для ИИ, чтобы он понимал вашу ситуацию, цену, ограничения и стиль общения.</p>
        <ProgressBar className="smp-progress-mobile" value={completion.percent} />

        {profileFields.map((field, index) => (
          <section className="smp-profile-field" id={`smp-profile-${field.key}`} key={field.key}>
            <label htmlFor={`smp-profile-${field.key}-input`}>
              <span className="smp-profile-heading">
                <span>{String(index + 1).padStart(2, "0")}</span>
                <strong>{field.title}</strong>
                {field.required ? <em>Обязательно</em> : null}
              </span>
              <span className="smp-profile-description">{field.description}</span>
            </label>
            <UiTextarea
              aria-required={field.required}
              id={`smp-profile-${field.key}-input`}
              onBlur={() => onActive(field.key)}
              onChange={(event) => onChange(field.key, event.target.value)}
              onFocus={() => onActive(field.key)}
              placeholder={field.example}
              value={draft[field.key] ?? ""}
            />
          </section>
        ))}

        <section className="smp-profile-contract">
          <div>
            <strong>{contractReady ? "Настройки подбора готовы" : "Соберите настройки подбора"}</strong>
            <p>{contractReady ? "Они обновятся, если вы измените профиль." : "ИИ превратит ответы выше в короткий список условий: как NN понял ваши пожелания."}</p>
          </div>
          <button disabled={completion.percent < 100 || contractLoading || contractPending || contractReady} onClick={onCompileContract} type="button">
            {contractPending ? "Готовим…" : contractLoading ? "Проверяем…" : contractReady ? "Готово" : "Собрать настройки подбора"}
          </button>
          {contractPending ? <ContractCompileProgress /> : null}
          {contractError ? <p aria-live="polite" className="fit-contract-error">{contractError}</p> : null}
        </section>
      </div>
    </div>
  )
}

// Сборка идёт до трёх полных заходов в DeepSeek, поэтому пустое ожидание читается
// как зависание: показываем этапы и прошедшее время.
function ContractCompileProgress() {
  const [seconds, setSeconds] = useState(0)

  useEffect(() => {
    const timer = window.setInterval(() => setSeconds((value) => value + 1), 1000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <div aria-live="polite" className="smp-profile-contract-progress">
      <ol>
        <li>Отправили ваши ответы</li>
        <li>DeepSeek готовит настройки подбора</li>
        <li>NN проверяет результат</li>
      </ol>
      <p>Идет {formatElapsed(seconds)}. Обычно занимает до нескольких минут: NN делает до трех заходов, если ответ не подошел. Ваши ответы сохранены.</p>
    </div>
  )
}

function formatElapsed(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return minutes > 0 ? `${minutes} мин ${seconds} сек` : `${seconds} сек`
}
/* END STEP 03 */
