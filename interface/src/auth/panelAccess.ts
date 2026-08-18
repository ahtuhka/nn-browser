const PANEL_LOGIN_SESSION_KEY = "nn.panel.login.granted.v1"
const NATIVE_WELCOME_STORAGE_KEY = "nn.native_welcome.seen.v1"

export const PANEL_LOGIN_ENABLED = false

export function readPanelLoginSession(): boolean {
  try {
    return window.sessionStorage.getItem(PANEL_LOGIN_SESSION_KEY) === "granted"
  } catch {
    return false
  }
}

export function writePanelLoginSession(): void {
  try {
    window.sessionStorage.setItem(PANEL_LOGIN_SESSION_KEY, "granted")
  } catch {
    // A blocked session store must not retain credentials; access still lasts for this mounted surface.
  }
}

export function readNativeWelcomeSeen(): boolean {
  try {
    return window.localStorage.getItem(NATIVE_WELCOME_STORAGE_KEY) === "seen"
  } catch {
    return false
  }
}

export function writeNativeWelcomeSeen(): void {
  try {
    window.localStorage.setItem(NATIVE_WELCOME_STORAGE_KEY, "seen")
  } catch {
    // If storage is unavailable, replaying a harmless welcome next launch is safer than blocking startup.
  }
}
