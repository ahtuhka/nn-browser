export type FirstRunStep = {
  id: string
  title: string
  note: string
  done: boolean
  actionLabel: string
  onAction: () => void
}

// Список собран из сигналов, которые панель уже знает: ни одного нового запроса в
// runtime, только показанный человеку порядок действий.
export function FirstRunChecklist({ onStart, steps }: { onStart: () => void; steps: FirstRunStep[] }) {
  const doneCount = steps.filter((step) => step.done).length
  const nextStep = steps.find((step) => !step.done) ?? null

  return (
    <div className="first-run-checklist">
      <div className="first-run-checklist-head">
        <h2>С чего начать</h2>
        <span>{doneCount} из {steps.length} готово</span>
      </div>
      <ol className="first-run-checklist-list">
        {steps.map((step) => (
          <li className="first-run-checklist-item" data-done={step.done || undefined} data-next={step === nextStep || undefined} key={step.id}>
            <span aria-hidden="true" className="first-run-checklist-mark">{step.done ? "✓" : ""}</span>
            <span className="first-run-checklist-copy">
              <strong>{step.title}</strong>
              <small>{step.note}</small>
            </span>
            {step.done ? null : <button className="button" onClick={step.onAction} type="button">{step.actionLabel}</button>}
          </li>
        ))}
      </ol>
      <button className="button button-primary" onClick={onStart} type="button">Проверить и начать</button>
    </div>
  )
}
