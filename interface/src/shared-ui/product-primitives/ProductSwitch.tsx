import * as React from "react"

import { cn } from "../lib/utils"

export type ProductSwitchProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange" | "size" | "type"> & {
  onCheckedChange?: (checked: boolean) => void
  size?: "sm" | "md" | "lg"
}

export const ProductSwitch = React.forwardRef<HTMLInputElement, ProductSwitchProps>(
  ({ className, onCheckedChange, size = "md", ...props }, ref) => (
    <input
      ref={ref}
      className={cn("product-switch", className)}
      data-size={size}
      type="checkbox"
      onChange={(event) => onCheckedChange?.(event.currentTarget.checked)}
      {...props}
    />
  ),
)

ProductSwitch.displayName = "ProductSwitch"
