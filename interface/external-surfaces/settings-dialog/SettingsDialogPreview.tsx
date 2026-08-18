import { useEffect, useState } from "react"
import { toast } from "sonner"

import { SettingsDialog } from "./SettingsDialog"
import { createDefaultSettingsDialogState, type SettingsDialogAction, type SettingsDialogState, type SettingsTab } from "./settingsDialogModel"

type DialogId = "profile" | "filters" | "work" | "results" | "settings"

export function SettingsDialogPreview() {
  const [open, setOpen] = useState(true)
  const [activeTab, setActiveTab] = useState<SettingsTab>("results")
  const [settings, setSettings] = useState<SettingsDialogState>(() => createDefaultSettingsDialogState())

  useEffect(() => {
    const root = document.documentElement
    const themeMode = settings.general.themeMode
    const applyTheme = (theme: "dark" | "light") => {
      root.dataset.theme = theme
      root.style.colorScheme = theme
    }
    if (themeMode === "system") {
      const media = window.matchMedia?.("(prefers-color-scheme: dark)")
      const applySystemTheme = () => applyTheme(media?.matches ? "dark" : "light")
      applySystemTheme()
      media?.addEventListener?.("change", applySystemTheme)
      return () => media?.removeEventListener?.("change", applySystemTheme)
    }
    applyTheme(themeMode)
    return undefined
  }, [settings.general.themeMode])

  function openDockDialog(dialog: DialogId) {
    if (dialog === "settings") setOpen(true)
  }

  function handleAction(action: SettingsDialogAction) {
    const labels: Record<SettingsDialogAction, string> = {
      save_settings: "Настройки сохранены",
    }

    toast(labels[action])
  }

  return (
    <>
      <main className="sidepanel-root">
        <div className="cockpit-shell">
          <div className="command-bar">
            <div className="command-bar-actions">
              <strong className="text-sm">Настройки NN</strong>
            </div>
          </div>
          <section className="cockpit-main">
            <div className="cockpit-section">
              <div className="section-heading">
                <div>
                  <h2>Предпросмотр интерфейса</h2>
                  <p>Нижний dock открывает те же вкладки, что будут жить в основной панели.</p>
                </div>
              </div>
              <div className="policy-grid">
                <div className="policy-control">
                  <span>Лимит откликов</span>
                  <strong>{settings.workMode.dailyResponseLimit}</strong>
                </div>
                <div className="policy-control">
                  <span>Рабочее окно</span>
                  <strong>{settings.workMode.schedulePolicy.windowStartLocalTime}–{settings.workMode.schedulePolicy.windowEndLocalTime}</strong>
                </div>
                <div className="policy-control">
                  <span>Фильтр компаний</span>
                  <strong>{settings.savedFilterSettings.unwantedEmployerRules.mode}</strong>
                </div>
              </div>
            </div>
          </section>
          <PreviewDock
            onOpenDialog={openDockDialog}
            onSettingsTabChange={(tab) => {
              setActiveTab(tab)
              setOpen(true)
            }}
          />
        </div>
      </main>

      <SettingsDialog
        activeTab={activeTab}
        onAction={(action) => handleAction(action)}
        onActiveTabChange={setActiveTab}
        onChange={setSettings}
        onOpenChange={setOpen}
        open={open}
        value={settings}
      />
    </>
  )
}

function PreviewDock({ onOpenDialog, onSettingsTabChange }: { onOpenDialog: (dialog: DialogId) => void; onSettingsTabChange: (tab: SettingsTab) => void }) {
  const items: Array<{ dialog: DialogId; label: string; tab?: SettingsTab }> = [
    { dialog: "profile", label: "Профиль", tab: "profile" },
    { dialog: "filters", label: "Фильтры", tab: "filters" },
    { dialog: "work", label: "Режим", tab: "work_mode" },
    { dialog: "results", label: "Результаты", tab: "results" },
    { dialog: "settings", label: "Общее", tab: "general_settings" },
  ]

  return (
    <nav className="settings-preview-dock dock" aria-label="Разделы NN">
      {items.map((item) => (
        <button
          className="settings-preview-dock-button"
          key={item.dialog}
          onClick={() => {
            if (item.tab) onSettingsTabChange(item.tab)
            else onOpenDialog(item.dialog)
          }}
          type="button"
        >
          <span>{item.label}</span>
        </button>
      ))}
    </nav>
  )
}
