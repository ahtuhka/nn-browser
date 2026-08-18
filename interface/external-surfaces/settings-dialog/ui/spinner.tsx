import type { HTMLAttributes } from "react"

import { cn } from "./utils"

export function Spinner({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return <span className={cn("settings-ui-spinner", className)} aria-hidden="true" {...props} />
}
