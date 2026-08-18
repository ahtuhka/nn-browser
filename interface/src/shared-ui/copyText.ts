export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      // Embedded hosts can expose Clipboard API while denying the write.
    }
  }
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const area = document.createElement("textarea")
  area.value = text
  area.setAttribute("readonly", "")
  area.style.position = "fixed"
  area.style.top = "-9999px"
  document.body.append(area)
  try {
    area.focus()
    area.select()
    if (!document.execCommand("copy")) throw new Error("clipboard_write_rejected")
  } finally {
    area.remove()
    previousFocus?.focus()
  }
}
