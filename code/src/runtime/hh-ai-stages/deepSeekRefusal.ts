export const DEEPSEEK_LOCAL_REFUSAL_PHRASE = "Sorry, that's beyond my current scope. Let\u2019s talk about something else.";

export function isExactDeepSeekLocalRefusal(text: string): boolean {
  return normalizeRefusalText(text) === DEEPSEEK_LOCAL_REFUSAL_PHRASE;
}

function normalizeRefusalText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
