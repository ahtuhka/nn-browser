export type Stage3ParseResult =
  | { accepted: true; coverLetterText: string }
  | { accepted: false; reason: string };

export function parseStage3CoverLetter(text: string): Stage3ParseResult {
  const starts = [...text.matchAll(/COVER_LETTER_START/g)];
  const finishes = [...text.matchAll(/COVER_LETTER_FINISH/g)];
  if (starts.length !== 1 || finishes.length !== 1) return { accepted: false, reason: "expected_exactly_one_cover_letter_block" };
  const start = starts[0].index ?? -1;
  const finish = finishes[0].index ?? -1;
  if (start < 0 || finish <= start) return { accepted: false, reason: "cover_letter_markers_wrong_order" };
  const bodyStart = start + "COVER_LETTER_START".length;
  const coverLetterText = text.slice(bodyStart, finish).trim().replaceAll("—", "-").replaceAll("ё", "е").replaceAll("Ё", "Е");
  return coverLetterText ? { accepted: true, coverLetterText } : { accepted: false, reason: "cover_letter_empty" };
}
