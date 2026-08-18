import type { StructuredReportSection } from "../../domain/reports/StructuredReportSection";

const ALLOWED_TAGS = new Set(["section", "key", "title", "p", "bullets", "item"]);

export type StructuredReportSpec = {
  detailedBlockName: string;
  detailedEmptyReason: string;
  detailedEndMarker: string;
  detailedStartMarkers: readonly string[];
  prefix: string;
  previewBlockName: string;
  previewEmptyReason: string;
  previewEndMarker: string;
  previewMaxChars: number;
  previewStartMarker: string;
  requiredKeys: readonly string[];
  rootTag: string;
};

export type StructuredReportParseResult =
  | { accepted: true; detailedText: string; sections: StructuredReportSection[]; shortPreview: string }
  | { accepted: false; reason: string };

export type StructuredReportSectionsParseResult =
  | { accepted: true; sections: StructuredReportSection[] }
  | { accepted: false; reason: string };

export function parseStructuredReport(spec: StructuredReportSpec, text: string): StructuredReportParseResult {
  const detailed = extractSingleBlock(text, spec.detailedStartMarkers, spec.detailedEndMarker, spec.detailedBlockName);
  const detailedText = detailed.accepted
    ? detailed.body.trim()
    : recoverStructuredReportRoot(text, spec.detailedStartMarkers, spec.detailedEndMarker, spec.rootTag);
  if (!detailedText) return detailed.accepted ? { accepted: false, reason: spec.detailedEmptyReason } : detailed;

  const preview = extractSingleBlock(text, [spec.previewStartMarker], spec.previewEndMarker, spec.previewBlockName);
  if (!preview.accepted) return preview;
  const shortPreview = normalizeShortPreview(preview.body, spec.previewMaxChars);
  const structured = parseStructuredReportSections(spec, detailedText);
  if (!structured.accepted) return structured;
  if (!shortPreview) return { accepted: false, reason: spec.previewEmptyReason };
  return { accepted: true, detailedText, sections: structured.sections, shortPreview };
}

export function parseStructuredReportSections(spec: StructuredReportSpec, detailedText: string): StructuredReportSectionsParseResult {
  const startTag = `<${spec.rootTag}>`;
  const endTag = `</${spec.rootTag}>`;
  const markup = extractSingleBlock(detailedText, [startTag], endTag, `${spec.prefix}_markup`);
  if (!markup.accepted) return markup;
  if (textOutsideSingleBlock(detailedText, startTag, endTag).trim()) {
    return { accepted: false, reason: `${spec.prefix}_unexpected_text_outside_root` };
  }
  return parseValidatedSections(markup.body, spec);
}

function normalizeShortPreview(text: string, maxChars: number): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  if (oneLine.length <= maxChars) return oneLine;
  const limit = maxChars - 3;
  const cutAt = oneLine.lastIndexOf(" ", limit);
  const body = oneLine.slice(0, cutAt > 40 ? cutAt : limit).trimEnd();
  return `${body}...`;
}

function extractSingleBlock(text: string, startMarkers: readonly string[], endMarker: string, name: string): { accepted: true; body: string } | { accepted: false; reason: string } {
  const starts = markerPositionsAny(text, startMarkers);
  const ends = markerPositions(text, endMarker);
  if (starts.length !== 1 || ends.length !== 1) return { accepted: false, reason: `expected_exactly_one_${name}_block` };
  const bodyStart = starts[0].index + starts[0].marker.length;
  const bodyEnd = ends[0];
  if (bodyEnd <= bodyStart) return { accepted: false, reason: `${name}_markers_wrong_order` };
  return { accepted: true, body: text.slice(bodyStart, bodyEnd) };
}

function markerPositionsAny(text: string, markers: readonly string[]): Array<{ index: number; marker: string }> {
  return markers
    .flatMap((marker) => markerPositions(text, marker).map((index) => ({ index, marker })))
    .sort((left, right) => left.index - right.index);
}

function markerPositions(text: string, marker: string): number[] {
  const positions: number[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const index = text.indexOf(marker, cursor);
    if (index === -1) break;
    positions.push(index);
    cursor = index + marker.length;
  }
  return positions;
}

function recoverStructuredReportRoot(text: string, startMarkers: readonly string[], endMarker: string, rootTag: string): string {
  if (markerPositionsAny(text, startMarkers).length > 1 || markerPositions(text, endMarker).length > 1) return "";
  const root = extractSingleBlock(text, [`<${rootTag}>`], `</${rootTag}>`, `${rootTag}_markup`);
  if (!root.accepted) return "";
  return `<${rootTag}>${root.body}</${rootTag}>`;
}

function textOutsideSingleBlock(text: string, start: string, end: string): string {
  const bodyStart = text.indexOf(start);
  const bodyEnd = text.indexOf(end, bodyStart + start.length);
  if (bodyStart === -1 || bodyEnd === -1) return text;
  return `${text.slice(0, bodyStart)}${text.slice(bodyEnd + end.length)}`;
}

function parseValidatedSections(text: string, spec: StructuredReportSpec): StructuredReportSectionsParseResult {
  const tagShape = validateTagShape(text, spec.prefix);
  if (!tagShape.accepted) return tagShape;
  const outsideSections = text.replace(/<section>\s*[\s\S]*?\s*<\/section>/g, "").trim();
  if (outsideSections) return { accepted: false, reason: `${spec.prefix}_unexpected_text_outside_sections` };
  const blocks = tagBlocks(text, "section");
  if (blocks.length !== spec.requiredKeys.length) return { accepted: false, reason: `${spec.prefix}_section_count_mismatch` };
  const seen = new Set<string>();
  const sections: StructuredReportSection[] = [];
  for (let index = 0; index < blocks.length; index += 1) {
    const section = blocks[index];
    const keys = tagBlocks(section, "key").map((value) => value.trim());
    const titles = tagBlocks(section, "title").map((value) => value.trim());
    const paragraphs = tagBlocks(section, "p").map((value) => value.trim()).filter(Boolean);
    const items = tagBlocks(section, "item").map((value) => value.trim()).filter(Boolean);
    if (keys.length !== 1 || !keys[0]) return { accepted: false, reason: `${spec.prefix}_section_key_required` };
    if (!spec.requiredKeys.includes(keys[0])) return { accepted: false, reason: `${spec.prefix}_section_key_unknown` };
    if (keys[0] !== spec.requiredKeys[index]) return { accepted: false, reason: `${spec.prefix}_section_key_order_mismatch` };
    if (seen.has(keys[0])) return { accepted: false, reason: `${spec.prefix}_section_key_duplicate` };
    if (titles.length !== 1 || !titles[0]) return { accepted: false, reason: `${spec.prefix}_section_title_required` };
    if (!paragraphs.length && !items.length) return { accepted: false, reason: `${spec.prefix}_section_body_required` };
    seen.add(keys[0]);
    sections.push({
      items: items.map(cleanReportText),
      key: cleanReportText(keys[0]),
      paragraphs: paragraphs.map(cleanReportText),
      title: cleanReportText(titles[0]),
    });
  }
  const missing = spec.requiredKeys.find((key) => !seen.has(key));
  return missing ? { accepted: false, reason: `${spec.prefix}_section_key_missing` } : { accepted: true, sections };
}

function validateTagShape(text: string, prefix: string): { accepted: true } | { accepted: false; reason: string } {
  const tags = text.match(/<\/?[^>]+>/g) ?? [];
  for (const tag of tags) {
    const exact = tag.match(/^<\/?([a-z_][a-z0-9_]*)>$/);
    if (!exact) return { accepted: false, reason: `${prefix}_invalid_tag_shape` };
    if (!ALLOWED_TAGS.has(exact[1])) return { accepted: false, reason: `${prefix}_tag_not_allowed` };
  }
  return { accepted: true };
}

function tagBlocks(text: string, tag: string): string[] {
  const blocks: string[] = [];
  const expression = new RegExp(`<${tag}>\\s*([\\s\\S]*?)\\s*<\\/${tag}>`, "g");
  let match: RegExpExecArray | null;
  while ((match = expression.exec(text))) blocks.push(match[1]);
  return blocks;
}

function cleanReportText(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}
