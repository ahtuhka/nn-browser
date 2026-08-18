import * as React from "react"
import { createPortal } from "react-dom"

import { resolveDialogPortalContainer } from "../../src/shared-ui/components/ui/dialog"
import { HorizontalRevealChoiceGroup, HorizontalRevealStyles, type HorizontalRevealItem } from "./horizontalReveal"

export type SharedResumePolicyMode = "single_selected_resume" | "semantic_best_fit" | "ab_test_rotation"
export type SharedVisibleResumePolicyMode = Exclude<SharedResumePolicyMode, "single_selected_resume">
export type SharedSemanticFallbackPolicy = "allow_semantic_substitution" | "strict_semantic_resume_only"
export type SharedResumeBucketName = "primary" | "used" | "ignored"
export type SharedResumeCandidate = { id: string; title: string }
export type SharedResumePolicySnapshot = {
  resumeUsageMode: SharedResumePolicyMode
  selectedResumeIds: string[]
  ignoredResumeIds: string[]
  semanticDefaultResumeId: string | null
  instructionForSemanticResumeChoice: string | null
  semanticFallbackPolicy: SharedSemanticFallbackPolicy | null
}

type ResumeBucketByResumeId = Record<string, SharedResumeBucketName>

const RESUME_BUCKET_ORDER: SharedResumeBucketName[] = ["primary", "used", "ignored"]
const RESUME_BUCKET_LABEL: Record<SharedResumeBucketName, string> = { primary: "Главное резюме", used: "Используемые резюме", ignored: "Игнорируемые резюме" }
const RESUME_BUCKET_MARK: Record<SharedResumeBucketName, string> = { primary: "👑", used: "🟢", ignored: "🔴" }
const FALLBACK_COPY: Record<SharedSemanticFallbackPolicy, string> = {
  allow_semantic_substitution: "Откликаться выбранным по смыслу, но можно заменить если иначе никак",
  strict_semantic_resume_only: "Откликаться строго выбранным по смыслу резюме",
}

const INSTRUCTION_PLACEHOLDER = "Минимум 20 символов. Искусственному интеллекту нужна инструкция в каких случаях применять то или иное резюме"
const SINGLE_SELECTED_RESUME_NOTICE = "NN будет откликаться только этим резюме. Если оно станет недоступно, такие вакансии попадут в «Нужно внимание». Чтобы разрешить запасные варианты, выбери несколько резюме и режим «Выбирать резюме по смыслу»."

function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ")
}

function getVisibleBucketForMode(section: SharedResumeBucketName, visibleResumePolicyMode: SharedVisibleResumePolicyMode): SharedResumeBucketName {
  return visibleResumePolicyMode === "ab_test_rotation" && section === "primary" ? "used" : section
}

function findPrimaryResumeId(resumes: SharedResumeCandidate[], resumeBucketById: ResumeBucketByResumeId) {
  return resumes.find((resume) => resumeBucketById[resume.id] === "primary")?.id ?? null
}

function policyToBuckets(resumes: SharedResumeCandidate[], policy: SharedResumePolicySnapshot): ResumeBucketByResumeId {
  const selected = new Set(policy.selectedResumeIds)
  const ignored = new Set(policy.ignoredResumeIds)
  const next: ResumeBucketByResumeId = {}

  resumes.forEach((resume) => {
    if (ignored.has(resume.id)) next[resume.id] = "ignored"
    else if (policy.resumeUsageMode === "semantic_best_fit" && policy.semanticDefaultResumeId === resume.id) next[resume.id] = "primary"
    else if (selected.has(resume.id)) next[resume.id] = "used"
    else next[resume.id] = "ignored"
  })

  return next
}

function bucketsToPolicy({
  allowAbTest,
  policy,
  resumeBucketById,
  resumes,
  visibleResumePolicyMode,
}: {
  allowAbTest: boolean
  policy: SharedResumePolicySnapshot
  resumeBucketById: ResumeBucketByResumeId
  resumes: SharedResumeCandidate[]
  visibleResumePolicyMode: SharedVisibleResumePolicyMode
}): SharedResumePolicySnapshot {
  const selectedResumeIds = resumes
    .filter((resume) => getVisibleBucketForMode(resumeBucketById[resume.id] ?? "ignored", visibleResumePolicyMode) !== "ignored")
    .map((resume) => resume.id)
  const ignoredResumeIds = resumes
    .filter((resume) => getVisibleBucketForMode(resumeBucketById[resume.id] ?? "ignored", visibleResumePolicyMode) === "ignored")
    .map((resume) => resume.id)
  const explicitPrimaryResumeId = findPrimaryResumeId(resumes, resumeBucketById) ?? selectedResumeIds[0] ?? null
  const resumeUsageMode: SharedResumePolicyMode =
    selectedResumeIds.length === 1 ? "single_selected_resume" : allowAbTest ? visibleResumePolicyMode : "semantic_best_fit"

  return {
    ...policy,
    resumeUsageMode,
    selectedResumeIds,
    ignoredResumeIds,
    semanticDefaultResumeId: resumeUsageMode === "semantic_best_fit" ? explicitPrimaryResumeId : null,
    instructionForSemanticResumeChoice: resumeUsageMode === "semantic_best_fit" ? (policy.instructionForSemanticResumeChoice ?? "") : "",
    semanticFallbackPolicy: resumeUsageMode === "semantic_best_fit" ? (policy.semanticFallbackPolicy ?? "allow_semantic_substitution") : "allow_semantic_substitution",
  }
}

function moveResumeToBucket(
  resumes: SharedResumeCandidate[],
  resumeBucketById: ResumeBucketByResumeId,
  resumeId: string,
  targetBucket: SharedResumeBucketName,
  visibleResumePolicyMode: SharedVisibleResumePolicyMode,
) {
  const normalizedTargetBucket = visibleResumePolicyMode === "ab_test_rotation" && targetBucket === "primary" ? "used" : targetBucket
  const next = { ...resumeBucketById, [resumeId]: normalizedTargetBucket }

  if (normalizedTargetBucket === "primary") {
    resumes.forEach((resume) => {
      if (resume.id !== resumeId && next[resume.id] === "primary") next[resume.id] = "used"
    })
  }

  return next
}

function ResumeDndSeparator() {
  return <div className="rpd-dnd-separator" aria-hidden="true" />
}

function ResumeBucketList({
  activeId,
  activeTargetBucket,
  measuring = false,
  onKeyDown,
  onPointerDown,
  onRowRef,
  pointerDelta,
  resumeBucketById,
  resumes,
  visibleResumePolicyMode,
}: {
  activeId?: string | null
  activeTargetBucket?: SharedResumeBucketName | null
  measuring?: boolean
  onKeyDown?: (event: React.KeyboardEvent<HTMLButtonElement>, id: string) => void
  onPointerDown?: (event: React.PointerEvent<HTMLButtonElement>, id: string) => void
  onRowRef?: (id: string, node: HTMLButtonElement | null) => void
  pointerDelta?: { x: number; y: number }
  resumeBucketById: ResumeBucketByResumeId
  resumes: SharedResumeCandidate[]
  visibleResumePolicyMode: SharedVisibleResumePolicyMode
}) {
  const visibleBucketsForCurrentMode = visibleResumePolicyMode === "ab_test_rotation" ? RESUME_BUCKET_ORDER.filter((section) => section !== "primary") : RESUME_BUCKET_ORDER
  const buckets = visibleBucketsForCurrentMode.map((section) => ({
    section,
    items: resumes.filter((resume) => getVisibleBucketForMode(resumeBucketById[resume.id] ?? "ignored", visibleResumePolicyMode) === section),
  }))

  return (
    <div className="rpd-buckets">
      {buckets.map(({ section, items }, index) => (
        <React.Fragment key={section}>
          {index > 0 ? <ResumeDndSeparator /> : null}
          <section className={cn("rpd-bucket", activeTargetBucket === section && "is-target")} data-resume-section={section} aria-label={RESUME_BUCKET_LABEL[section]}>
            <div className="rpd-bucket-label">{RESUME_BUCKET_LABEL[section]}</div>
            <div className="rpd-bucket-stack">
              {items.map((resume) => {
                const currentBucket = getVisibleBucketForMode(resumeBucketById[resume.id] ?? "ignored", visibleResumePolicyMode)
                const active = activeId === resume.id
                const style = active && pointerDelta ? ({ transform: `translate3d(${pointerDelta.x}px, ${pointerDelta.y}px, 0)` } as React.CSSProperties) : undefined

                return (
                  <button
                    aria-label={`${resume.title}, ${RESUME_BUCKET_LABEL[currentBucket]}`}
                    className={cn("rpd-row", `is-${currentBucket}`, active && "is-dragging")}
                    data-resume-row={resume.id}
                    key={resume.id}
                    onKeyDown={measuring ? undefined : (event) => onKeyDown?.(event, resume.id)}
                    onPointerDown={measuring ? undefined : (event) => onPointerDown?.(event, resume.id)}
                    ref={measuring ? undefined : (node) => onRowRef?.(resume.id, node)}
                    style={style}
                    tabIndex={measuring ? -1 : 0}
                    type="button"
                  >
                    <span className="rpd-mark" aria-hidden="true">{RESUME_BUCKET_MARK[currentBucket]}</span>
                    <span className="rpd-row-title">{resume.title}</span>
                  </button>
                )
              })}
              {!items.length ? <div className="rpd-empty">Можно перетащить резюме сюда при помощи мышки</div> : null}
            </div>
          </section>
        </React.Fragment>
      ))}
    </div>
  )
}

function ResumeBucketDnd({
  items,
  onItemsChange,
  value,
  visibleResumePolicyMode,
}: {
  items: SharedResumeCandidate[]
  onItemsChange: (next: ResumeBucketByResumeId) => void
  value: ResumeBucketByResumeId
  visibleResumePolicyMode: SharedVisibleResumePolicyMode
}) {
  const rowRefs = React.useRef(new Map<string, HTMLButtonElement>())
  const previousRects = React.useRef(new Map<string, DOMRect>())
  const fullMeasureRef = React.useRef<HTMLDivElement | null>(null)
  const capMeasureRef = React.useRef<HTMLDivElement | null>(null)
  const [visibleHeight, setVisibleHeight] = React.useState<number | null>(null)
  const [pointerDrag, setPointerDrag] = React.useState<{ id: string; pointerId: number; startX: number; startY: number; x: number; y: number; target: SharedResumeBucketName | null } | null>(null)
  const pointerDragRef = React.useRef<typeof pointerDrag>(null)
  const [keyboardDrag, setKeyboardDrag] = React.useState<{ id: string; target: SharedResumeBucketName } | null>(null)
  const activeId = pointerDrag?.id ?? keyboardDrag?.id ?? null
  const activeTargetBucket = pointerDrag?.target ?? keyboardDrag?.target ?? null
  const pointerDelta = pointerDrag ? { x: pointerDrag.x, y: pointerDrag.y } : undefined
  const capItems = items.slice(0, 5)

  const setRowRef = React.useCallback((id: string, node: HTMLButtonElement | null) => {
    if (node) rowRefs.current.set(id, node)
    else rowRefs.current.delete(id)
  }, [])

  const prepareFlip = React.useCallback(() => {
    previousRects.current.clear()
    rowRefs.current.forEach((node, id) => previousRects.current.set(id, node.getBoundingClientRect()))
  }, [])

  React.useLayoutEffect(() => {
    const rects = previousRects.current
    if (!rects.size) return
    rowRefs.current.forEach((node, id) => {
      const previous = rects.get(id)
      if (!previous) return
      const next = node.getBoundingClientRect()
      const dx = previous.left - next.left
      const dy = previous.top - next.top
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        node.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0, 0)" }], { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" })
      }
    })
    rects.clear()
  }, [items, visibleResumePolicyMode, value])

  const measureHeight = React.useCallback(() => {
    const full = fullMeasureRef.current?.getBoundingClientRect().height ?? 0
    const cap = capMeasureRef.current?.getBoundingClientRect().height ?? full
    setVisibleHeight(Math.ceil(Math.min(full, cap || full)))
  }, [])

  React.useLayoutEffect(() => {
    measureHeight()
    const nodes = [fullMeasureRef.current, capMeasureRef.current].filter(Boolean) as HTMLElement[]
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measureHeight)
      return () => window.removeEventListener("resize", measureHeight)
    }
    const observer = new ResizeObserver(measureHeight)
    nodes.forEach((node) => observer.observe(node))
    return () => observer.disconnect()
  }, [items, measureHeight, visibleResumePolicyMode, value])

  function findDropBucket(clientX: number, clientY: number, activeRowId: string): SharedResumeBucketName | null {
    const activeRow = rowRefs.current.get(activeRowId)
    const previous = activeRow?.style.pointerEvents
    if (activeRow) activeRow.style.pointerEvents = "none"
    const target = document.elementFromPoint(clientX, clientY) as HTMLElement | null
    if (activeRow) activeRow.style.pointerEvents = previous ?? ""
    const raw = target?.closest("[data-resume-section]")?.getAttribute("data-resume-section")
    return raw === "primary" || raw === "used" || raw === "ignored" ? raw : null
  }

  function commitMove(resumeId: string, targetBucket: SharedResumeBucketName | null) {
    if (!targetBucket) return
    prepareFlip()
    onItemsChange(moveResumeToBucket(items, value, resumeId, targetBucket, visibleResumePolicyMode))
  }

  function updatePointerDrag(clientX: number, clientY: number, pointerId: number) {
    setPointerDrag((drag) => {
      if (!drag || drag.pointerId !== pointerId) return drag
      const next = { ...drag, x: clientX - drag.startX, y: clientY - drag.startY, target: findDropBucket(clientX, clientY, drag.id) }
      pointerDragRef.current = next
      return next
    })
  }

  function finishPointerDrag(clientX: number, clientY: number, pointerId: number) {
    const drag = pointerDragRef.current
    if (!drag || drag.pointerId !== pointerId) return
    const target = findDropBucket(clientX, clientY, drag.id) ?? drag.target
    pointerDragRef.current = null
    setPointerDrag(null)
    commitMove(drag.id, target)
  }

  React.useEffect(() => {
    if (!pointerDrag) return
    const move = (event: PointerEvent) => updatePointerDrag(event.clientX, event.clientY, event.pointerId)
    const finish = (event: PointerEvent) => finishPointerDrag(event.clientX, event.clientY, event.pointerId)
    const cancel = (event: PointerEvent) => {
      if (pointerDragRef.current?.pointerId !== event.pointerId) return
      pointerDragRef.current = null
      setPointerDrag(null)
    }
    window.addEventListener("pointermove", move, true)
    window.addEventListener("pointerup", finish, true)
    window.addEventListener("pointercancel", cancel, true)
    return () => {
      window.removeEventListener("pointermove", move, true)
      window.removeEventListener("pointerup", finish, true)
      window.removeEventListener("pointercancel", cancel, true)
    }
  }, [pointerDrag?.pointerId])

  function onPointerDown(event: React.PointerEvent<HTMLButtonElement>, id: string) {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const next = { id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: 0, y: 0, target: getVisibleBucketForMode(value[id] ?? "ignored", visibleResumePolicyMode) }
    pointerDragRef.current = next
    setPointerDrag(next)
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, id: string) {
    const current = getVisibleBucketForMode(value[id] ?? "ignored", visibleResumePolicyMode)
    const keyboardOrder = visibleResumePolicyMode === "ab_test_rotation" ? RESUME_BUCKET_ORDER.filter((section) => section !== "primary") : RESUME_BUCKET_ORDER
    const target = keyboardDrag?.id === id ? keyboardDrag.target : current
    const targetIndex = keyboardOrder.indexOf(target)

    if (!keyboardDrag && event.key === " ") {
      event.preventDefault()
      setKeyboardDrag({ id, target: current === "primary" && visibleResumePolicyMode === "ab_test_rotation" ? "used" : current })
      return
    }
    if (keyboardDrag?.id !== id) return
    if (event.key === "Escape") {
      event.preventDefault()
      setKeyboardDrag(null)
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      const direction = event.key === "ArrowDown" ? 1 : -1
      const next = keyboardOrder[(targetIndex + direction + keyboardOrder.length) % keyboardOrder.length]
      setKeyboardDrag({ id, target: next })
    } else if (event.key === " " || event.key === "Enter") {
      event.preventDefault()
      setKeyboardDrag(null)
      commitMove(id, keyboardDrag.target)
    }
  }

  return (
    <div className="rpd-dnd-card">
      <div className="rpd-dnd-scroll" style={{ maxHeight: visibleHeight ?? undefined }}>
        <ResumeBucketList
          activeId={activeId}
          activeTargetBucket={activeTargetBucket}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onRowRef={setRowRef}
          pointerDelta={pointerDelta}
          resumeBucketById={value}
          resumes={items}
          visibleResumePolicyMode={visibleResumePolicyMode}
        />
      </div>
      <div className="rpd-measure" ref={fullMeasureRef}>
        <ResumeBucketList measuring resumeBucketById={value} resumes={items} visibleResumePolicyMode={visibleResumePolicyMode} />
      </div>
      <div className="rpd-measure" ref={capMeasureRef}>
        <ResumeBucketList measuring resumeBucketById={value} resumes={capItems} visibleResumePolicyMode={visibleResumePolicyMode} />
      </div>
    </div>
  )
}

function HelpTooltip({ text }: { text: string }) {
  const tooltipId = React.useId()
  const triggerRef = React.useRef<HTMLButtonElement | null>(null)
  const tooltipRef = React.useRef<HTMLSpanElement | null>(null)
  const closeTimerRef = React.useRef<number | null>(null)
  const [open, setOpen] = React.useState(false)
  const [position, setPosition] = React.useState<{ left: number; top: number } | null>(null)

  const clearCloseTimer = React.useCallback(() => {
    if (closeTimerRef.current === null) return
    window.clearTimeout(closeTimerRef.current)
    closeTimerRef.current = null
  }, [])

  const updatePosition = React.useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger || typeof window === "undefined") return

    const triggerRect = trigger.getBoundingClientRect()
    const tooltipRect = tooltipRef.current?.getBoundingClientRect()
    const margin = 12
    const gap = 8
    const tooltipWidth = tooltipRect?.width ?? 260
    const tooltipHeight = tooltipRect?.height ?? 96
    const portalRect = resolveDialogPortalContainer()?.getBoundingClientRect()
    const portalLeft = portalRect?.left ?? 0
    const portalTop = portalRect?.top ?? 0
    const availableWidth = portalRect?.width ?? window.innerWidth
    const availableHeight = portalRect?.height ?? window.innerHeight
    const triggerLeft = triggerRect.left - portalLeft
    const triggerTop = triggerRect.top - portalTop
    const triggerBottom = triggerRect.bottom - portalTop
    const maxLeft = Math.max(margin, availableWidth - tooltipWidth - margin)
    const maxTop = Math.max(margin, availableHeight - tooltipHeight - margin)
    const preferredLeft = triggerLeft + triggerRect.width / 2 - tooltipWidth / 2
    let top = triggerBottom + gap

    if (top + tooltipHeight + margin > availableHeight && triggerTop - tooltipHeight - gap >= margin) {
      top = triggerTop - tooltipHeight - gap
    }

    setPosition({
      left: Math.min(Math.max(margin, preferredLeft), maxLeft),
      top: Math.min(Math.max(margin, top), maxTop),
    })
  }, [])

  const openTooltip = React.useCallback(() => {
    clearCloseTimer()
    setOpen(true)
    window.requestAnimationFrame(updatePosition)
  }, [clearCloseTimer, updatePosition])

  const closeTooltip = React.useCallback(() => {
    clearCloseTimer()
    closeTimerRef.current = window.setTimeout(() => {
      if (document.activeElement === triggerRef.current) return
      setOpen(false)
    }, 90)
  }, [clearCloseTimer])

  React.useLayoutEffect(() => {
    if (!open) return undefined

    updatePosition()
    window.addEventListener("resize", updatePosition)
    window.addEventListener("scroll", updatePosition, true)

    return () => {
      window.removeEventListener("resize", updatePosition)
      window.removeEventListener("scroll", updatePosition, true)
    }
  }, [open, updatePosition])

  React.useEffect(() => () => clearCloseTimer(), [clearCloseTimer])

  return (
    <span className="rpd-help-wrap">
      <button
        aria-describedby={tooltipId}
        aria-label="Пояснение"
        className="rpd-help"
        onBlur={closeTooltip}
        onClick={openTooltip}
        onFocus={openTooltip}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return
          setOpen(false)
          event.currentTarget.blur()
        }}
        onMouseEnter={openTooltip}
        onMouseLeave={closeTooltip}
        onMouseOver={openTooltip}
        onPointerEnter={openTooltip}
        onPointerLeave={closeTooltip}
        ref={triggerRef}
        type="button"
      >
        ?
      </button>
      {open && typeof document !== "undefined"
        ? createPortal(
            <span
              className="rpd-tooltip"
              id={tooltipId}
              onMouseEnter={clearCloseTimer}
              onMouseLeave={closeTooltip}
              onPointerEnter={clearCloseTimer}
              onPointerLeave={closeTooltip}
              ref={tooltipRef}
              role="tooltip"
              style={position ? { left: position.left, top: position.top } : undefined}
            >
              {text}
            </span>,
            resolveDialogPortalContainer() ?? document.body,
          )
        : null}
    </span>
  )
}

function SemanticFallbackPolicySelect({ ariaLabelledBy, onChange, value }: { ariaLabelledBy: string; onChange: (value: SharedSemanticFallbackPolicy) => void; value: SharedSemanticFallbackPolicy }) {
  return (
    <select aria-labelledby={ariaLabelledBy} className="rpd-select-native" onChange={(event) => onChange(event.target.value as SharedSemanticFallbackPolicy)} value={value}>
      {(Object.keys(FALLBACK_COPY) as SharedSemanticFallbackPolicy[]).map((option) => (
        <option key={option} value={option}>
          {FALLBACK_COPY[option]}
        </option>
      ))}
    </select>
  )
}

function MultiResumeModePanel({
  allowAbTest,
  instructionForSemanticResumeChoice,
  onInstructionForSemanticResumeChoiceChange,
  onSemanticFallbackPolicyChange,
  onVisibleResumePolicyModeChange,
  semanticFallbackPolicy,
  visibleResumePolicyMode,
}: {
  allowAbTest: boolean
  instructionForSemanticResumeChoice: string
  onInstructionForSemanticResumeChoiceChange: (value: string) => void
  onSemanticFallbackPolicyChange: (value: SharedSemanticFallbackPolicy) => void
  onVisibleResumePolicyModeChange: (visibleResumePolicyMode: SharedVisibleResumePolicyMode) => void
  semanticFallbackPolicy: SharedSemanticFallbackPolicy
  visibleResumePolicyMode: SharedVisibleResumePolicyMode
}) {
  const items: HorizontalRevealItem[] = [
    {
      value: "semantic_best_fit",
      label: "Выбирать резюме по смыслу",
      content: (
        <div className="rpd-mode-content">
          <div className="rpd-field-head">
            <label className="rpd-label" htmlFor="resume-policy-instruction">Чем различаются выбранные резюме?</label>
          </div>
          <textarea
            className="rpd-textarea"
            id="resume-policy-instruction"
            onChange={(event) => onInstructionForSemanticResumeChoiceChange(event.target.value)}
            placeholder={INSTRUCTION_PLACEHOLDER}
            value={instructionForSemanticResumeChoice}
          />
          <div className="rpd-fallback-row">
            <div className="rpd-field-head">
              <label className="rpd-label" id="resume-policy-fallback-label">Строгая ли политика в выборе резюме?</label>
              <HelpTooltip text={"А вдруг случится такое что на сайте с вакансиями какое-то из выбранных резюме будет недоступно - например, вы его удалите пока идет работа?\nНужно определиться как поступать в таких случаях"} />
            </div>
            <SemanticFallbackPolicySelect ariaLabelledBy="resume-policy-fallback-label" onChange={onSemanticFallbackPolicyChange} value={semanticFallbackPolicy} />
          </div>
        </div>
      ),
    },
  ]

  if (allowAbTest) {
    items.push({
      value: "ab_test_rotation",
      label: "Провести A/B тест",
      content: (
        <div className="rpd-mode-content rpd-ab-copy">
          <p>Это режим для случая, когда у вас есть несколько резюме и вы хотите понять, какое из них лучше привлекает работодателей.</p>
          <p>Вы выбираете несколько резюме, а система будет примерно одинаковое количество раз откликаться каждым из них, производя ротацию по очереди.</p>
          <p>В этом режиме все резюме равны и среди них нет главного. Если резюме, назначенное для отклика, окажется недоступно, NN возьмет другое доступное резюме из разрешенных и запишет это в результаты.</p>
          <p>По результатам откликов можно будет увидеть, какое резюме получает больше интереса, приглашений или ответов.</p>
        </div>
      ),
    })
  }

  return (
    <div className="rpd-mode-panel">
      <HorizontalRevealChoiceGroup aria-label="Режим выбора резюме" density="tight" items={items} onValueChange={(value) => onVisibleResumePolicyModeChange(value as SharedVisibleResumePolicyMode)} size="compact" value={visibleResumePolicyMode} />
    </div>
  )
}

export function ResumePolicySurface({
  allowAbTest,
  onChange,
  policy,
  resumes,
}: {
  allowAbTest: boolean
  onChange: (policy: SharedResumePolicySnapshot) => void
  policy: SharedResumePolicySnapshot
  resumes: SharedResumeCandidate[]
}) {
  const visibleResumePolicyMode: SharedVisibleResumePolicyMode = allowAbTest && policy.resumeUsageMode === "ab_test_rotation" ? "ab_test_rotation" : "semantic_best_fit"
  const resumeBucketById = policyToBuckets(resumes, policy)
  const showMultiResumeModePanel = policy.selectedResumeIds.length > 1
  const showSingleSelectedResumeNotice = resumes.length > 1 && policy.resumeUsageMode === "single_selected_resume"
  const dndVisibleResumePolicyMode: SharedVisibleResumePolicyMode = showMultiResumeModePanel && visibleResumePolicyMode === "semantic_best_fit" ? "semantic_best_fit" : "ab_test_rotation"

  function commitBuckets(next: ResumeBucketByResumeId, nextVisibleMode = visibleResumePolicyMode) {
    onChange(bucketsToPolicy({ allowAbTest, policy, resumeBucketById: next, resumes, visibleResumePolicyMode: nextVisibleMode }))
  }

  function patchSemantic(patch: Partial<SharedResumePolicySnapshot>) {
    onChange({ ...policy, ...patch })
  }

  return (
    <div className="rpd-root" data-embedded="true">
      <style>{resumePolicySurfaceCss}</style>
      <HorizontalRevealStyles />
      <div className="rpd-dialog is-embedded" role="group">
        <div className="rpd-body">
          <div className="rpd-resume-choice-block">
            <ResumeBucketDnd items={resumes} onItemsChange={commitBuckets} value={resumeBucketById} visibleResumePolicyMode={dndVisibleResumePolicyMode} />
            {showSingleSelectedResumeNotice ? <p className="rpd-single-resume-note">{SINGLE_SELECTED_RESUME_NOTICE}</p> : null}
          </div>
          {showMultiResumeModePanel ? (
            <MultiResumeModePanel
              allowAbTest={allowAbTest}
              instructionForSemanticResumeChoice={policy.instructionForSemanticResumeChoice ?? ""}
              onInstructionForSemanticResumeChoiceChange={(instructionForSemanticResumeChoice) => patchSemantic({ instructionForSemanticResumeChoice, resumeUsageMode: "semantic_best_fit" })}
              onSemanticFallbackPolicyChange={(semanticFallbackPolicy) => patchSemantic({ semanticFallbackPolicy, resumeUsageMode: "semantic_best_fit" })}
              onVisibleResumePolicyModeChange={(nextVisibleMode) => commitBuckets(resumeBucketById, nextVisibleMode)}
              semanticFallbackPolicy={policy.semanticFallbackPolicy ?? "allow_semantic_substitution"}
              visibleResumePolicyMode={visibleResumePolicyMode}
            />
          ) : null}
        </div>
      </div>
    </div>
  )
}

const resumePolicySurfaceCss = `
.rpd-root{--resume-policy-accent:var(--smp-accent,var(--nn-accent,var(--nn-accent)));--rpd-font:var(--nn-font-sans);--rpd-text:var(--smp-text,var(--nn-text,var(--nn-text)));--rpd-strong:var(--smp-strong,var(--nn-text-strong,var(--nn-text-strong)));--rpd-muted:var(--smp-muted,var(--nn-text-muted,var(--nn-text-muted)));--rpd-faint:var(--smp-faint,var(--nn-text-faint,var(--nn-text-faint)));--rpd-border:var(--smp-border,var(--nn-border,var(--nn-border)));--rpd-border-hover:var(--nn-border-hover,var(--nn-border-hover));--rpd-surface:var(--smp-surface,var(--nn-surface,var(--nn-surface)));--rpd-surface-light:var(--smp-panel,var(--nn-surface-muted,var(--nn-surface-light)));--rpd-special-bg:var(--nn-accent-subtle,var(--nn-accent-subtle));font:400 14px/22px var(--rpd-font);color:var(--rpd-text);font-feature-settings:"kern" 1,"liga" 1;text-rendering:optimizeLegibility;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale}
.rpd-root *{box-sizing:border-box}
.rpd-root[data-embedded=true]{width:100%;height:100%;min-height:0}
.rpd-dialog.is-embedded{z-index:auto;width:100%;height:100%;min-height:0;max-height:none;border:0;border-radius:0;background:transparent;box-shadow:none;padding:0;overflow:visible}
.rpd-close:focus-visible,.rpd-button:focus-visible,.rpd-row:focus-visible,.rpd-help:focus-visible,.rpd-select-native:focus-visible,.hrv-trigger:focus-visible{outline:2px solid var(--nn-focus-ring);outline-offset:2px}
.rpd-body{display:grid;min-height:0;row-gap:24px;overflow:visible}
.rpd-dialog.is-embedded .rpd-body{overflow:auto;padding-right:2px}
.rpd-resume-choice-block{display:grid;gap:8px}
.rpd-dnd-card{position:relative;border:1px solid var(--rpd-border);border-radius:10px;background:var(--rpd-surface);padding:8px;box-shadow:0 1px 2px color-mix(in srgb,var(--rpd-text) 4%,transparent),inset 0 1px 0 color-mix(in srgb,var(--rpd-surface) 70%,var(--rpd-border))}
.rpd-dnd-scroll{overflow:auto;scrollbar-width:none}.rpd-dnd-scroll::-webkit-scrollbar{display:none}
.rpd-measure{position:absolute;left:8px;right:8px;top:8px;visibility:hidden;pointer-events:none}
.rpd-buckets{display:grid;gap:7px}.rpd-bucket{display:grid;gap:6px;border-radius:var(--nn-radius-control);padding:3px;transition:background-color 120ms ease}.rpd-bucket.is-target{background:color-mix(in srgb,var(--resume-policy-accent) 9%,transparent)}.rpd-bucket-label{color:var(--rpd-strong);font-size:13px;line-height:18px;font-weight:600;letter-spacing:0;text-transform:none}.rpd-bucket-stack{display:grid;gap:5px;min-height:8px}
.rpd-dnd-separator{height:1px;background:var(--rpd-border)}
.rpd-row{position:relative;display:flex;height:32px;width:100%;align-items:center;gap:6px;border:1px solid transparent;border-radius:var(--nn-radius-control);padding:0 10px;text-align:left;font:inherit;font-size:13px;line-height:18px;font-weight:500;letter-spacing:0;cursor:grab;transition:background-color 120ms ease,border-color 120ms ease,box-shadow 120ms ease,transform 120ms ease;touch-action:none;will-change:transform}.rpd-row:hover{box-shadow:0 4px 12px color-mix(in srgb,var(--rpd-text) 8%,transparent)}.rpd-row:active,.rpd-row.is-dragging{cursor:grabbing;z-index:2;box-shadow:0 14px 28px color-mix(in srgb,var(--rpd-text) 18%,transparent)}.rpd-row-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.rpd-mark{flex:0 0 auto;font-size:12px;line-height:1}.rpd-row.is-primary .rpd-mark{font-size:15px}
.rpd-row.is-primary{background:var(--nn-resume-primary-bg);color:var(--nn-on-dark-text);font-weight:600}.rpd-row.is-used{border-color:transparent;background:var(--nn-resume-used-bg);color:var(--nn-on-dark-text)}.rpd-row.is-ignored{border-color:transparent;background:var(--nn-resume-ignored-bg);color:var(--nn-on-dark-text)}
.rpd-empty{display:grid;height:32px;place-items:center;border:1px dashed var(--rpd-border-hover);border-radius:var(--nn-radius-control);background:var(--rpd-surface-light);color:var(--rpd-faint);font-size:12px;font-style:italic;line-height:16px;font-weight:400;pointer-events:none}.rpd-single-resume-note{margin:0;border-left:3px solid var(--resume-policy-accent);color:var(--rpd-strong);font-size:13px;font-weight:400;line-height:18px;padding:1px 0 1px 12px}
.rpd-mode-panel{display:grid;gap:10px}.rpd-mode-panel .hrv{--hrv-border:var(--rpd-border);--hrv-closed:var(--resume-policy-accent);--hrv-closed-hover:color-mix(in srgb,var(--resume-policy-accent) 88%,var(--nn-surface-contrast));--hrv-focus:var(--nn-focus-ring);background:var(--rpd-surface)}.rpd-mode-panel .hrv-trigger span{font-size:14px;line-height:1;font-weight:600}
.rpd-mode-content{display:grid;gap:8px}.rpd-field-head{display:flex;align-items:center;gap:6px}.rpd-label{color:var(--rpd-strong);font-size:13px;line-height:18px;font-weight:600;letter-spacing:0}.rpd-textarea{height:86px;width:100%;resize:none;border:1px solid var(--rpd-border-hover);border-radius:var(--nn-radius-control);background:var(--rpd-surface);color:var(--rpd-strong);font:inherit;font-size:13px;line-height:18px;padding:11px 14px;box-shadow:inset 0 1px 2px color-mix(in srgb,var(--rpd-text) 4%,transparent)}.rpd-textarea:focus{border-color:var(--resume-policy-accent);outline:0;box-shadow:0 0 0 3px color-mix(in srgb,var(--resume-policy-accent) 20%,transparent),inset 0 1px 2px color-mix(in srgb,var(--rpd-text) 4%,transparent)}.rpd-textarea::placeholder{color:var(--rpd-faint);font-style:italic}
.rpd-ab-copy{min-height:117px;align-content:start}.rpd-ab-copy p{margin:0;color:var(--rpd-strong);font-size:13px;line-height:18px;font-weight:400}
.rpd-fallback-row{display:grid;gap:8px;background:transparent;padding:0}
.rpd-select-native{display:flex;width:100%;min-height:42px;align-items:center;justify-content:space-between;gap:10px;border:1px solid var(--rpd-border-hover);border-radius:var(--nn-radius-control);background:var(--rpd-surface);color:var(--rpd-strong);box-shadow:0 1px 2px color-mix(in srgb,var(--rpd-text) 6%,transparent);cursor:pointer;font:inherit;font-size:13px;line-height:18px;padding:8px 10px;text-align:left}
.rpd-help-wrap{position:relative;display:inline-grid;place-items:center}
.rpd-help{display:grid;width:18px;height:18px;place-items:center;border:0;border-radius:var(--nn-radius-pill);background:transparent;color:var(--rpd-strong);cursor:help;font:inherit;font-size:13px;font-weight:700;line-height:1;padding:0}
.rpd-tooltip{position:fixed;z-index:var(--nn-z-tooltip);width:260px;max-width:calc(100% - 24px);border:1px solid color-mix(in oklab,var(--nn-on-dark-text) var(--nn-alpha-selected),transparent);border-radius:var(--nn-radius-control);background:var(--nn-tooltip-on-dark-bg);color:var(--nn-on-dark-text);box-shadow:var(--nn-shadow-medium);font-family:var(--rpd-font);font-size:12px;font-weight:400;line-height:16px;opacity:1;padding:9px 11px;pointer-events:auto;text-align:left;white-space:pre-line;overflow-wrap:anywhere}
@media (max-width:620px){.rpd-fallback-row{align-items:stretch;flex-direction:column}.rpd-select-native{width:100%}}
@media (prefers-reduced-motion:reduce){.rpd-row,.hrv-trigger,.hrv-trigger:before,.hrv-item[data-state=open] .hrv-panel{animation:none;transition:none}}
`
