/* eslint-disable react-refresh/only-export-components */
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react"

import "./hello-onboarding.css"

type BootState = "writing" | "mist" | "done"
const PRIVET_MIST_DELAY_MS = 5_850
const PRIVET_DONE_DELAY_MS = 6_800
const PRIVET_FADE_DURATION_MS = PRIVET_DONE_DELAY_MS - PRIVET_MIST_DELAY_MS
export type DirectoryPickerMode = "read" | "readwrite"

export type WorkspaceFolderSelection = {
  name: string
  pathLabel: string
  /** FileSystemDirectoryHandle or product workspace reference. Fixture preview storage persists only the display label. */
  handle?: unknown
}

export type WorkspaceFolderAccessStatus = "available" | "permission_lost"
export type HelloOnboardingGate = "hello_required" | "workspace_reconnect_required" | "none"

export type HelloOnboardingProps = {
  bootEnabled?: boolean
  /** Fixture preview persistence. Интеграция продукта should pass null and persist through workspace-folder adapter. */
  fixturePreviewStorageKey?: string | null
  /** Рабочая папка продукта writes need readwrite access, so Chrome's native permission warning is expected. */
  directoryPickerMode?: DirectoryPickerMode
  initialWorkspaceFolder?: WorkspaceFolderSelection | null
  /** Embedded browser surfaces remain non-modal so browser chrome stays reachable. */
  modal?: boolean
  /** Интеграция продукта should drive this from getHelloOnboardingGate(...) === "hello_required". */
  open?: boolean
  workspaceFolder?: WorkspaceFolderSelection | null
  onChooseWorkspaceFolder?: () => Promise<WorkspaceFolderSelection | null>
  onCompleteOnboarding?: (workspaceFolder: WorkspaceFolderSelection) => void
  onOpenGuide?: () => void
  onWorkspaceFolderChange?: (workspaceFolder: WorkspaceFolderSelection) => void
}

export const HELLO_ONBOARDING_FIXTURE_PREVIEW_STORAGE_KEY = "nn.helloOnboarding.workspace"
const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden']):not(.hello-hidden-input)",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",")

/*
 * Fixture preview mirror of the Start modal tokens.
 * Интеграция продукта should replace this object with shared project tokens
 * and render the body through the common shadcn/Radix Dialog host.
 */
const START_MODAL_TOKENS = {
  accent: "var(--nn-accent)",
  chromeStep: "var(--nn-text-strong)",
  chromeTitle: "var(--nn-text-muted)",
  text: "var(--nn-text)",
  strong: "var(--nn-text-strong)",
  muted: "var(--nn-text-muted)",
  faint: "var(--nn-text-faint)",
  border: "var(--nn-border)",
  borderSoft: "var(--nn-border-soft)",
  surface: "var(--nn-surface)",
  panel: "var(--nn-surface-muted)",
  danger: "var(--nn-danger)",
  success: "var(--nn-success)",
  primary: "var(--nn-accent)",
  radius: "var(--nn-radius-dialog, 8px)",
  controlHeight: "var(--nn-control-height, 38px)",
  space2: "8px",
  space3: "12px",
  space4: "16px",
  space6: "24px",
  space7: "28px",
  font: "var(--nn-font-sans)",
  mono: "var(--nn-font-mono)",
} as const

const helloTokenVars = {
  "--hello-accent": START_MODAL_TOKENS.accent,
  "--hello-chrome-step": START_MODAL_TOKENS.chromeStep,
  "--hello-chrome-title": START_MODAL_TOKENS.chromeTitle,
  "--hello-text": START_MODAL_TOKENS.text,
  "--hello-strong": START_MODAL_TOKENS.strong,
  "--hello-muted": START_MODAL_TOKENS.muted,
  "--hello-faint": START_MODAL_TOKENS.faint,
  "--hello-border": START_MODAL_TOKENS.border,
  "--hello-border-soft": START_MODAL_TOKENS.borderSoft,
  "--hello-surface": START_MODAL_TOKENS.surface,
  "--hello-panel": START_MODAL_TOKENS.panel,
  "--hello-danger": START_MODAL_TOKENS.danger,
  "--hello-success": START_MODAL_TOKENS.success,
  "--hello-primary": START_MODAL_TOKENS.primary,
  "--hello-radius": START_MODAL_TOKENS.radius,
  "--hello-control-height": START_MODAL_TOKENS.controlHeight,
  "--hello-space-2": START_MODAL_TOKENS.space2,
  "--hello-space-3": START_MODAL_TOKENS.space3,
  "--hello-space-4": START_MODAL_TOKENS.space4,
  "--hello-space-6": START_MODAL_TOKENS.space6,
  "--hello-space-7": START_MODAL_TOKENS.space7,
  "--hello-font": START_MODAL_TOKENS.font,
  "--hello-mono": START_MODAL_TOKENS.mono,
} as CSSProperties

const privetPaths = [
  { duration: 0.92, delay: 0, d: "M48 181 C52 145 56 108 62 74 C92 67 126 68 156 78 C154 113 151 147 148 181" },
  { duration: 0.88, delay: 0.7, d: "M178 224 C184 181 188 136 196 106 C218 97 245 103 253 126 C266 160 221 187 195 164" },
  { duration: 0.35, delay: 1.32, d: "M294 105 C289 131 285 158 288 179" },
  { duration: 0.48, delay: 1.56, d: "M288 179 C316 160 342 125 364 105" },
  { duration: 0.34, delay: 1.9, d: "M364 105 C359 132 356 157 360 179" },
  { duration: 1.04, delay: 2.18, d: "M391 172 C393 150 396 127 401 107 C437 98 465 110 459 130 C455 148 424 151 400 144 M400 144 C444 141 472 153 468 172 C463 193 413 191 391 172" },
  { duration: 0.86, delay: 2.96, d: "M494 150 C543 148 569 124 550 107 C532 91 494 108 489 145 C484 183 527 198 568 166" },
  { duration: 0.42, delay: 3.58, d: "M590 106 C616 102 649 102 677 106" },
  { duration: 0.74, delay: 3.88, d: "M633 106 C627 132 624 158 628 181" },
]

/*
 * Product gate selector for the integration that owns first-run routing.
 * Пустота CandidateProfile намеренно не входит в Hello: профиль
 * completeness belongs to the AI-capable Start slideshow.
 */
export function getHelloOnboardingGate({
  workspaceAccessStatus = "available",
  workspaceFolder,
}: {
  workspaceAccessStatus?: WorkspaceFolderAccessStatus
  workspaceFolder?: WorkspaceFolderSelection | null
}): HelloOnboardingGate {
  if (!workspaceFolder) return "hello_required"
  if (workspaceAccessStatus === "permission_lost") return "workspace_reconnect_required"
  return "none"
}

/*
 * Portable Hello/workspace onboarding.
 * In production pass workspaceFolder/onChooseWorkspaceFolder from
 * workspace-folder adapter, set fixturePreviewStorageKey to null, and let onCompleteOnboarding
 * reveal the cockpit or Start surface. This callback must not start a session.
 */
export function HelloOnboarding({
  bootEnabled = true,
  fixturePreviewStorageKey = HELLO_ONBOARDING_FIXTURE_PREVIEW_STORAGE_KEY,
  directoryPickerMode = "readwrite",
  initialWorkspaceFolder = null,
  modal = true,
  onChooseWorkspaceFolder,
  onCompleteOnboarding,
  onOpenGuide,
  onWorkspaceFolderChange,
  open = true,
  workspaceFolder,
}: HelloOnboardingProps) {
  const [bootFinished, setBootFinished] = useState(!bootEnabled)
  const [localWorkspaceFolder, setLocalWorkspaceFolder] = useState<WorkspaceFolderSelection | null>(
    () => initialWorkspaceFolder ?? readFixturePreviewWorkspaceFolder(fixturePreviewStorageKey),
  )
  const [workspaceError, setWorkspaceError] = useState("")
  const [workspaceErrorPulse, setWorkspaceErrorPulse] = useState(0)
  const dialogRef = useRef<HTMLElement | null>(null)
  const fallbackInputRef = useRef<HTMLInputElement | null>(null)
  const fallbackPickerPendingRef = useRef(false)
  const fallbackPickerChangedRef = useRef(false)
  const fallbackPickerCanceledRef = useRef(false)
  const selectedWorkspaceFolder = workspaceFolder === undefined ? localWorkspaceFolder : workspaceFolder

  useEffect(() => {
    if (!modal || !open || !bootFinished) return undefined

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const dialog = dialogRef.current
    const target = dialog?.querySelector<HTMLElement>(".hello-folder-button, .hello-start-button") ?? dialog
    window.setTimeout(() => target?.focus({ preventScroll: true }), 0)

    return () => {
      if (previousFocus && document.contains(previousFocus)) previousFocus.focus({ preventScroll: true })
    }
  }, [bootFinished, modal, open])

  useEffect(() => {
    const input = fallbackInputRef.current
    if (!input) return undefined

    function onCancel() {
      fallbackPickerCanceledRef.current = true
      fallbackPickerPendingRef.current = false
    }

    input.addEventListener("cancel", onCancel)
    return () => input.removeEventListener("cancel", onCancel)
  }, [])

  async function chooseWorkspace() {
    setWorkspaceError("")

    if (onChooseWorkspaceFolder) {
      try {
        const selected = await onChooseWorkspaceFolder()
        if (selected) commitWorkspaceFolder(selected)
      } catch {
        showWorkspaceError("Не удалось открыть выбор папки. Попробуйте еще раз.")
      }
      return
    }

    const picker = (window as typeof window & {
      showDirectoryPicker?: (options?: { id?: string; mode?: DirectoryPickerMode }) => Promise<{ name: string }>
    }).showDirectoryPicker

    if (picker) {
      try {
        const handle = await picker({ id: "nn-workspace", mode: directoryPickerMode })
        commitWorkspaceFolder({ name: handle.name, pathLabel: handle.name, handle })
        return
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return
      }
    }

    if (!fallbackInputRef.current) {
      showWorkspaceError("Выбор папки недоступен в этом окне.")
      return
    }

    fallbackPickerPendingRef.current = true
    fallbackPickerChangedRef.current = false
    fallbackPickerCanceledRef.current = false
    window.addEventListener("focus", onFallbackPickerFocusReturn, { once: true })
    fallbackInputRef.current.click()
  }

  function commitWorkspaceFolder(choice: WorkspaceFolderSelection) {
    if (workspaceFolder === undefined) setLocalWorkspaceFolder(choice)
    storeFixturePreviewWorkspaceFolder(fixturePreviewStorageKey, choice)
    onWorkspaceFolderChange?.(choice)
    setWorkspaceError("")
  }

  function showWorkspaceError(message: string) {
    setWorkspaceError(message)
    setWorkspaceErrorPulse((pulse) => pulse + 1)
  }

  function onFallbackPickerFocusReturn() {
    window.setTimeout(() => {
      if (!fallbackPickerPendingRef.current || fallbackPickerChangedRef.current || fallbackPickerCanceledRef.current) return
      fallbackPickerPendingRef.current = false
      showWorkspaceError("Папка не выбрана. Попробуйте еще раз.")
    }, 450)
  }

  function onFallbackDirectory(input: HTMLInputElement) {
    fallbackPickerPendingRef.current = false
    fallbackPickerChangedRef.current = true
    const first = input.files?.[0] as (File & { webkitRelativePath?: string }) | undefined
    const folderName = first?.webkitRelativePath?.split("/")[0] || first?.name
    input.value = ""

    if (!folderName) {
      showWorkspaceError("Не удалось определить выбранную папку. Попробуйте еще раз.")
      return
    }

    commitWorkspaceFolder({ name: folderName, pathLabel: folderName })
  }

  function completeHelloOnboarding() {
    if (!selectedWorkspaceFolder) {
      showWorkspaceError("Сначала выберите папку данных NN.")
      return
    }

    onCompleteOnboarding?.(selectedWorkspaceFolder)
  }

  function onDialogKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (!modal || event.key !== "Tab") return

    const dialog = dialogRef.current
    if (!dialog) return

    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isFocusableElement)
    if (!focusable.length) {
      event.preventDefault()
      dialog.focus({ preventScroll: true })
      return
    }

    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus({ preventScroll: true })
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus({ preventScroll: true })
      }
  }

  if (!open) return null

  return (
    <div className="hello-root" style={helloTokenVars}>
      <section
        aria-describedby="hello-copy"
        aria-hidden={!bootFinished ? true : undefined}
        aria-labelledby="hello-title"
        aria-modal={modal ? true : undefined}
        className="hello-dialog"
        data-visible={bootFinished}
        inert={!bootFinished ? true : undefined}
        onKeyDown={onDialogKeyDown}
        ref={dialogRef}
        role={modal ? "dialog" : "region"}
        tabIndex={-1}
      >
        <div className="hello-hero">
          <div>
            <p className="hello-kicker">первый запуск</p>
            <h1 id="hello-title">К поиску работы, но быстрее</h1>
          </div>
          <p id="hello-copy">
            NN - это как автомобиль: до работы доедете быстрее, чем дойдете пешком. Да, нужно уметь рулить, а финальная точка может разочаровать. Но
            если знать как и куда ехать - это лучше и быстрее чем пешком.
          </p>
        </div>

        <div className="hello-media-panel">
          <div className="hello-guide-card">
            <span className="hello-guide-kicker">быстрый старт</span>
            <strong>Откройте текстовый гайд</strong>
            <p>Он проведет по первому запуску без лишней техники: установка, папка данных, источник вакансий, режим, старт и отчет.</p>
            <button className="hello-guide-button" disabled={!onOpenGuide} onClick={onOpenGuide} type="button">
              Открыть быстрый гайд
            </button>
          </div>

          <div className="hello-briefing">
            <p>Видео появится позже, а сейчас вместо заглушки лучше пройти текстовый маршрут.</p>
            <p>Авторизуйтесь на сайте вакансий и DeepSeek, выберите папку данных, затем откройте гайд и запустите первый спокойный прогон.</p>
          </div>
        </div>

        <div className="hello-workspace-row">
          <div className="hello-workspace-copy">
            <strong>Папка данных NN</strong>
            <span>
              {selectedWorkspaceFolder ? (
                <>
                  Выбрано: <b>{selectedWorkspaceFolder.pathLabel}</b>
                </>
              ) : (
                "Таблицы вакансий, журнал и диагностика будут храниться локально на вашем компьютере."
              )}
            </span>
          </div>
          <button className="hello-folder-button" data-chosen={Boolean(selectedWorkspaceFolder)} onClick={chooseWorkspace} type="button">
            {selectedWorkspaceFolder ? "Изменить папку" : "Выбрать папку"}
          </button>
          <input
            aria-hidden="true"
            className="hello-hidden-input"
            onChange={(event) => onFallbackDirectory(event.currentTarget)}
            ref={fallbackInputRef}
            type="file"
            {...({ directory: "", webkitdirectory: "" } as Record<string, string>)}
          />
        </div>

        <footer className="hello-footer">
          {workspaceError ? (
            <p className="hello-start-warning" key={workspaceErrorPulse} role="alert">
              {workspaceError}
            </p>
          ) : (
            <span className="hello-footer-spacer" aria-hidden="true" />
          )}
          <button className="hello-start-button" onClick={completeHelloOnboarding} type="button">
            К поиску работы мечты
          </button>
        </footer>
      </section>

      {open && bootEnabled && !bootFinished ? <PrivetBootSplash onDone={() => setBootFinished(true)} /> : null}
    </div>
  )
}

export function PrivetBootSplash({ onDone, ready = true }: { onDone?: () => void; ready?: boolean }) {
  const [state, setState] = useState<BootState>("writing")
  const [minimumDurationElapsed, setMinimumDurationElapsed] = useState(false)
  const timersRef = useRef<number[]>([])
  const finishedRef = useRef(false)
  const onDoneRef = useRef(onDone)
  onDoneRef.current = onDone

  function finish() {
    if (finishedRef.current) return
    finishedRef.current = true
    for (const timer of timersRef.current) window.clearTimeout(timer)
    timersRef.current = []
    setState("done")
    onDoneRef.current?.()
  }

  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      finish()
      return undefined
    }

    const minimumTimer = window.setTimeout(() => setMinimumDurationElapsed(true), PRIVET_MIST_DELAY_MS)
    timersRef.current = [minimumTimer]
    return () => {
      window.clearTimeout(minimumTimer)
      timersRef.current = []
    }
  }, [])

  useEffect(() => {
    if (!minimumDurationElapsed || !ready || finishedRef.current) return
    setState("mist")
    const doneTimer = window.setTimeout(finish, PRIVET_FADE_DURATION_MS)
    timersRef.current.push(doneTimer)
    return () => window.clearTimeout(doneTimer)
  }, [minimumDurationElapsed, ready])

  if (state === "done") return null
  return (
    <>
      <button className="hello-boot-skip" type="button" onClick={finish}>Пропустить заставку</button>
      <PrivetBootOverlay state={state} />
    </>
  )
}

function PrivetBootOverlay({ state }: { state: Exclude<BootState, "done"> }) {
  const fadeDelay = useMemo(() => Math.max(...privetPaths.map((path) => path.delay + path.duration)) + 0.85, [])
  const svgId = useId().replaceAll(":", "")
  const gradientId = `${svgId}-privet-gradient`

  return (
    <div className="privet-boot" data-state={state} aria-hidden="true">
      <svg className="privet-boot-word" viewBox="-80 0 880 260" fill="none" strokeWidth="15" strokeLinecap="round" strokeLinejoin="round">
        <defs>
          <linearGradient id={gradientId} x1="48" x2="677" y1="130" y2="130" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#de3324" />
            <stop offset="0.333" stopColor="#f4d34b" />
            <stop offset="0.666" stopColor="#86ee93" />
            <stop offset="1" stopColor="#a7ebe6" />
          </linearGradient>
        </defs>
        {privetPaths.map((path, index) => (
          <path
            d={path.d}
            key={index}
            pathLength={1}
            stroke={`url(#${gradientId})`}
            style={{
              "--privet-duration": `${path.duration}s`,
              "--privet-delay": `${path.delay}s`,
              "--privet-fade-delay": `${fadeDelay}s`,
            } as CSSProperties}
          />
        ))}
      </svg>
    </div>
  )
}

function readFixturePreviewWorkspaceFolder(fixturePreviewStorageKey: string | null): WorkspaceFolderSelection | null {
  try {
    if (!fixturePreviewStorageKey || typeof window === "undefined") return null
    const value = window.localStorage.getItem(fixturePreviewStorageKey)
    if (!value) return null
    const parsed = JSON.parse(value) as Partial<WorkspaceFolderSelection>
    if (!parsed.name || !parsed.pathLabel) return null
    return { name: parsed.name, pathLabel: parsed.pathLabel }
  } catch {
    return null
  }
}

function storeFixturePreviewWorkspaceFolder(fixturePreviewStorageKey: string | null, choice: WorkspaceFolderSelection) {
  try {
    if (!fixturePreviewStorageKey || typeof window === "undefined") return
    window.localStorage.setItem(fixturePreviewStorageKey, JSON.stringify({ name: choice.name, pathLabel: choice.pathLabel }))
  } catch {
    return
  }
}

function isFocusableElement(element: HTMLElement) {
  const style = window.getComputedStyle(element)
  return style.display !== "none" && style.visibility !== "hidden" && element.getClientRects().length > 0
}
