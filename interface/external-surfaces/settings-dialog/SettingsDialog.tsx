import { useState } from "react"

import { Button } from "./ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog"
import { cn } from "./ui/utils"

import { SettingsDialogContent, type SettingsDialogContentProps } from "./SettingsDialogContent"
import { createDefaultSettingsDialogState, type SettingsDialogAction, type SettingsDialogState } from "./settingsDialogModel"

export { SettingsDialogContent } from "./SettingsDialogContent"
export type { SettingsDialogContentProps } from "./SettingsDialogContent"

export type SettingsDialogProps = SettingsDialogContentProps & {
  defaultOpen?: boolean
  forcedTheme?: "light" | "dark"
  modal?: boolean
  onOpenChange?: (open: boolean) => void
  onSave?: (state: SettingsDialogState) => void
  open?: boolean
}

export function SettingsDialog({
  activeTab,
  className,
  defaultOpen = true,
  defaultTab,
  forcedTheme,
  modal,
  onAction,
  onActiveTabChange,
  onAddUnwantedEmployerRule,
  onAddUnwantedKeywordRule,
  onChange,
  onDeleteLocalProductData,
  onExportDiagnostics,
  onOpenChange,
  onReconnectWorkspace,
  onSave,
  onTestNotificationSound,
  open,
  resultsTable,
  scrollable,
  sessionLocked,
  value,
  visibleTabs,
  workspace,
}: SettingsDialogProps) {
  const [innerOpen, setInnerOpen] = useState(defaultOpen)
  const [innerState, setInnerState] = useState(() => value ?? createDefaultSettingsDialogState())
  const dialogOpen = open ?? innerOpen
  const state = value ?? innerState
  const explicitTheme = forcedTheme ?? (state.general.themeMode === "system" ? undefined : state.general.themeMode)

  function setOpen(nextOpen: boolean) {
    if (open === undefined) setInnerOpen(nextOpen)
    onOpenChange?.(nextOpen)
  }

  function setState(nextState: SettingsDialogState) {
    if (value === undefined) setInnerState(nextState)
    onChange?.(nextState)
  }

  function runAction(action: SettingsDialogAction, nextState = state) {
    if (action === "save_settings") onSave?.(nextState)
    onAction?.(action, nextState)
  }

  return (
    <Dialog modal={modal} open={dialogOpen} onOpenChange={setOpen}>
      <DialogContent data-theme={explicitTheme} className={cn("h-[calc(100dvh-160px)] max-h-[calc(100dvh-160px)] w-[min(900px,calc(100dvw-48px))] overflow-visible border-0 bg-transparent p-0 shadow-none", className)}>
        <div className="settings-dialog-shell grid h-full min-h-0 overflow-hidden rounded-lg" data-theme={explicitTheme}>
          <DialogTitle className="sr-only">Настройки NN</DialogTitle>
          <DialogDescription className="sr-only">Настройки профиля, фильтров, режима работы и результатов NN.</DialogDescription>
          <SettingsDialogContent
            activeTab={activeTab}
            className="settings-dialog-content-body min-h-0 px-3 pb-4 pt-3 sm:px-5"
            defaultTab={defaultTab}
            forcedTheme={forcedTheme}
            onAction={runAction}
            onActiveTabChange={onActiveTabChange}
            onAddUnwantedEmployerRule={onAddUnwantedEmployerRule}
            onAddUnwantedKeywordRule={onAddUnwantedKeywordRule}
            onChange={setState}
            onDeleteLocalProductData={onDeleteLocalProductData}
            onExportDiagnostics={onExportDiagnostics}
            onReconnectWorkspace={onReconnectWorkspace}
            onTestNotificationSound={onTestNotificationSound}
            resultsTable={resultsTable}
            scrollable={scrollable ?? true}
            sessionLocked={sessionLocked}
            value={state}
            visibleTabs={visibleTabs}
            workspace={workspace}
          />
        </div>
        <nav aria-label="Действия с настройками" className="settings-dialog-actions">
          <Button className="settings-dialog-action settings-dialog-action-close" onClick={() => setOpen(false)} variant="ghost">
            Закрыть
          </Button>
          <Button className="settings-dialog-action settings-dialog-action-save" onClick={() => runAction("save_settings")} variant="ghost">
            Сохранить настройки
          </Button>
        </nav>
      </DialogContent>
    </Dialog>
  )
}
