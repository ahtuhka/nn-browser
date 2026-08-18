import type { HTMLAttributes } from "react"

import { cn } from "./utils"

export function Alert({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("settings-ui-alert", className)} role="status" {...props} />
}
