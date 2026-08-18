export type FinalSummaryParagraph = {
  final?: boolean
  label?: string
  text: string
}

export function FinalStep({ accepted, paragraphs }: { accepted: boolean; paragraphs: readonly FinalSummaryParagraph[] }) {
  return (
    <div className="smp-final">
      <section aria-label="Итоговые настройки запуска" className="smp-final-prose">
        {paragraphs.map((item) => (
          <p data-final={item.final ? "true" : undefined} key={item.label ?? item.text}>
            {item.label ? <><strong>{item.label}:</strong> {item.text}</> : item.text}
          </p>
        ))}
      </section>
      {accepted ? <p className="smp-final-confirm">Запуск подтвержден. Настройки запуска сохранены для этой сессии.</p> : null}
    </div>
  )
}
