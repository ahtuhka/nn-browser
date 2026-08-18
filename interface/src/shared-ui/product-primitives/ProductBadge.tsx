import * as React from "react"

import { cn } from "../lib/utils"

export type ProductBadgeTone = "danger" | "info" | "neutral" | "success" | "warning"

export type ProductBadgeProps = React.HTMLAttributes<HTMLSpanElement> & {
  tone?: ProductBadgeTone
}

export const ProductBadge = React.forwardRef<HTMLSpanElement, ProductBadgeProps>(
  ({ className, tone = "neutral", ...props }, ref) => (
    <span ref={ref} className={cn("product-badge", className)} data-tone={tone} {...props} />
  ),
)

ProductBadge.displayName = "ProductBadge"
