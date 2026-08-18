import type { HTMLAttributes, LabelHTMLAttributes, ReactNode } from "react"

import { cn } from "./utils"

export function FieldLabel({ className, ...props }: LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("settings-ui-field-label", className)} {...props} />
}

export function FieldDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("settings-ui-field-description", className)} {...props} />
}

export function FieldError({ children, className, errors }: HTMLAttributes<HTMLParagraphElement> & { errors?: Array<{ message?: string }> }) {
  const content: ReactNode = errors?.length ? errors.map((error) => error.message).filter(Boolean).join(" ") : children
  if (!content) return null
  return (
    <p className={cn("settings-ui-field-error", className)} role="alert">
      {content}
    </p>
  )
}
