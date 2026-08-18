const PROHIBITION_PATTERNS = [
  /(?:без\s+(?:использования|применения)?\s*(?:ии|ai|chatgpt|нейросет(?:и|ей)?))/iu,
  /(?:(?:не|нельзя|запрещено)\s+(?:использовать|применять|используйте)?\s*(?:ии|ai|chatgpt|нейросет(?:и|ей)?))/iu,
  /(?:do not|don't|must not|without|no)\s+(?:(?:use|using|external)\s+)?(?:an?\s+)?(?:ai|chatgpt|llm|artificial intelligence|assistant)/iu,
  /(?:unaided|without external assistance)/iu,
  /(?:no\s+(?:utilice|usar|use)|sin\s+usar)\s+(?:la\s+)?(?:inteligencia\s+artificial|ia|chatgpt)/iu,
  /(?:keine?\s+(?:ki|chatgpt)(?:\s+oder\s+(?:ki|chatgpt))?\s+verwenden|(?:ki|chatgpt)\s+nicht\s+verwenden)/iu,
  /(?:ne\s+pas\s+utiliser|sans\s+utiliser)\s+(?:d['’]\s*)?(?:ia|intelligence\s+artificielle|chatgpt)/iu,
  /(?:не\s+використовуйте|без\s+використання)\s+(?:ші|штучн(?:ого|ий)\s+інтелект(?:у|ом)|chatgpt)/iu,
  /(?:yapay\s+zek[âa]|chatgpt)\s+kullanmay(?:ın|in)/iu,
  /(?:entirely|wholly)\s+(?:your\s+)?own\s+work|human[- ]written\s+(?:responses?|answers?)\s+only|no\s+machine[- ]generated\s+(?:responses?|answers?)/iu,
  /(?:use\s+of\s+)?(?:generative|automated|automation)\s+(?:ai\s+)?tools?.{0,50}(?:prohibited|forbidden|not\s+allowed|will\s+disqualify)|(?:prohibited|forbidden).{0,40}(?:generative|automated|automation)\s+(?:ai\s+)?tools?/iu,
  /(?:(?:^|[.!?]\s+|instructions?:\s*)(?:please\s+)?(?:complete|perform|answer)\b.{0,40}(?:independently|without\s+help\s+from\s+others)|do\s+not\s+consult\s+(?:any\s+)?external\s+(?:resources?|sources?))/iu,
  /(?:ответ|текст).{0,50}(?:написан|подготовлен|выполнен).{0,30}лично\s+вами|использовани[ея]\s+генеративн(?:ых|ого).{0,60}(?:дисквалификац|запрещен|запрещён)|выполните.{0,50}(?:задани[ея]|тест|ответ).{0,30}самостоятельно|(?:задани[ея]|тест).{0,50}(?:должн[оы]|нужно).{0,30}(?:выполнить|решить)\s+самостоятельно/iu,
  /(?:answers?|responses?).{0,80}(?:written\s+by\s+you|your\s+own\s+reasoning).{0,100}(?:not\s+generated|software|tool[- ]generated|disqualif|invalid)/iu,
  /(?:automated\s+(?:answer\s+)?generation|tool[- ]generated\s+(?:text|answer|response)).{0,100}(?:grounds?\s+for\s+rejection|disqualif|invalid|prohibited|forbidden)/iu,
  /(?:proctored\s+assessment|assessment\s+is\s+proctored).{0,100}(?:tool|software|external)\s+assistance.{0,60}(?:invalid|disqualif|prohibit|forbid)/iu,
  /(?:ответ\p{L}*).{0,80}(?:ваш\p{L}*\s+собственн\p{L}*|собственн\p{L}*\s+рассужден\p{L}*).{0,100}(?:автоматическ\p{L}*\s+генерац\p{L}*|программ\p{L}*|дисквалификац\p{L}*)/iu,
] as const;

export function detectExplicitAiAssistanceProhibition(...values: Array<string | null | undefined>): boolean {
  const text = normalizeAutomationSafetyText(...values);
  return PROHIBITION_PATTERNS.some((pattern) => pattern.test(text));
}

export function normalizeAutomationSafetyText(...values: Array<string | null | undefined>): string {
  return values
    .filter((value): value is string => typeof value === "string")
    .join("\n")
    .slice(0, 100_000)
    .normalize("NFKC")
    .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}
