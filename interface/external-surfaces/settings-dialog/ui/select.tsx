import * as SelectPrimitive from "@radix-ui/react-select"
import { Check, ChevronDown } from "lucide-react"
import * as React from "react"

import { resolveDialogPortalContainer } from "../../../src/shared-ui/components/ui/dialog"
import { cn } from "./utils"

export const Select = SelectPrimitive.Root
export const SelectValue = SelectPrimitive.Value

export const SelectTrigger = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger>
>(({ children, className, ...props }, ref) => (
  <SelectPrimitive.Trigger ref={ref} className={cn("settings-ui-select-trigger", className)} {...props}>
    {children}
    <SelectPrimitive.Icon asChild>
      <ChevronDown className="settings-ui-select-icon" />
    </SelectPrimitive.Icon>
  </SelectPrimitive.Trigger>
))

export const SelectContent = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content>
>(({ children, className, ...props }, ref) => (
  <SelectPrimitive.Portal container={resolveDialogPortalContainer()}>
    <SelectPrimitive.Content ref={ref} className={cn("settings-ui-select-content", className)} position="popper" sideOffset={4} {...props}>
      <SelectPrimitive.Viewport className="settings-ui-select-viewport">{children}</SelectPrimitive.Viewport>
    </SelectPrimitive.Content>
  </SelectPrimitive.Portal>
))

export const SelectItem = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item>
>(({ children, className, ...props }, ref) => (
  <SelectPrimitive.Item ref={ref} className={cn("settings-ui-select-item", className)} {...props}>
    <span className="settings-ui-select-item-indicator">
      <SelectPrimitive.ItemIndicator>
        <Check className="settings-ui-select-check" />
      </SelectPrimitive.ItemIndicator>
    </span>
    <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
  </SelectPrimitive.Item>
))

SelectTrigger.displayName = "SelectTrigger"
SelectContent.displayName = "SelectContent"
SelectItem.displayName = "SelectItem"
