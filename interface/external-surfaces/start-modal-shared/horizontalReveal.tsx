import * as React from "react"

export type HorizontalRevealMode = "tabs" | "choice"
export type HorizontalRevealActivationMode = "automatic" | "manual"

export type HorizontalRevealItem = {
  value: string
  label: React.ReactNode
  content: React.ReactNode
  disabled?: boolean
}

export type HorizontalRevealProps = Omit<React.ComponentPropsWithoutRef<"div">, "defaultValue" | "onChange"> & {
  items: HorizontalRevealItem[]
  value?: string
  defaultValue?: string
  onValueChange?: (value: string, item: HorizontalRevealItem) => void
  mode?: HorizontalRevealMode
  activationMode?: HorizontalRevealActivationMode
  locked?: boolean | ((item: HorizontalRevealItem) => boolean)
  onBlockedAttempt?: (value: string, item: HorizontalRevealItem) => void
  size?: "regular" | "compact"
  density?: "comfortable" | "tight"
  renderSeparator?: (item: HorizontalRevealItem) => React.ReactNode
}

type Layout = {
  openWidth: number
  panelWidth: number
  panelMinHeight: number
  rail: number
}

function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ")
}

function setMapRef<T extends HTMLElement>(mapRef: React.MutableRefObject<Map<string, T>>, key: string) {
  return (node: T | null) => {
    if (node) mapRef.current.set(key, node)
    else mapRef.current.delete(key)
  }
}

function isLocked(locked: HorizontalRevealProps["locked"], item: HorizontalRevealItem) {
  return typeof locked === "function" ? locked(item) : Boolean(locked)
}

function firstEnabled(items: HorizontalRevealItem[]) {
  return items.find((item) => !item.disabled)?.value ?? items[0]?.value ?? ""
}

function useControllableValue({
  value,
  defaultValue,
  fallbackValue,
  onChange,
}: {
  value?: string
  defaultValue?: string
  fallbackValue: string
  onChange?: (value: string, item: HorizontalRevealItem) => void
}) {
  const [internalValue, setInternalValue] = React.useState(defaultValue ?? fallbackValue)
  const currentValue = value ?? internalValue

  const setValue = React.useCallback(
    (nextValue: string, item: HorizontalRevealItem) => {
      if (nextValue === currentValue) return
      if (value === undefined) setInternalValue(nextValue)
      onChange?.(nextValue, item)
    },
    [currentValue, onChange, value],
  )

  return [currentValue, setValue] as const
}

function readLayout(root: HTMLElement, itemCount: number): Omit<Layout, "panelMinHeight"> {
  const style = window.getComputedStyle(root)
  const rail = parseFloat(style.getPropertyValue("--hrv-rail")) || 56
  const separator = parseFloat(style.getPropertyValue("--hrv-separator")) || 1
  const gap = parseFloat(style.columnGap || style.gap || "0") || 0
  const paddingX = (parseFloat(style.paddingLeft || "0") || 0) + (parseFloat(style.paddingRight || "0") || 0)
  const contentWidth = Math.max(0, root.clientWidth - paddingX)
  const openWidth = Math.max(rail + separator, contentWidth - gap * Math.max(0, itemCount - 1) - rail * Math.max(0, itemCount - 1))

  return {
    openWidth,
    panelWidth: Math.max(0, openWidth - rail - separator),
    rail,
  }
}

export const HorizontalReveal = React.forwardRef<HTMLDivElement, HorizontalRevealProps>(
  (
    {
      items,
      value,
      defaultValue,
      onValueChange,
      mode = "tabs",
      activationMode = "automatic",
      locked,
      onBlockedAttempt,
      size = "regular",
      density = "comfortable",
      renderSeparator,
      className,
      "aria-label": ariaLabel = "Horizontal reveal",
      ...props
    },
    forwardedRef,
  ) => {
    const rootRef = React.useRef<HTMLDivElement | null>(null)
    const triggerRefs = React.useRef(new Map<string, HTMLButtonElement>())
    const panelInnerRefs = React.useRef(new Map<string, HTMLDivElement>())
    const rootId = React.useId()
    const fallbackValue = firstEnabled(items)
    const [openValue, setOpenValue] = useControllableValue({ value, defaultValue, fallbackValue, onChange: onValueChange })
    const [focusValue, setFocusValue] = React.useState(openValue)
    const [ready, setReady] = React.useState(false)
    const [layout, setLayout] = React.useState<Layout>({ openWidth: 0, panelWidth: 0, panelMinHeight: 0, rail: 56 })

    const role = mode === "tabs" ? "tablist" : "radiogroup"
    const triggerRole = mode === "tabs" ? "tab" : "radio"
    const panelRole = mode === "tabs" ? "tabpanel" : "region"

    const setRootRef = React.useCallback(
      (node: HTMLDivElement | null) => {
        rootRef.current = node
        if (typeof forwardedRef === "function") forwardedRef(node)
        else if (forwardedRef) forwardedRef.current = node
      },
      [forwardedRef],
    )

    const measureShell = React.useCallback(() => {
      const root = rootRef.current
      if (!root) return
      const next = readLayout(root, items.length)
      setLayout((current) =>
        current.openWidth === next.openWidth && current.panelWidth === next.panelWidth && current.rail === next.rail ? current : { ...current, ...next },
      )
    }, [items.length])

    const measurePanels = React.useCallback(() => {
      let maxHeight = 0
      panelInnerRefs.current.forEach((node) => {
        maxHeight = Math.max(maxHeight, Math.ceil(node.getBoundingClientRect().height))
      })
      setLayout((current) => (current.panelMinHeight === maxHeight ? current : { ...current, panelMinHeight: maxHeight }))
    }, [])

    React.useLayoutEffect(() => {
      measureShell()
      const root = rootRef.current
      if (!root) return

      if (typeof ResizeObserver === "undefined") {
        window.addEventListener("resize", measureShell)
        return () => window.removeEventListener("resize", measureShell)
      }

      const observer = new ResizeObserver(measureShell)
      observer.observe(root)
      return () => observer.disconnect()
    }, [measureShell])

    React.useLayoutEffect(() => {
      measurePanels()
    }, [items, layout.panelWidth, measurePanels])

    React.useLayoutEffect(() => {
      if (ready || layout.openWidth <= 0) return
      if (rootRef.current) void rootRef.current.offsetWidth
      setReady(true)
    }, [layout.openWidth, ready])

    React.useEffect(() => {
      if (items.some((item) => item.value === focusValue && !item.disabled)) return
      setFocusValue(openValue || fallbackValue)
    }, [fallbackValue, focusValue, items, openValue])

    function commitValue(nextValue: string) {
      const item = items.find((candidate) => candidate.value === nextValue)
      if (!item || item.disabled || nextValue === openValue) return

      if (isLocked(locked, item)) {
        onBlockedAttempt?.(nextValue, item)
        return
      }

      setOpenValue(nextValue, item)
      setFocusValue(nextValue)
    }

    function moveFocus(index: number, direction: -1 | 1) {
      if (!items.length) return
      for (let offset = 1; offset <= items.length; offset += 1) {
        const nextIndex = (index + direction * offset + items.length) % items.length
        const nextItem = items[nextIndex]
        if (!nextItem?.disabled) {
          setFocusValue(nextItem.value)
          requestAnimationFrame(() => triggerRefs.current.get(nextItem.value)?.focus())
          if (activationMode === "automatic") commitValue(nextItem.value)
          return
        }
      }
    }

    function onKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, item: HorizontalRevealItem, index: number) {
      if (event.key === "ArrowRight") {
        event.preventDefault()
        moveFocus(index, 1)
      } else if (event.key === "ArrowLeft") {
        event.preventDefault()
        moveFocus(index, -1)
      } else if (event.key === "Home" || event.key === "End") {
        event.preventDefault()
        const nextIndex = event.key === "Home" ? 0 : items.length - 1
        const nextItem = items[nextIndex]
        if (!nextItem?.disabled) {
          setFocusValue(nextItem.value)
          requestAnimationFrame(() => triggerRefs.current.get(nextItem.value)?.focus())
          if (activationMode === "automatic") commitValue(nextItem.value)
        }
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault()
        commitValue(item.value)
      }
    }

    return (
      <div
        {...props}
        ref={setRootRef}
        className={cn("hrv", className)}
        role={role}
        aria-label={ariaLabel}
        aria-orientation="horizontal"
        data-ready={ready}
        data-mode={mode}
        data-size={size}
        data-density={density}
        style={
          {
            "--hrv-panel-width": `${layout.panelWidth}px`,
            "--hrv-panel-min-height": `${layout.panelMinHeight}px`,
            ...props.style,
          } as React.CSSProperties
        }
      >
        {items.map((item, index) => {
          const isOpen = item.value === openValue
          const lockedItem = isLocked(locked, item)
          const triggerId = `${rootId}-${item.value}-trigger`
          const panelId = `${rootId}-${item.value}-panel`
          const ariaState = mode === "tabs" ? { "aria-selected": isOpen } : { "aria-checked": isOpen }

          return (
            <article
              className="hrv-item"
              data-state={isOpen ? "open" : "closed"}
              data-disabled={item.disabled || undefined}
              data-locked={lockedItem || undefined}
              data-value={item.value}
              key={item.value}
              style={{ width: isOpen ? layout.openWidth : layout.rail }}
            >
              <button
                className="hrv-trigger"
                id={triggerId}
                ref={setMapRef(triggerRefs, item.value)}
                type="button"
                role={triggerRole}
                disabled={item.disabled}
                tabIndex={focusValue === item.value ? 0 : -1}
                aria-controls={panelId}
                aria-expanded={isOpen}
                {...ariaState}
                onClick={() => commitValue(item.value)}
                onFocus={() => setFocusValue(item.value)}
                onKeyDown={(event) => onKeyDown(event, item, index)}
              >
                <span>{item.label}</span>
              </button>

              {renderSeparator ? renderSeparator(item) : <div className="hrv-separator" role="separator" aria-orientation="vertical" />}

              <section className="hrv-panel" id={panelId} role={panelRole} aria-labelledby={triggerId} aria-hidden={!isOpen}>
                <div className="hrv-panel-inner" ref={setMapRef(panelInnerRefs, item.value)}>
                  {item.content}
                </div>
              </section>
            </article>
          )
        })}
      </div>
    )
  },
)
HorizontalReveal.displayName = "HorizontalReveal"

export function HorizontalRevealTabs(props: Omit<HorizontalRevealProps, "mode">) {
  return <HorizontalReveal {...props} mode="tabs" />
}

export function HorizontalRevealChoiceGroup(props: Omit<HorizontalRevealProps, "mode">) {
  return <HorizontalReveal {...props} mode="choice" />
}

export const horizontalRevealCss = `
.hrv{--hrv-fg:var(--nn-text);--hrv-muted:var(--nn-text-muted);--hrv-border:var(--nn-border);--hrv-closed:var(--nn-results-action-accent);--hrv-closed-hover:var(--nn-results-action-accent-hover,var(--nn-results-action-accent));--hrv-closed-fg:var(--nn-accent-foreground);--hrv-focus:var(--nn-focus-ring,var(--nn-start-action));--hrv-radius:var(--nn-radius-control);--hrv-gap:var(--nn-space-3);--hrv-rail:56px;--hrv-separator:1px;--hrv-panel-width:0px;--hrv-panel-min-height:0px;--hrv-motion:340ms cubic-bezier(.16,1,.3,1);display:flex;align-items:stretch;width:100%;gap:var(--hrv-gap);overflow:hidden;border:1px solid var(--hrv-border);border-radius:var(--hrv-radius);padding:10px;color:var(--hrv-fg);font-family:var(--nn-font-sans)}
.hrv,.hrv *{box-sizing:border-box}
.hrv[data-size=compact]{--hrv-rail:46px;--hrv-gap:8px}
.hrv[data-density=tight]{padding:8px}
.hrv-item{position:relative;display:flex;min-width:0;flex:0 0 auto;overflow:hidden;border:1px solid transparent;border-radius:var(--hrv-radius);background:transparent;color:var(--hrv-fg)}
.hrv-trigger{position:relative;isolation:isolate;display:grid;place-items:center;width:var(--hrv-rail);flex:0 0 var(--hrv-rail);border:0;border-radius:calc(var(--hrv-radius) - 1px);background:transparent;color:inherit;cursor:pointer;font:inherit;padding:14px 0;transition:color var(--hrv-motion),opacity var(--hrv-motion)}
.hrv-trigger::before{content:"";position:absolute;inset:0;z-index:-1;border-radius:inherit;background:transparent;transition:background-color var(--hrv-motion)}
.hrv-item[data-state=closed]{color:var(--hrv-closed-fg)}
.hrv-item[data-state=closed] .hrv-trigger{width:100%;flex-basis:100%}
.hrv-item[data-state=closed] .hrv-trigger::before{background:var(--hrv-closed)}
.hrv-item[data-state=closed]:hover .hrv-trigger::before,.hrv-item[data-state=closed]:focus-within .hrv-trigger::before{background:var(--hrv-closed-hover)}
.hrv-trigger:disabled{cursor:default;opacity:.48}
.hrv-trigger span{writing-mode:vertical-rl;transform:rotate(180deg);white-space:nowrap;font:var(--nn-font-label);font-weight:var(--nn-weight-semibold);letter-spacing:0}
.hrv-trigger:focus-visible{outline:2px solid var(--hrv-focus);outline-offset:2px}
.hrv-separator{display:none;align-self:stretch;width:var(--hrv-separator);flex:0 0 var(--hrv-separator);margin:12px 0;background:var(--hrv-border)}
.hrv-item[data-state=open] .hrv-separator{display:block}
.hrv-panel{width:var(--hrv-panel-width);min-width:0;min-height:var(--hrv-panel-min-height);flex:0 0 var(--hrv-panel-width);padding:16px}
.hrv-item[data-state=closed] .hrv-panel{position:absolute;left:calc(var(--hrv-rail) + var(--hrv-separator));top:0;visibility:hidden;pointer-events:none}
.hrv-item[data-state=open] .hrv-panel{position:relative;visibility:visible;animation:hrv-panel-in 260ms cubic-bezier(.16,1,.3,1) 40ms both}
.hrv[data-ready=false] .hrv-panel{animation:none}
.hrv-panel-inner{min-width:0}
.hrv-panel-inner h2{margin:0;font:var(--nn-font-heading);letter-spacing:0}
.hrv-panel-inner p{margin:12px 0 0;font:var(--nn-font-label)}
.hrv-note{color:var(--hrv-muted)}
.hrv-more{margin-top:16px;border:1px solid var(--hrv-border);border-radius:var(--nn-radius-tag);background:transparent;color:inherit;cursor:pointer;font:var(--nn-font-label);padding:8px 12px}
.hrv-more:focus-visible{outline:2px solid var(--hrv-focus);outline-offset:2px}
@keyframes hrv-panel-in{from{opacity:0;transform:translateX(6px)}to{opacity:1;transform:translateX(0)}}
@media (prefers-reduced-motion:reduce){.hrv-trigger,.hrv-trigger::before{transition:none}.hrv-item[data-state=open] .hrv-panel{animation:none}}
`

export function HorizontalRevealStyles() {
  return <style>{horizontalRevealCss}</style>
}
