import * as TooltipPrimitive from "@radix-ui/react-tooltip"
import * as React from "react"

import { resolveDialogPortalContainer } from "../../../src/shared-ui/components/ui/dialog"
import { cn } from "./utils"

export function HoverCard({ children, closeDelay, openDelay }: { children: React.ReactNode; closeDelay?: number; openDelay?: number }) {
  return (
    <TooltipPrimitive.Provider delayDuration={openDelay ?? 150} skipDelayDuration={closeDelay ?? 100}>
      <TooltipPrimitive.Root>{children}</TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  )
}

export const HoverCardTrigger = TooltipPrimitive.Trigger

export const HoverCardContent = React.forwardRef<
  React.ElementRef<typeof TooltipPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content> & { align?: "start" | "center" | "end" }
>(({ align: _align, className, sideOffset = 8, ...props }, ref) => (
  <TooltipPrimitive.Portal container={resolveDialogPortalContainer()}>
    <TooltipPrimitive.Content ref={ref} className={cn("settings-ui-hover-card-content", className)} sideOffset={sideOffset} {...props} />
  </TooltipPrimitive.Portal>
))

HoverCardContent.displayName = "HoverCardContent"
