export type FinalReportState = {
  sessionHealthShortPreview: string
  sessionHealthDetailed: string
  responseOutcomesSummary: string
  marketShortPreview: string
  marketDetailedAnalysis: string
  profileVsMarket: string
  recommendations: string
}

export const emptyFinalReportState: FinalReportState = {
  sessionHealthShortPreview: "Краткий итог сессии пока не получен.",
  sessionHealthDetailed: "Подробный анализ сессии пока не получен.",
  responseOutcomesSummary: "Отклики появятся после завершения сессии.",
  marketShortPreview: "Краткий вывод о рынке пока не получен.",
  marketDetailedAnalysis: "Подробный анализ рынка пока не получен.",
  profileVsMarket: "Профиль vs рынок появится после рыночного анализа.",
  recommendations: "Рекомендации появятся после итогового отчета.",
}

export const fixturePreviewFinalReportState: FinalReportState = {
  sessionHealthShortPreview: "Это предпросмотр: реальные итоги появятся после сессии.",
  sessionHealthDetailed: "В подключенной реализации здесь будет подробный отчет о ходе сессии, счетчиках, остановках, ручных исходах, лимитах и готовности результата.",
  responseOutcomesSummary: "Отклики: отправленные, оставленные вручную, невозможные, уже выполненные и отправленные с нюансом строки берутся из фактических результатов сессии.",
  marketShortPreview: "Краткий вывод о рынке появится после итогового анализа.",
  marketDetailedAnalysis: "Подробный анализ рынка и профиля будет показан в полном отчете, а не собран заново из таблицы.",
  profileVsMarket: "Профиль vs рынок: отдельная секция для соответствия профиля спросу, условий, цены, формата работы и слабых сигналов.",
  recommendations: "Рекомендации: отдельная секция с действиями после сессии, основанными на финальном отчете и рыночном анализе.",
}
