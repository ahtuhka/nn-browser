import type { ResultRow } from "./results-table.types"
import { val } from "./results-table.schema"

const enc = new TextEncoder()

function escapeXml(text: string) {
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

function col(index: number) {
  let name = ""
  for (let cursor = index + 1; cursor > 0; cursor = Math.floor((cursor - 1) / 26)) name = String.fromCharCode(65 + ((cursor - 1) % 26)) + name
  return name
}

function worksheet(headers: string[], rows: ResultRow[]) {
  const table = [headers, ...rows.map((row) => headers.map((header) => val(row, header)))]
  const body = table
    .map((cells, rowIndex) => `<row r="${rowIndex + 1}">${cells.map((cell, cellIndex) => `<c r="${col(cellIndex)}${rowIndex + 1}" t="inlineStr"><is><t>${escapeXml(cell)}</t></is></c>`).join("")}</row>`)
    .join("")
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${col(Math.max(headers.length - 1, 0))}${Math.max(table.length, 1)}"/><sheetData>${body}</sheetData></worksheet>`
}

const crcTable = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    table[index] = value >>> 0
  }
  return table
})()

function crc(bytes: Uint8Array) {
  let value = 0xffffffff
  for (const byte of bytes) value = crcTable[(value ^ byte) & 0xff] ^ (value >>> 8)
  return (value ^ 0xffffffff) >>> 0
}

function put16(view: DataView, offset: number, value: number) {
  view.setUint16(offset, value, true)
}

function put32(view: DataView, offset: number, value: number) {
  view.setUint32(offset, value >>> 0, true)
}

function zip(entries: Array<{ path: string; data: string }>) {
  const files: Uint8Array[] = []
  const central: Uint8Array[] = []
  const now = new Date()
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2)
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()
  let offset = 0

  for (const entry of entries) {
    const name = enc.encode(entry.path)
    const data = enc.encode(entry.data)
    const sum = crc(data)
    const local = new Uint8Array(30 + name.length)
    const localView = new DataView(local.buffer)
    put32(localView, 0, 0x04034b50)
    put16(localView, 4, 20)
    put16(localView, 10, time)
    put16(localView, 12, date)
    put32(localView, 14, sum)
    put32(localView, 18, data.length)
    put32(localView, 22, data.length)
    put16(localView, 26, name.length)
    local.set(name, 30)

    const head = new Uint8Array(46 + name.length)
    const headView = new DataView(head.buffer)
    put32(headView, 0, 0x02014b50)
    put16(headView, 4, 20)
    put16(headView, 6, 20)
    put16(headView, 12, time)
    put16(headView, 14, date)
    put32(headView, 16, sum)
    put32(headView, 20, data.length)
    put32(headView, 24, data.length)
    put16(headView, 28, name.length)
    put32(headView, 42, offset)
    head.set(name, 46)

    files.push(local, data)
    central.push(head)
    offset += local.length + data.length
  }

  const size = central.reduce((sum, chunk) => sum + chunk.length, 0)
  const end = new Uint8Array(22)
  const endView = new DataView(end.buffer)
  put32(endView, 0, 0x06054b50)
  put16(endView, 8, entries.length)
  put16(endView, 10, entries.length)
  put32(endView, 12, size)
  put32(endView, 16, offset)

  const part = (bytes: Uint8Array) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  return new Blob([...files, ...central, end].map(part), { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
}

export function workbook(headers: string[], rows: ResultRow[]) {
  return zip([
    { path: "[Content_Types].xml", data: `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>` },
    { path: "_rels/.rels", data: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { path: "xl/workbook.xml", data: `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Results" sheetId="1" r:id="rId1"/></sheets></workbook>` },
    { path: "xl/_rels/workbook.xml.rels", data: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { path: "xl/styles.xml", data: `<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs></styleSheet>` },
    { path: "xl/worksheets/sheet1.xml", data: worksheet(headers, rows) },
  ])
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function filename(_manualOnly: boolean, _query: string, sessionId?: string | null, at = new Date()) {
  return `NN_results_${safeToken(sessionId ?? "unknown-session")}_${timestampToken(at)}.xlsx`
}

function timestampToken(date: Date) {
  if (Number.isNaN(date.getTime())) return "unknown-time"
  return `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}-${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}`
}

function pad2(value: number) {
  return String(value).padStart(2, "0")
}

function safeToken(value: string) {
  return value.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "unknown-session"
}
