import type { HTMLAttributes } from "react"

import { cn } from "./utils"

export function InputGroup({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("settings-ui-input-group", className)} {...props} />
}

export function InputGroupInput({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("settings-ui-input-group-input", className)} {...props} />
}

export function InputGroupAddon({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("settings-ui-input-group-addon", className)} {...props} />
}
