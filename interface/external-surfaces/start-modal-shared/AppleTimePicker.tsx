import { useId, useRef, useState } from "react"

const timeHours = Array.from({ length: 24 }, (_, index) => index)
const timeMinutes = Array.from({ length: 60 }, (_, index) => index)
const timeWheelOffsets = [-1, 0, 1]
const timeWheelDragStepPx = 24

export function AppleTimePicker({ ariaLabel, onChange, value }: { ariaLabel: string; onChange: (value: string) => void; value: string }) {
  const { hour, minute } = parseTime(value)
  return (
    <div aria-label={ariaLabel} className="smp-time-picker">
      <TimeWheel label={`${ariaLabel}: часы`} onChange={(nextHour) => onChange(formatTime(nextHour, minute))} value={hour} values={timeHours} />
      <span>:</span>
      <TimeWheel label={`${ariaLabel}: минуты`} onChange={(nextMinute) => onChange(formatTime(hour, nextMinute))} value={minute} values={timeMinutes} />
    </div>
  )
}

function TimeWheel({ label, onChange, value, values }: { label: string; onChange: (value: number) => void; value: number; values: number[] }) {
  const listboxId = useId()
  const dragRef = useRef<{ pointerId: number; startIndex: number; startY: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const selectedIndex = Math.max(0, values.indexOf(value))
  const chooseByOffset = (offset: number) => onChange(values[wrapIndex(selectedIndex + offset, values.length)])

  return (
    <div
      aria-activedescendant={`${listboxId}-${pad2(value)}`}
      aria-label={label}
      className="smp-time-wheel"
      data-dragging={dragging}
      onKeyDown={(event) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
        event.preventDefault()
        chooseByOffset(event.key === "ArrowDown" ? 1 : -1)
      }}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        dragRef.current = { pointerId: event.pointerId, startIndex: selectedIndex, startY: event.clientY }
        setDragging(true)
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current
        if (!drag || drag.pointerId !== event.pointerId) return
        const steps = Math.round((event.clientY - drag.startY) / timeWheelDragStepPx)
        onChange(values[wrapIndex(drag.startIndex + steps, values.length)])
      }}
      onPointerUp={(event) => {
        if (dragRef.current?.pointerId !== event.pointerId) return
        dragRef.current = null
        setDragging(false)
      }}
      role="listbox"
      tabIndex={0}
    >
      {timeWheelOffsets.map((offset) => {
        const option = values[wrapIndex(selectedIndex + offset, values.length)]
        return (
          <button aria-selected={offset === 0} className="smp-time-option" data-distance={Math.abs(offset)} data-selected={offset === 0} id={`${listboxId}-${pad2(option)}`} key={offset} onClick={() => onChange(option)} role="option" tabIndex={-1} type="button">
            {pad2(option)}
          </button>
        )
      })}
    </div>
  )
}

function parseTime(value: string) {
  const match = value.match(/^(\d{1,2}):(\d{2})$/)
  return { hour: clamp(match ? Number(match[1]) : 9, 0, 23), minute: clamp(match ? Number(match[2]) : 0, 0, 59) }
}

function formatTime(hour: number, minute: number) {
  return `${pad2(clamp(hour, 0, 23))}:${pad2(clamp(minute, 0, 59))}`
}

function wrapIndex(index: number, length: number) {
  return ((index % length) + length) % length
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function pad2(value: number) {
  return String(value).padStart(2, "0")
}
