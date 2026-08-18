import type { HTMLAttributes } from "react"

import { cn } from "./utils"

export function Empty({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("settings-ui-empty", className)} {...props} />
}
