import type { HTMLAttributes } from "react"

import { cn } from "./utils"

type BadgeVariant = "default" | "outline" | "success"

export function Badge({ className, variant = "default", ...props }: HTMLAttributes<HTMLSpanElement> & { variant?: BadgeVariant }) {
  return <span className={cn("settings-ui-badge", `settings-ui-badge-${variant}`, className)} {...props} />
}
