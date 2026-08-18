import * as DialogPrimitive from "@radix-ui/react-dialog"
import { CircleAlert } from "lucide-react"
import { type CSSProperties, type ReactNode, type RefObject, useRef } from "react"

import { DEEPSEEK_INTERFACE_SURFACE } from "../provider-surfaces/providerSurfaceModel"
import "./global-blocker-dialog.css"
import {
  type BlockerVerifierState,
  type RuntimeBlockerProjection,
  externalActionForBlocker,
  verifyLabel,
  verifyText,
} from "./GlobalBlockerDialogModel"

/*
 * Заметки по продуктовой интеграции:
 * - Keep GlobalBlockerDialogProps and button semantics as the runtime contract.
 * - This file uses Radix Dialog primitives directly so the preview has real
 *   focus trap, portal, aria wiring, and focus return without depending on the
 *   project's shadcn wrapper shape.
 * - When embedding in the app, the Radix host in GlobalBlockerDialog can be
 *   replaced by the project modal host, but keep GlobalBlockerDialogBody and
 *   the action wiring.
 * - Replace the local buttons/icons with the project Button/Icon primitives if
 *   the design system owns those states. The SVGs below avoid asset imports.
 */

export const GLOBAL_BLOCKER_DIALOG_TOKENS = {
  "--gbm-accent": "var(--nn-accent)",
  "--gbm-accent-hover": "var(--nn-accent-hover)",
  "--gbm-accent-fill": "var(--nn-action-fill)",
  "--gbm-accent-fill-hover": "var(--nn-action-fill-hover)",
  "--gbm-accent-foreground": "var(--nn-action-foreground)",
  "--gbm-chrome-step": "var(--nn-text-strong)",
  "--gbm-chrome-title": "var(--nn-text-muted)",
  "--gbm-text": "var(--nn-text)",
  "--gbm-strong": "var(--nn-text-strong)",
  "--gbm-muted": "var(--nn-text-muted)",
  "--gbm-faint": "var(--nn-text-faint)",
  "--gbm-border": "var(--nn-border)",
  "--gbm-border-soft": "var(--nn-border-soft)",
  "--gbm-surface": "var(--nn-surface)",
  "--gbm-panel": "var(--nn-surface-muted)",
  "--gbm-card": "var(--nn-surface-raised)",
  "--gbm-danger": "var(--nn-danger)",
  "--gbm-radius": "var(--nn-radius-dialog, 8px)",
  "--gbm-card-radius": "var(--nn-radius-card, 16px)",
  "--gbm-control-height": "var(--nn-control-height, 38px)",
  "--gbm-space-1": "var(--nn-space-1, 4px)",
  "--gbm-space-2": "var(--nn-space-control-gap, 8px)",
  "--gbm-space-3": "var(--nn-space-content-gap, 12px)",
  "--gbm-space-4": "var(--nn-space-panel-padding, 16px)",
  "--gbm-space-6": "var(--nn-space-modal-padding, 20px)",
  "--gbm-space-7": "var(--nn-space-section-gap, 24px)",
  "--gbm-font": "var(--nn-font-sans, 'Roboto Flex', Arial, sans-serif)",
  "--gbm-mono": "var(--nn-font-mono, 'Roboto Flex', Arial, sans-serif)",
} as CSSProperties

type GlobalBlockerActionLabels = {
  leaveParked?: string
  openProvider?: string
  verify?: (state: BlockerVerifierState) => string
}

export type GlobalBlockerDialogProps = {
  open: boolean
  modal?: boolean
  projection: RuntimeBlockerProjection
  verifierState: BlockerVerifierState
  // Dispatch verify_blocker_resolution. The verifier/runtime decides whether the blocker clears.
  onVerifyResolution: () => void
  // Dismiss this surface while keeping the session parked; this is not a resolution action.
  onLeaveParked: () => void
  onOpenJournal?: () => void
  // Optional helper action for provider blockers. It must not mark the blocker as resolved.
  onOpenProvider?: () => void
  actionLabels?: GlobalBlockerActionLabels
  className?: string
  container?: HTMLElement | null
  dialogClassName?: string
  // Preview-only escape hatch so local diagnostic controls can live inside the Radix layer.
  // Do not pass this in production; delete the diagnostic rail before integration.
  previewDiagnostics?: ReactNode
  style?: CSSProperties
}

type GlobalBlockerDialogBodyProps = Pick<
  GlobalBlockerDialogProps,
  "actionLabels" | "onLeaveParked" | "onOpenJournal" | "onOpenProvider" | "onVerifyResolution" | "projection" | "verifierState"
> & {
  dialogClassName?: string
  verifyButtonRef?: RefObject<HTMLButtonElement | null>
}

function cx(...classes: Array<false | null | string | undefined>) {
  return classes.filter(Boolean).join(" ")
}

function mergeStyles(style: CSSProperties | undefined): CSSProperties {
  return style ? { ...GLOBAL_BLOCKER_DIALOG_TOKENS, ...style } : GLOBAL_BLOCKER_DIALOG_TOKENS
}

export function GlobalBlockerDialogBody({
  actionLabels,
  dialogClassName,
  onLeaveParked,
  onOpenJournal,
  onOpenProvider,
  onVerifyResolution,
  projection,
  verifierState,
  verifyButtonRef,
}: GlobalBlockerDialogBodyProps) {
  const busy = verifierState.status === "checking"
  const steps = projection.steps.filter((step): step is string => Boolean(step))
  const leaveParkedLabel = actionLabels?.leaveParked ?? "Вернуться позже"
  const externalAction = externalActionForBlocker(projection.code)
  const openProviderLabel = actionLabels?.openProvider ?? externalAction?.label ?? `Открыть ${DEEPSEEK_INTERFACE_SURFACE.providerName}`
  const verifyButtonLabel = actionLabels?.verify?.(verifierState) ?? verifyLabel(verifierState)

  return (
    <div aria-busy={busy} className={cx("gbm-dialog", dialogClassName)}>
      <DialogPrimitive.Description className="gbm-visually-hidden">
        {projection.body}
      </DialogPrimitive.Description>

      <header className="gbm-heading">
        <span aria-hidden="true" className="gbm-status-icon"><CircleAlert size={20} strokeWidth={2} /></span>
        <div>
          <DialogPrimitive.Title asChild>
            <h2>{projection.title}</h2>
          </DialogPrimitive.Title>
          <p>{projection.body}</p>
        </div>
      </header>

      <section className="gbm-next-step">
        <p className="gbm-section-label">Сделайте сейчас</p>
        <ul className="gbm-step-list">
          {steps.map((step, index) => (
            <li key={step}><span aria-hidden="true">{index + 1}</span><span>{step}</span></li>
          ))}
        </ul>
        <p className="gbm-success-criteria"><strong>Готово, когда:</strong> {projection.check}</p>
      </section>

      <footer className="gbm-footer">
        <p aria-live="polite" className="gbm-helper">
          {/* Пока NN сам пробует продолжить, окно остаётся на месте: человеку
              видно, что идёт проверка, а не что всё замерло. */}
          {busy ? <span aria-hidden="true" className="gbm-spinner" /> : null}
          {verifyText(verifierState)}
        </p>
        <div className="gbm-actions">
          {onOpenJournal ? <button className="gbm-quiet" onClick={onOpenJournal} type="button">Журнал</button> : null}
          <button className="gbm-quiet" onClick={onLeaveParked} type="button">{leaveParkedLabel}</button>
          {externalAction && onOpenProvider ? (
            <button onClick={onOpenProvider} type="button">{openProviderLabel}</button>
          ) : null}
          {/* Runtime action: verify_blocker_resolution. Do not close the dialog from this click alone. */}
          <button className="gbm-primary" disabled={busy} onClick={onVerifyResolution} ref={verifyButtonRef} type="button">{verifyButtonLabel}</button>
        </div>
      </footer>
    </div>
  )
}

export function GlobalBlockerDialog({
  actionLabels,
  className,
  container,
  dialogClassName,
  onLeaveParked,
  onOpenJournal,
  onOpenProvider,
  onVerifyResolution,
  open,
  modal = true,
  projection,
  previewDiagnostics,
  style,
  verifierState,
}: GlobalBlockerDialogProps) {
  const verifyButtonRef = useRef<HTMLButtonElement>(null)
  const dialogOpen = open && projection.workflowStopped

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen && dialogOpen) onLeaveParked()
  }

  return (
    <DialogPrimitive.Root modal={modal} onOpenChange={handleOpenChange} open={dialogOpen}>
      <DialogPrimitive.Portal container={container ?? undefined}>
        <DialogPrimitive.Overlay className="gbm-backdrop" />
        <DialogPrimitive.Content
          aria-modal={modal || undefined}
          className={cx("gbm-layer", className)}
          data-blocker-code={projection.code}
          data-verifier-state={verifierState.status}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            verifyButtonRef.current?.focus({ preventScroll: true })
          }}
          style={mergeStyles(style)}
        >
          <GlobalBlockerDialogBody
            actionLabels={actionLabels}
             dialogClassName={dialogClassName}
             onLeaveParked={onLeaveParked}
             onOpenJournal={onOpenJournal}
             onOpenProvider={onOpenProvider}
            onVerifyResolution={onVerifyResolution}
            projection={projection}
            verifierState={verifierState}
            verifyButtonRef={verifyButtonRef}
          />
          {previewDiagnostics}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
