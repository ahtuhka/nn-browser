import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from "react"
import * as Select from "@radix-ui/react-select"
import * as Separator from "@radix-ui/react-separator"
import * as Tooltip from "@radix-ui/react-tooltip"
import { Check, ChevronDown } from "lucide-react"
import type { CockpitRuntimeViewProjection, RunMode } from "../model/cockpitRuntimeViewProjection"
import type { CockpitDashboardSettings } from "../model/cockpitUiState"
import { RUN_MODE_LABELS } from "../model/productVocabulary"
import { resolveDialogPortalContainer } from "../shared-ui/components/ui/dialog"

export function Sep({ className, vertical }: { className: string; vertical?: boolean }) {
  return <Separator.Root className={className} decorative orientation={vertical ? "vertical" : "horizontal"} />
}

export function DashRow({ label, strong, value }: { label: ReactNode; strong?: boolean; value: ReactNode }) {
  return (
    <div className={`dashboard-row${strong ? " dashboard-row-strong" : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  )
}

export function HelpDot({ label }: { label: string }) {
  return (
    <Tip label={label}>
      <button aria-label={label} className="help-dot" type="button">
        ?
      </button>
    </Tip>
  )
}

export function RunModeSelect({ onValueChange, portalContainer, value }: { onValueChange: (value: RunMode) => void; portalContainer?: HTMLElement; value: RunMode }) {
  return (
    <Select.Root onValueChange={(next) => onValueChange(next as RunMode)} value={value}>
      <Select.Trigger aria-label={`Режим работы: ${RUN_MODE_LABELS[value]}`} className="mode-select-trigger" data-testid="mode_select" title={RUN_MODE_LABELS[value]}>
        <Select.Value>{RUN_MODE_LABELS[value]}</Select.Value>
        <Select.Icon>
          <ChevronDown size={16} />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal container={portalContainer ?? resolveDialogPortalContainer()}>
        <Select.Content className="mode-select-content" position="popper" sideOffset={8}>
          <Select.Viewport>
            {Object.entries(RUN_MODE_LABELS).map(([runModeKey, label]) => (
              <Select.Item className="mode-select-item" key={runModeKey} value={runModeKey}>
                <Select.ItemText>
                  <span className="mode-select-label">{label}</span>
                </Select.ItemText>
                <Select.ItemIndicator>
                  <Check size={14} />
                </Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  )
}

export function IconButton({ label, portalContainer, src, className = "", ...props }: { label: string; portalContainer?: HTMLElement; src: string; className?: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <Tip label={label} portalContainer={portalContainer}>
      <button {...props} className={`player-button ${className}`} type="button">
        <img alt="" src={src} />
        <span className="sr-only">{label}</span>
      </button>
    </Tip>
  )
}

export function Tip({ children, label, portalContainer }: { children: ReactNode; label: string; portalContainer?: HTMLElement }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal container={portalContainer ?? resolveDialogPortalContainer()}>
        <Tooltip.Content className="tooltip" sideOffset={8}>
          {label}
          <Tooltip.Arrow />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

export function degreesForRouteSlice(count: number, analytics: CockpitRuntimeViewProjection["analytics"]) {
  const total = analytics.good + analytics.meh + analytics.bad + analytics.errors || 1
  return Math.round((count / total) * 360)
}

export function responseCandidateSummary(
  analytics: CockpitRuntimeViewProjection["analytics"],
  policy: CockpitDashboardSettings["routeResponsePolicy"],
) {
  const count = analytics.good + (policy === "respond_good_and_meh" ? analytics.meh : 0)
  return { count, percent: analytics.done ? Math.round((count / analytics.done) * 100) : 0 }
}

export function useSpriteFrame(enabled: boolean) {
  const [frame, setFrame] = useState(0)
  useEffect(() => {
    if (!enabled) return
    const id = window.setInterval(() => setFrame((current) => (current + 1) % 64), 110)
    return () => window.clearInterval(id)
  }, [enabled])
  return frame
}

export function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)")
    const sync = () => setReduced(media.matches)
    sync()
    media.addEventListener("change", sync)
    return () => media.removeEventListener("change", sync)
  }, [])
  return reduced
}
