import type { RunMode } from "../model/cockpitRuntimeViewProjection"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../shared-ui/components/ui/dialog"

type StartGoal = {
  runMode: RunMode
  title: string
  note: string
  recommended?: boolean
}

// Цель спрашивается человеческими словами, а внутрь уходит уже существующий режим
// запуска: три стартовые модалки и все runtime-контракты остаются прежними.
const startGoals: StartGoal[] = [
  {
    runMode: "collect_plus_process_plus_respond",
    title: "Найти вакансии и откликаться",
    note: "NN соберет вакансии, оценит их под вас и подготовит отклики. Ничего не уйдет работодателям без вашего отдельного подтверждения на последнем шаге.",
    recommended: true,
  },
  {
    runMode: "collect_plus_process",
    title: "Подобрать и показать",
    note: "NN соберет и оценит вакансии, подготовит письма и покажет лучшие. Откликаться вы будете сами.",
  },
  {
    runMode: "collect",
    title: "Только собрать вакансии",
    note: "Быстрая выгрузка вакансий в таблицу: без ИИ и без откликов.",
  },
]

export function StartGoalDialog({
  modal,
  onChoose,
  onOpenChange,
  open,
}: {
  modal: boolean
  onChoose: (runMode: RunMode) => void
  onOpenChange: (open: boolean) => void
  open: boolean
}) {
  return (
    <Dialog modal={modal} onOpenChange={onOpenChange} open={open}>
      <DialogContent className="dialog-card start-goal-dialog">
        <DialogTitle>Что хотите получить?</DialogTitle>
        <DialogDescription>Выберите результат — NN откроет подходящие настройки запуска. Позже режим можно поменять в правом верхнем углу панели.</DialogDescription>
        <div className="start-goal-list">
          {startGoals.map((goal) => (
            <button
              className="start-goal-card"
              data-recommended={goal.recommended || undefined}
              key={goal.runMode}
              onClick={() => onChoose(goal.runMode)}
              type="button"
            >
              <span className="start-goal-card-title">
                <strong>{goal.title}</strong>
                {goal.recommended ? <em>Рекомендуем</em> : null}
              </span>
              <span className="start-goal-card-note">{goal.note}</span>
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
