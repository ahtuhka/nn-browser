import * as React from "react"

import { cn } from "./utils"

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input ref={ref} className={cn("settings-ui-input", className)} {...props} />
))

Input.displayName = "Input"
