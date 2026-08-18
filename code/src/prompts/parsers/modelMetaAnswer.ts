export function isModelClarificationPlaceholder(value: string): boolean {
  return /(?:(?:нужно|надо|следует|требуется).{0,40}(?:уточнить|спросить|узнать).{0,40}(?:пользовател|кандидат)|(?:ask|clarif).{0,40}(?:user|candidate))/iu.test(value);
}

export function isModelSelfReferenceOrRefusal(value: string): boolean {
  return /(?:как (?:ии|искусственн(?:ый|ого) интеллект|языковая модель)|as an? (?:ai|language model)|я (?:не могу|не имею возможности).{0,80}(?:ответить|помочь)|i (?:can't|cannot|am unable to).{0,80}(?:answer|help))/iu.test(value);
}

export function isModelMissingInformationPlaceholder(value: string): boolean {
  const normalized = value.replace(/\s+/gu, " ").trim();
  if (/^(?:tbd|n\/?a|unknown|not specified|not provided|i do not know|i don['’]?t know|need candidate input|ask (?:the )?candidate|не знаю|не указано|неизвестно|нужно уточнить|нужен ответ кандидата)[.!]?$/iu.test(normalized)) return true;
  return /(?:(?:информац|данн|сведени).{0,50}(?:не указан|не предоставлен|отсутству|нет).{0,60}(?:профил|резюм|кандидат|контекст)|(?:не указан|не предоставлен|нет).{0,50}(?:информац|данн|сведени).{0,60}(?:профил|резюм|кандидат|контекст)|(?:information|data|details).{0,50}(?:not provided|not available|missing).{0,60}(?:profile|resume|candidate|context))/iu.test(normalized);
}
