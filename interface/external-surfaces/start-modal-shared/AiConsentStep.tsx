import { CheckboxCard, SectionLead, TextButton } from "./startModalUi"

export function AiConsentStep({
  accepted,
  confirmationNote,
  deepSeekDescription,
  modeTitle,
  onChange,
  onDecline,
  vacancySiteDescription,
}: {
  accepted: boolean
  confirmationNote: string
  deepSeekDescription: string
  modeTitle: string
  onChange: (accepted: boolean) => void
  onDecline?: () => void
  vacancySiteDescription: string
}) {
  return (
    <div className="smp-step smp-step-narrow">
      <SectionLead>
        <p className="smp-accent-title">{modeTitle}</p>
        <p>Без вашего явного согласия NN не станет отправлять ваши данные за пределы вашего компьютера.</p>
      </SectionLead>

      <section className="smp-service-table" aria-label="Внешние сервисы">
        <div>
          <strong>Сайт вакансий</strong>
          <p>{vacancySiteDescription}</p>
        </div>
        <div>
          <strong>DeepSeek</strong>
          <p>{deepSeekDescription}</p>
        </div>
      </section>

      <p className="smp-accent-title">Эти действия выполняются автоматически, но только в рамках выбранного вами режима.</p>

      <CheckboxCard checked={accepted} onChange={onChange}>
        <strong>Я понимаю, что мои данные будут отправляться на сайт вакансий и DeepSeek, и даю согласие</strong>
        <small>{confirmationNote}</small>
      </CheckboxCard>
      {onDecline ? <TextButton onClick={onDecline}>Не согласен, перейти к режиму только сбора</TextButton> : null}
    </div>
  )
}
