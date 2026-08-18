import { type ButtonHTMLAttributes, type ChangeEvent, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type TextareaHTMLAttributes } from "react"

import "./start-modal-ui.css"

type ButtonVariant = "primary" | "text" | "icon"

type UiButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
}

const buttonClassByVariant: Record<ButtonVariant, string> = {
  icon: "smp-icon-button",
  primary: "smp-primary-button",
  text: "smp-text-button",
}

// Portable shadcn-style button primitive. The modal-specific class names keep
// the existing visual contract while the API is shared across all start modals.
export function UiButton({ children, className = "", type = "button", variant = "primary", ...props }: UiButtonProps) {
  return (
    <button className={`${buttonClassByVariant[variant]} ${className}`.trim()} type={type} {...props}>
      {children}
    </button>
  )
}

export function PrimaryButton({ children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode }) {
  return (
    <UiButton variant="primary" {...props}>
      {children}
    </UiButton>
  )
}

export function TextButton({ children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode }) {
  return (
    <UiButton variant="text" {...props}>
      {children}
    </UiButton>
  )
}

export function SectionLead({ children }: { children: ReactNode }) {
  return <div className="smp-lead">{children}</div>
}

export function FieldLabel({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  return (
    <label className="smp-field-label" htmlFor={htmlFor}>
      {children}
    </label>
  )
}

export function TextInput({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`smp-input ${className}`.trim()} {...props} />
}

export function UiTextarea({ className = "", ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`smp-ui-textarea ${className}`.trim()} {...props} />
}

export function NativeSelect<T extends string>({
  label,
  onChange,
  options,
  value,
}: {
  label: string
  onChange: (value: T) => void
  options: Array<{ label: string; value: T }>
  value: T
}) {
  return (
    <label className="smp-select-field">
      <span className="smp-sr-only">{label}</span>
      <select className="smp-select" onChange={(event) => onChange(event.target.value as T)} value={value}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  )
}

export function Badge({ children, onRemove }: { children: ReactNode; onRemove?: () => void }) {
  return (
    <span className="smp-badge">
      <span className="smp-badge-text">{children}</span>
      {onRemove ? (
        <UiButton aria-label="Удалить" variant="text" className="smp-badge-remove" onClick={onRemove}>
          ×
        </UiButton>
      ) : null}
    </span>
  )
}

export function BadgeList({ items, onRemove }: { items: string[]; onRemove: (item: string) => void }) {
  if (!items.length) return null
  return (
    <div className="smp-badges">
      {items.map((item) => (
        <Badge key={item} onRemove={() => onRemove(item)}>
          {item}
        </Badge>
      ))}
    </div>
  )
}

export function BadgeInput({
  error,
  label,
  onAdd,
  onChange,
  placeholder,
  value,
}: {
  error?: string
  label: string
  onAdd: () => void
  onChange: (value: string) => void
  placeholder: string
  value: string
}) {
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return
    event.preventDefault()
    onAdd()
  }

  return (
    <div className="smp-addable">
      <FieldLabel htmlFor={label}>{label}</FieldLabel>
      <div className="smp-addable-row">
        <TextInput id={label} onChange={(event) => onChange(event.target.value)} onKeyDown={onKeyDown} placeholder={placeholder} value={value} />
        <UiButton aria-label="Добавить" variant="icon" onClick={onAdd}>
          +
        </UiButton>
      </div>
      {error ? <p className="smp-error">{error}</p> : null}
    </div>
  )
}

export function CheckboxCard({
  checked,
  children,
  className = "",
  onChange,
}: {
  checked: boolean
  children: ReactNode
  className?: string
  onChange: (checked: boolean) => void
}) {
  return (
    <label className={`smp-consent ${className}`.trim()} data-selected={checked}>
      <input checked={checked} onChange={(event) => onChange(event.target.checked)} type="checkbox" />
      <span>{children}</span>
    </label>
  )
}

export function ProgressBar({ ariaLabel = "Заполненность профиля для ИИ", className = "", value }: { ariaLabel?: string; className?: string; value: number }) {
  const normalized = Math.max(0, Math.min(100, value))
  return (
    <div aria-label={ariaLabel} aria-valuemax={100} aria-valuemin={0} aria-valuenow={normalized} className={`smp-progress ${className}`.trim()} role="progressbar">
      <span style={{ width: `${normalized}%` }} />
    </div>
  )
}

type RangeSliderProps = Omit<InputHTMLAttributes<HTMLInputElement>, "className" | "max" | "min" | "onChange" | "type" | "value"> & {
  className?: string
  max: number
  min: number
  onChange: (value: number) => void
  value: number
}

export function RangeSlider({
  className = "",
  max,
  min,
  onChange,
  value,
  ...props
}: RangeSliderProps) {
  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    onChange(Number(event.target.value))
  }

  return <input className={`smp-range ${className}`.trim()} max={max} min={min} onChange={handleChange} type="range" value={value} {...props} />
}

export function ModePanel({ active, children, onSelect, title }: { active: boolean; children: ReactNode; onSelect: () => void; title: string }) {
  return (
    <section className="smp-mode-panel" data-active={active}>
      <button aria-expanded={active} onClick={onSelect} type="button">
        {title}
      </button>
      {active ? <div className="smp-mode-content">{children}</div> : null}
    </section>
  )
}
