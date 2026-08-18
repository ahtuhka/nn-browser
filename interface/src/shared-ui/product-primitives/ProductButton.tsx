import * as React from "react"
import { Slot } from "@radix-ui/react-slot"

import { cn } from "../lib/utils"

export type ProductButtonVariant = "default" | "destructive" | "ghost" | "link" | "outline" | "secondary"
export type ProductButtonSize = "default" | "icon" | "lg" | "sm"

export type ProductButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  asChild?: boolean
  size?: ProductButtonSize
  variant?: ProductButtonVariant
}

export const ProductButton = React.forwardRef<HTMLButtonElement, ProductButtonProps>(
  ({ asChild = false, className, size = "default", variant = "default", ...props }, ref) => {
    const Component = asChild ? Slot : "button"
    return <Component ref={ref} className={cn("product-button", className)} data-size={size} data-variant={variant} {...props} />
  },
)

ProductButton.displayName = "ProductButton"
