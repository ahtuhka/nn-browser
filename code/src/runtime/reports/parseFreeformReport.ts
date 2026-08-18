export type FreeformReportParseResult =
  | { accepted: true; detailedText: string; shortPreview: string }
  | { accepted: false; reason: string };

// Финальные отчёты принимаются как есть: модель пишет обычный Markdown, а мы
// показываем то, что она написала. Раньше отчёт требовал служебных маркеров и
// XML-разметки с точным набором секций в точном порядке — и терялся целиком от
// любой мелочи вроде лишней строки или переименованной секции. Единственное, что
// теперь может не подойти, — пустой ответ.
export function parseFreeformReport(text: string, emptyReason: string, previewMaxChars = 150): FreeformReportParseResult {
  const detailedText = stripLegacyReportScaffolding(text);
  if (!detailedText) return { accepted: false, reason: emptyReason };
  return { accepted: true, detailedText, shortPreview: shortPreviewFrom(detailedText, previewMaxChars) };
}

// Превью для главного экрана мы больше не просим у модели отдельным блоком:
// берём первую содержательную строку отчёта и сокращаем её сами.
export function shortPreviewFrom(text: string, maxChars: number): string {
  const firstMeaningfulLine = text
    .split(/\r?\n/u)
    .map((line) => line.replace(/^\s*[#>*+-]+\s*/u, "").replace(/[*_`]/gu, "").trim())
    .find((line) => line.length > 0) ?? "";
  const oneLine = firstMeaningfulLine.replace(/\s+/gu, " ").trim();
  if (oneLine.length <= maxChars) return oneLine;
  const limit = maxChars - 3;
  const cutAt = oneLine.lastIndexOf(" ", limit);
  return `${oneLine.slice(0, cutAt > 40 ? cutAt : limit).trimEnd()}...`;
}

// Модель могла запомнить прежний формат и всё ещё обернуть ответ в маркеры или
// XML-корень. Разворачиваем такой ответ обратно в текст, вместо того чтобы
// объявлять его негодным.
function stripLegacyReportScaffolding(text: string): string {
  let body = text ?? "";
  body = body.replace(/^[\s\S]*?(?:SESSION_HEALTH_DETAILED_START|SESSION_HEALTH_DETAILATED_START|MARKET_DETAILED_ANALYSIS_START)/u, "");
  body = body.replace(/(?:SESSION_HEALTH_DETAILED_END|MARKET_DETAILED_ANALYSIS_END)[\s\S]*$/u, "");
  body = body.replace(/<\/?(?:session_health_report|market_report|section|bullets)>/gu, "\n");
  body = body.replace(/<key>[\s\S]*?<\/key>/gu, "");
  body = body.replace(/<title>\s*([\s\S]*?)\s*<\/title>/gu, "\n## $1\n");
  body = body.replace(/<item>\s*([\s\S]*?)\s*<\/item>/gu, "\n- $1");
  body = body.replace(/<p>\s*([\s\S]*?)\s*<\/p>/gu, "\n$1\n");
  body = body.replace(/\n{3,}/gu, "\n\n");
  return body.trim();
}
