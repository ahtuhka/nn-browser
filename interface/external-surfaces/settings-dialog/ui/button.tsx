import * as React from "react"

import { cn } from "./utils"

type ButtonVariant = "default" | "outline" | "ghost"
type ButtonSize = "default" | "sm" | "icon"

const variantClass: Record<ButtonVariant, string> = {
  default: "settings-ui-button-default",
  ghost: "settings-ui-button-ghost",
  outline: "settings-ui-button-outline",
}

const sizeClass: Record<ButtonSize, string> = {
  default: "settings-ui-button-md",
  icon: "settings-ui-button-icon",
  sm: "settings-ui-button-sm",
}

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  size?: ButtonSize
  variant?: ButtonVariant
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, size = "default", type = "button", variant = "default", ...props }, ref) => (
    <button ref={ref} className={cn("settings-ui-button", variantClass[variant], sizeClass[size], className)} type={type} {...props} />
  ),
)

Button.displayName = "Button"
