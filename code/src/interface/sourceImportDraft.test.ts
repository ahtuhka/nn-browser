import { describe, expect, test } from "vitest"

import { parseSourceFile } from "../../../interface/external-surfaces/start-modal-shared/sourceImportDraft"

function fileFromText(text: string, name = "sources.txt") {
  return new File([text], name, { type: "text/plain" })
}

function utf16LeFile(text: string, name = "sources.txt") {
  const bytes = new Uint8Array(2 + text.length * 2)
  bytes[0] = 0xFF
  bytes[1] = 0xFE
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    bytes[2 + index * 2] = code & 0xFF
    bytes[3 + index * 2] = code >> 8
  }
  return new File([bytes], name, { type: "text/plain" })
}

describe("source TXT import", () => {
  test("extracts vacancy and search links from noisy text", async () => {
    const draft = await parseSourceFile(fileFromText(`
      anything before
      https://hh.ru/vacancy/134503455?from=dashboard
      noisy prose that is not a row
      https://hh.ru/search/vacancy?text=sales&area=1&utm_source=noise
      anything after
    `))

    expect(draft.status).toBe("ready")
    expect(draft.validationSummary.validEnabled).toBe(2)
    expect(draft.validationSummary.invalid).toBe(0)
    expect(draft.validationSummary.vacancy).toBe(1)
    expect(draft.validationSummary.search).toBe(1)
  })

  test("reads UTF-16LE text files", async () => {
    const draft = await parseSourceFile(utf16LeFile("https://hh.ru/vacancy/134503455"))

    expect(draft.status).toBe("ready")
    expect(draft.validationSummary.validEnabled).toBe(1)
    expect(draft.sourceInputs[0]?.vacancyId).toBe("134503455")
  })

  test("fails TXT without links with a human-readable error", async () => {
    const draft = await parseSourceFile(fileFromText("plain text without supported source links"))

    expect(draft.status).toBe("failed")
    expect(draft.error).toContain("В TXT не найдено ссылок")
    expect(draft.validationSummary.totalRows).toBe(0)
  })
})

