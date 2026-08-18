/*
  Почему не собрались правила — человеческим языком.

  Причина известна приложению точно, но раньше наружу шла одна фраза «проверьте
  DeepSeek» на все случаи: и когда вкладка DeepSeek просто открыта в браузере,
  и когда аккаунт не подключён, и когда правила не прошли проверку. Отличить
  их было нельзя ни человеку, ни поддержке.

  Здесь каждая известная причина названа своими словами и, где возможно, сразу
  говорит, что сделать. Незнакомая причина не проглатывается: показываем общую
  фразу и рядом технический код, иначе разбираться снова будет не с чем.
*/
const FAILURE_MESSAGES: Array<{ code: string; text: string }> = [
  { code: "browser_execution_busy", text: "Вкладка DeepSeek сейчас открыта в браузере. Закройте её и попробуйте снова." },
  { code: "candidate_crm_auto_apply_active", text: "Идёт сессия автооткликов, она занимает браузер. Дождитесь её окончания." },
  { code: "candidate_crm_autopilot_deepseek_missing", text: "Нет подключённого аккаунта DeepSeek. Подключите аккаунт и попробуйте снова." },
  { code: "candidate_crm_autopilot_deepseek_failed", text: "DeepSeek сейчас не отвечает. Подождите пару минут и попробуйте снова." },
  { code: "candidate_crm_autopilot_deepseek_answer_unbound", text: "Ответ DeepSeek не удалось связать с запросом. Попробуйте ещё раз." },
  { code: "page_agent_pause_session", text: "Сбор правил прерван. Попробуйте ещё раз." },
  { code: "fit_contract_ai_consent_required", text: "Без согласия на обращение к ИИ правила собрать нельзя." },
  { code: "fit_contract_invalid", text: "Правила не прошли проверку. Откройте их и поправьте вручную." },
  { code: "fit_contract_profile_invalid", text: "Профиль заполнен не полностью или слишком длинный." },
  { code: "fit_contract_input_invalid", text: "Профиль заполнен не полностью или слишком длинный." },
  { code: "missing_author_approved_prompt_text", text: "В сборке приложения не хватает текста запроса к ИИ." },
  { code: "unresolved_prompt_snippets", text: "В сборке приложения не хватает текста запроса к ИИ." },
]

export function fitContractFailureMessage(cause: unknown): string {
  const raw = cause instanceof Error ? cause.message : typeof cause === "string" ? cause : ""
  const known = FAILURE_MESSAGES.find((entry) => raw === entry.code || raw.startsWith(`${entry.code}:`))
  if (known) return known.text
  const detail = raw.trim().slice(0, 120)
  return detail
    ? `Не удалось собрать правила. Техническая причина: ${detail}`
    : "Не удалось собрать правила. Попробуйте ещё раз."
}

/*
  Модель ответила, но не по форме — и так три раза подряд. Показываем номер
  строки, на которой споткнулись в последний раз: это единственное, что
  подсказывает, где именно ИИ ушёл от формата.
*/
export function fitContractCompileRejectionMessage(
  diagnostics: ReadonlyArray<{ reason: string; line?: number; detail: string }>,
): string {
  const last = diagnostics[diagnostics.length - 1]
  if (!last) return "ИИ не смог собрать правила. Попробуйте ещё раз."
  const place = last.line ? `, строка ${last.line}` : ""
  return `ИИ ответил не по форме (попыток: ${diagnostics.length}${place}). Попробуйте ещё раз. Техническая причина: ${last.detail}`
}
