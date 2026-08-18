import { X } from "lucide-react"
import { type KeyboardEvent, type ReactNode, useEffect, useRef } from "react"

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",")

export function StartModalHost({
  backDisabled,
  busy = false,
  children,
  description,
  footerControl,
  modal,
  nextDisabled,
  nextLabel,
  onBack,
  onClose,
  onNext,
  runMode,
  stepLabel,
  title,
}: {
  backDisabled: boolean
  busy?: boolean
  children: ReactNode
  description: string
  footerControl?: ReactNode
  modal: boolean
  nextDisabled: boolean
  nextLabel: string
  onBack: () => void
  onClose: () => void
  onNext: () => void
  runMode: string
  stepLabel: string
  title: string
}) {
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const originalOverflow = document.body.style.overflow
    if (modal) document.body.style.overflow = "hidden"
    window.setTimeout(() => dialogRef.current?.focus(), 0)

    return () => {
      if (modal) document.body.style.overflow = originalOverflow
      previousFocusRef.current?.focus()
    }
  }, [modal])

  function handleDialogKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      event.preventDefault()
      onClose()
      return
    }
    if (!modal || event.key !== "Tab" || !dialogRef.current) return
    const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
      .filter((element) => !element.hasAttribute("disabled") && element.offsetParent !== null)
    if (!focusable.length) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  const titleId = "smp-dialog-title"
  const descriptionId = "smp-dialog-description"

  return (
    <div className="smp-root" data-modal={modal || undefined} data-run-mode={runMode}>
      <div className="smp-backdrop" />
      <div aria-busy={busy || undefined} aria-describedby={descriptionId} aria-labelledby={titleId} aria-modal={modal || undefined} className="smp-stage" onKeyDown={handleDialogKeyDown} ref={dialogRef} role="dialog" tabIndex={-1}>
        <section className="smp-dialog">
          <header className="smp-chrome">
            <div className="smp-chrome-step">{stepLabel}</div>
            <div className="smp-chrome-title">{title}</div>
          </header>
          <button aria-label="Закрыть" className="smp-close" disabled={busy} onClick={onClose} type="button">
            <X aria-hidden="true" size={18} />
          </button>
          <h2 className="smp-sr-only" id={titleId}>{title}</h2>
          <p className="smp-sr-only" id={descriptionId}>{description}</p>
          <div className="smp-content">{children}</div>
          <nav aria-label="Wizard navigation" className="smp-nav">
            <button className="smp-nav-button smp-nav-back" disabled={busy || backDisabled} onClick={onBack} type="button">Назад</button>
            <div className="smp-nav-primary">
              {footerControl}
              <button className="smp-nav-button smp-nav-next" disabled={nextDisabled} onClick={onNext} type="button">{nextLabel}</button>
            </div>
          </nav>
        </section>
      </div>
    </div>
  )
}
