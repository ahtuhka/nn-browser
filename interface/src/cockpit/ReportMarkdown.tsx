import type { ReactNode } from "react"

type Block =
  | { kind: "heading"; level: 2 | 3; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list"; items: string[] }

// Отчёт приходит от модели обычным Markdown и показывается как есть. Разбираем
// ровно то, что модель реально использует в тексте: заголовки, списки, жирный и
// курсивный текст. Всё остальное остаётся обычными абзацами, а не пропадает.
export function ReportMarkdown({ text }: { text: string }) {
  return (
    <div className="report-prose report-markdown">
      {parseBlocks(text).map((block, index) => renderBlock(block, index))}
    </div>
  )
}

function renderBlock(block: Block, index: number): ReactNode {
  if (block.kind === "heading") {
    return block.level === 2
      ? <h4 key={index}>{renderInline(block.text)}</h4>
      : <h5 key={index}>{renderInline(block.text)}</h5>
  }
  if (block.kind === "list") {
    return <ul key={index}>{block.items.map((item, itemIndex) => <li key={itemIndex}>{renderInline(item)}</li>)}</ul>
  }
  return <p key={index}>{renderInline(block.text)}</p>
}

function parseBlocks(text: string): Block[] {
  const blocks: Block[] = []
  let paragraph: string[] = []
  let items: string[] = []

  const flushParagraph = () => {
    if (paragraph.length) blocks.push({ kind: "paragraph", text: paragraph.join(" ") })
    paragraph = []
  }
  const flushList = () => {
    if (items.length) blocks.push({ kind: "list", items })
    items = []
  }

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) {
      flushParagraph()
      flushList()
      continue
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/)
    if (heading) {
      flushParagraph()
      flushList()
      blocks.push({ kind: "heading", level: heading[1].length <= 2 ? 2 : 3, text: heading[2] })
      continue
    }
    const item = line.match(/^(?:[-*+]|\d+[.)])\s+(.*)$/)
    if (item) {
      flushParagraph()
      items.push(item[1])
      continue
    }
    flushList()
    paragraph.push(line)
  }
  flushParagraph()
  flushList()
  return blocks
}

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const pattern = /\*\*([^*]+)\*\*|__([^_]+)__|\*([^*]+)\*|`([^`]+)`/g
  let cursor = 0
  let match: RegExpExecArray | null

  while ((match = pattern.exec(text))) {
    if (match.index > cursor) nodes.push(text.slice(cursor, match.index))
    if (match[1] || match[2]) nodes.push(<strong key={nodes.length}>{match[1] ?? match[2]}</strong>)
    else if (match[3]) nodes.push(<em key={nodes.length}>{match[3]}</em>)
    else nodes.push(<code key={nodes.length}>{match[4]}</code>)
    cursor = match.index + match[0].length
  }
  if (cursor < text.length) nodes.push(text.slice(cursor))
  return nodes
}
