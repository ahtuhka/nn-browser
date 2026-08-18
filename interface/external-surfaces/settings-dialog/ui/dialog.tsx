import * as DialogPrimitive from "@radix-ui/react-dialog"
import * as React from "react"

import { cn } from "./utils"

export const DialogTitle = DialogPrimitive.Title
export const DialogDescription = DialogPrimitive.Description

function resolveNativePortalContainer() {
  return typeof document === "undefined" ? undefined : document.querySelector<HTMLElement>("[data-nn-native-portal-host]") ?? undefined
}

export const Dialog = ({ modal, ...props }: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Root>) => (
  <DialogPrimitive.Root modal={modal ?? !resolveNativePortalContainer()} {...props} />
)

export const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>
>(({ children, className, ...props }, ref) => {
  const portalContainer = resolveNativePortalContainer()
  return (
  <DialogPrimitive.Portal container={portalContainer}>
    {portalContainer
      ? <div aria-hidden="true" className="settings-ui-dialog-overlay" />
      : <DialogPrimitive.Overlay className="settings-ui-dialog-overlay" />}
    <DialogPrimitive.Content ref={ref} className={cn("settings-ui-dialog-content", className)} {...props}>
      {children}
    </DialogPrimitive.Content>
  </DialogPrimitive.Portal>
  )
})

DialogContent.displayName = "DialogContent"
