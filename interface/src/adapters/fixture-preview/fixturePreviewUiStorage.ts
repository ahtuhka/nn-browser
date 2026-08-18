import type { WorkspaceFolderSelection } from "../../hello-onboarding/HelloOnboarding"
import type { SettingsDialogState } from "@settings-dialog/model"
import { DEFAULT_COCKPIT_WORKSPACE_FOLDER } from "../../model/cockpitDefaults"
import {
  parseDesktopCockpitSettings,
  type DesktopUserSettingsDocument,
  type DesktopUserSettingsUpdate,
} from "../../../../code/src/desktop/userSettings"

export const FIXTURE_PREVIEW_WORKSPACE_KEY = "nn.fixturePreviewCockpit.workspace"
export const FIXTURE_PREVIEW_SETTINGS_KEY = "nn.fixturePreviewCockpit.settings"
export const DEFAULT_FIXTURE_PREVIEW_WORKSPACE_FOLDER = DEFAULT_COCKPIT_WORKSPACE_FOLDER

export type LocalProductDataDeleteScope = "settings" | "session_artifacts" | "all_local_product_data"

type StoredWorkspaceFolder = Pick<WorkspaceFolderSelection, "name" | "pathLabel">
type SettingsListener = (settings: SettingsDialogState | null) => void

const settingsListeners = new Set<SettingsListener>()

const storageSnapshot: {
  hydrated: boolean
  settings: SettingsDialogState | null
  workspace: StoredWorkspaceFolder | null
} = {
  hydrated: false,
  settings: null,
  workspace: null,
}

export async function hydrateFixturePreviewCockpitStorageSnapshot() {
  const desktop = desktopSettingsApi()
  if (desktop) {
    const result = await desktop.getUserSettings()
    if (result.ok) {
      let document = result.value
      const legacySettings = document.cockpitSettings === null ? readLocalSettings() : null
      if (legacySettings) {
        const migrated = await desktop.updateUserSettings({ section: "cockpit", value: legacySettings })
        if (migrated.ok) {
          document = migrated.value
          removeLocalItem(FIXTURE_PREVIEW_SETTINGS_KEY)
        }
      }
      const legacyWorkspace = document.workspaceFolder === null ? readLocalWorkspaceFolder() : null
      if (legacyWorkspace) {
        const migrated = await desktop.updateUserSettings({ section: "workspace", value: legacyWorkspace })
        if (migrated.ok) {
          document = migrated.value
          removeLocalItem(FIXTURE_PREVIEW_WORKSPACE_KEY)
        }
      }
      storageSnapshot.workspace = document.workspaceFolder
      storageSnapshot.settings = document.cockpitSettings
    } else {
      storageSnapshot.workspace = readLocalWorkspaceFolder()
      storageSnapshot.settings = readLocalSettings()
    }
  } else {
    storageSnapshot.workspace = readLocalWorkspaceFolder()
    storageSnapshot.settings = readLocalSettings()
  }
  storageSnapshot.hydrated = true
  notifySettingsListeners()
}

export function readStoredWorkspaceFolderSnapshot(): WorkspaceFolderSelection | null {
  const workspace = storageSnapshot.workspace ?? readLocalWorkspaceFolder()
  if (workspace) return { ...workspace }
  return null
}

export function persistFixturePreviewWorkspaceFolder(folder: WorkspaceFolderSelection) {
  const storedFolder: StoredWorkspaceFolder = { name: folder.name, pathLabel: folder.pathLabel }

  storageSnapshot.workspace = storedFolder
  const desktop = desktopSettingsApi()
  if (desktop) persistDesktopUpdate(desktop, { section: "workspace", value: storedFolder })
  else writeLocalWorkspaceFolder(storedFolder)
}

export function readStoredSettingsSnapshot() {
  return storageSnapshot.settings ?? readLocalSettings()
}

export function persistFixturePreviewSettings(settings: SettingsDialogState) {
  storageSnapshot.settings = settings
  const desktop = desktopSettingsApi()
  if (desktop) persistDesktopUpdate(desktop, { section: "cockpit", value: settings })
  else writeLocalSettings(settings)
  notifySettingsListeners()
}

export function subscribeStoredSettings(listener: SettingsListener) {
  settingsListeners.add(listener)
  return () => { settingsListeners.delete(listener) }
}

export function clearFixturePreviewCockpitStorage(scope: LocalProductDataDeleteScope) {
  if (scope === "settings" || scope === "all_local_product_data") {
    storageSnapshot.settings = null
    removeLocalItem(FIXTURE_PREVIEW_SETTINGS_KEY)
    const desktop = desktopSettingsApi()
    if (desktop) persistDesktopUpdate(desktop, { section: "cockpit", value: null })
    notifySettingsListeners()
  }
  if (scope === "all_local_product_data") {
    storageSnapshot.workspace = null
    removeLocalItem(FIXTURE_PREVIEW_WORKSPACE_KEY)
    const desktop = desktopSettingsApi()
    if (desktop) persistDesktopUpdate(desktop, { section: "workspace", value: null })
  }
}

function notifySettingsListeners() {
  for (const listener of settingsListeners) listener(storageSnapshot.settings)
}

function toStoredWorkspaceFolder(value: unknown): StoredWorkspaceFolder | null {
  if (typeof value !== "object" || value === null) return null
  if (!("name" in value) || !("pathLabel" in value)) return null
  if (typeof value.name !== "string" || typeof value.pathLabel !== "string") return null
  return { name: value.name, pathLabel: value.pathLabel }
}

function readLocalWorkspaceFolder(): StoredWorkspaceFolder | null {
  try {
    if (typeof window === "undefined") return null
    const raw = window.localStorage.getItem(FIXTURE_PREVIEW_WORKSPACE_KEY)
    if (!raw) return null
    return toStoredWorkspaceFolder(JSON.parse(raw))
  } catch {
    return null
  }
}

function readLocalSettings(): SettingsDialogState | null {
  try {
    if (typeof window === "undefined") return null
    const raw = window.localStorage.getItem(FIXTURE_PREVIEW_SETTINGS_KEY)
    if (!raw) return null
    return toStoredSettings(JSON.parse(raw))
  } catch {
    return null
  }
}

function writeLocalWorkspaceFolder(folder: StoredWorkspaceFolder) {
  try {
    if (typeof window === "undefined") return
    window.localStorage.setItem(FIXTURE_PREVIEW_WORKSPACE_KEY, JSON.stringify(folder))
  } catch {
    return
  }
}

function writeLocalSettings(settings: SettingsDialogState) {
  try {
    if (typeof window === "undefined") return
    window.localStorage.setItem(FIXTURE_PREVIEW_SETTINGS_KEY, JSON.stringify(settings))
  } catch {
    return
  }
}

function removeLocalItem(key: string) {
  try {
    if (typeof window === "undefined") return
    window.localStorage.removeItem(key)
  } catch {
    return
  }
}

function toStoredSettings(value: unknown): SettingsDialogState | null {
  try {
    return parseDesktopCockpitSettings(value)
  } catch {
    return null
  }
}

type DesktopSettingsApi = {
  getUserSettings(): Promise<{ ok: true; value: DesktopUserSettingsDocument } | { ok: false }>
  updateUserSettings(update: DesktopUserSettingsUpdate): Promise<{ ok: true; value: DesktopUserSettingsDocument } | { ok: false }>
}

function desktopSettingsApi(): DesktopSettingsApi | null {
  if (typeof window === "undefined") return null
  const desktop = (window as unknown as { nnDesktop?: Partial<DesktopSettingsApi> }).nnDesktop
  return typeof desktop?.getUserSettings === "function" && typeof desktop.updateUserSettings === "function"
    ? desktop as DesktopSettingsApi
    : null
}

function persistDesktopUpdate(desktop: DesktopSettingsApi, update: DesktopUserSettingsUpdate) {
  void desktop.updateUserSettings(update)
    .then((result) => { if (!result.ok) notifyWriteFailure() })
    .catch(notifyWriteFailure)
}

function notifyWriteFailure() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("nn:user-settings-write-failed"))
}
