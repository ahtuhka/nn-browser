import type { RuntimeState } from "../state/RuntimeState";
import type { JournalProjectionRecord } from "./JournalProjectionRecord";
import { WAKE_REASON_ID_MAP } from "../contracts/wakeReasons";
import { RUNTIME_COMMAND_ID_MAP } from "../commands/runtimeCommandIds";

export function buildJournalProjection(state: RuntimeState, options: { minEventSeq?: number } = {}): JournalProjectionRecord[] {
  const minEventSeq = options.minEventSeq ?? -Infinity;
  const explicit = state.journalLedger.records.filter((record) => record.eventSeq >= minEventSeq).map((record) => ({
    journalId: record.journalId,
    sessionId: record.sessionId,
    eventSeq: record.eventSeq,
    level: record.level,
    kind: "EXPLICIT_JOURNAL_RECORD",
    scope: scopeFromTitle(record.title),
    title: record.title,
    message: record.message,
    createdAt: record.createdAt,
    evidenceRefs: [...record.evidenceRefs],
  }));
  const explicitIds = new Set(explicit.map((record) => record.eventSeq));
  const bridgeResultByJobId = new Map<string, RuntimeState["bridgeJobLedger"]["records"][number]>();
  for (const record of state.bridgeJobLedger.records) {
    if (!bridgeResultByJobId.has(record.bridgeJobId)) bridgeResultByJobId.set(record.bridgeJobId, record);
  }
  const vacancyById = new Map<string, RuntimeState["queue"][number]>();
  for (const vacancy of state.queue) {
    if (!vacancyById.has(vacancy.vacancyId)) vacancyById.set(vacancy.vacancyId, vacancy);
  }
  const bridgeActions = state.bridgeJobLedger.envelopes.flatMap((envelope, index): JournalProjectionRecord[] => {
    const eventSeq = bridgeActionEventSeq(envelope.bridgeJobId, index);
    if (eventSeq < minEventSeq) return [];
    const result = bridgeResultByJobId.get(envelope.bridgeJobId);
    const workflowEffectType = typeof envelope.diagnostics.workflowEffectType === "string" ? envelope.diagnostics.workflowEffectType : "unknown_effect";
    return [{
      journalId: `journal_bridge_${envelope.bridgeJobId}`,
      sessionId: envelope.sessionId,
      eventSeq,
      level: result && result.status !== "succeeded" ? "warning" : "info",
      kind: `BRIDGE_${workflowEffectType}`,
      scope: bridgeActionScope(workflowEffectType),
      title: bridgeActionTitle(workflowEffectType),
      message: bridgeActionMessage(workflowEffectType, envelope.commandId, result?.status ?? "in_progress"),
      createdAt: result?.finishedAt ?? envelope.createdAt,
      evidenceRefs: [envelope.bridgeJobId, ...(result?.evidenceRefs ?? [])],
      params: { commandId: envelope.commandId, status: result?.status ?? "in_progress", workflowEffectType },
    }];
  });
  const derived = state.events.flatMap((event, index): JournalProjectionRecord[] => {
      if ((event.eventSeq ?? index + 1) < minEventSeq) return [];
      if (explicitIds.has(event.eventSeq ?? -1)) return [];
      const payload = event.payload && typeof event.payload === "object" ? event.payload as Record<string, unknown> : {};
      const structured = structuredEventFields(event.type, payload);
      const queued = structured.vacancyId ? vacancyById.get(structured.vacancyId) : undefined;
      return [{
        journalId: `journal_event_${event.eventId}`,
        sessionId: event.sessionId,
        eventSeq: event.eventSeq ?? index + 1,
        level: event.type === "RUNTIME_BLOCKED" ? "error" : event.type.includes("BLOCK") || event.type.includes("ERROR") ? "warning" : "info",
        kind: event.type,
        scope: structured.scope,
        title: title(event.type, payload),
        message: message(event.type, event.payload),
        createdAt: event.occurredAt,
        evidenceRefs: eventEvidenceRefs(event.evidenceRefs, payload),
        params: structured.params,
        vacancyId: structured.vacancyId,
        vacancyTitle: structured.vacancyTitle ?? queued?.title,
        company: structured.company ?? queued?.company,
        url: structured.url ?? queued?.url,
        route: structured.route,
        stage: structured.stage,
        outcome: structured.outcome,
        reasonCode: structured.reasonCode,
        terminalKind: structured.terminalKind,
      }];
    });
  return [...explicit, ...bridgeActions, ...derived].sort((a, b) => a.eventSeq - b.eventSeq);
}

function title(type: string, payload: Record<string, unknown> = {}): string {
  if (type === "VACANCY_OBSERVATION_READY" && objectValue(payload.terminalRecord)) return "Вакансия отсеяна";
  if (type === "HH_VACANCY_TERMINAL_RECORDED") {
    const terminalKind = objectValue(payload.record)?.terminalKind;
    if (terminalKind === "local_error_before_submit") return "Отклик не отправлен";
    if (terminalKind === "local_error_after_submit") return "Статус отклика неясен";
    if (terminalKind === "manually_sendable") return "Нужна ручная отправка";
    if (terminalKind === "impossible_to_send") return "Отклик недоступен";
  }
  const reportStatus = objectValue(payload.report)?.status;
  if (type === "MARKET_INTELLIGENCE_REPORT_ACCEPTED" && reportStatus === "failed") return "Market Intelligence не создан";
  if (type === "COMPANION_FINAL_SESSION_REPORT_ACCEPTED" && reportStatus === "failed") return "Финальный отчет не создан";
  return ({
    SESSION_STARTED: "Сессия запущена",
    HH_CURRENT_BROWSER_CONTEXT_RESOLVED: "Источник найден",
    HH_SOURCE_COLLECTION_STARTED: "Сбор источников начат",
    HH_SOURCE_COLLECTION_ADVANCED: "Источник прочитан",
    HH_SOURCE_COLLECTION_COMPLETED: "Сбор источников завершен",
    QUEUE_FREEZE_STARTED: "Заморозка очереди начата",
    QUEUE_FREEZE_COMPLETED: "Очередь заморожена",
    VACANCY_UNIT_STARTED: "Вакансия взята в работу",
    VACANCY_OBSERVATION_READY: "Вакансия прочитана",
    AI_STAGE0_ACCEPTED: "DeepSeek Stage 0 принят",
    AI_STAGE1_ACCEPTED: "DeepSeek Stage 1 принят",
    AI_STAGE2_ACCEPTED: "DeepSeek Stage 2 принят",
    AI_STAGE3_ACCEPTED: "DeepSeek Stage 3 принят",
    NATIVE_TEST_READ: "Тест прочитан",
    NATIVE_TEST_ANSWER_ACCEPTED: "Тест: ответ DeepSeek принят",
    NATIVE_TEST_ANSWER_REJECTED: "Тест: нужен retry",
    NATIVE_TEST_FILL_COMPLETED: "Тест: заполнение проверено",
    PLANNED_HH_RESPONSE_ACTION_CREATED: "Отклик подготовлен",
    ResponseSafetyChecked: "Проверка отклика пройдена",
    ResponseLedgerCommitted: "Отклик записан",
    POST_SESSION_ANALYSIS_STARTED: "Пост-сессионный анализ начат",
    MARKET_INTELLIGENCE_REPORT_ACCEPTED: "Market Intelligence готов",
    COMPANION_FINAL_SESSION_REPORT_ACCEPTED: "Финальный отчет готов",
    ManualAttentionQueued: "Нужно внимание",
    SessionParked: "Сессия припаркована",
    HH_VACANCY_TERMINAL_RECORDED: "Вакансия завершена",
    HH_NEXT_VACANCY_SELECTED: "Следующая вакансия выбрана",
    SESSION_DONE: "Сессия завершена",
    RUNTIME_BLOCKED: "Сессия заблокирована",
    RUNTIME_COMMAND_ACKNOWLEDGED: "Команда принята",
    WORKSPACE_RECONNECTED: "Рабочая папка подключена",
    LOCAL_PRODUCT_DATA_DELETED: "Локальные данные продукта удалены",
    RESUME_UPKEEP_COMPLETED: "Резюме проверены",
    SessionPaused: "Сессия поставлена на паузу",
    SessionRestarted: "Сессия перезапущена",
    SessionResumed: "Сессия продолжена",
    TURBO_MUTATION_LEASE_ACQUIRED: "Турбо-шлюз HH занят",
    TURBO_MUTATION_LEASE_RELEASED: "Турбо-шлюз HH свободен",
  } as Record<string, string>)[type] ?? type;
}

function message(type: string, payload: unknown): string {
  const p = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
  if (type === "HH_SOURCE_COLLECTION_STARTED") return `Источников к сбору: ${collectionSourceCount(p.collection)}`;
  if (type === "HH_SOURCE_COLLECTION_ADVANCED") {
    return [
      `sourceId=${String(p.sourceId ?? "unknown")}`,
      `страниц=${numberValue(p.pageCount) || collectionCurrentPageCount(p.collection)}`,
      `кандидатов=${numberValue(p.candidateCount) || candidateCount(p.candidates)}`,
      p.pageUrl ? `pageUrl=${String(p.pageUrl)}` : "",
    ].filter(Boolean).join("; ");
  }
  if (type === "HH_SOURCE_COLLECTION_COMPLETED") return `Сбор завершен: кандидатов=${numberValue(p.candidateCount) || collectionCandidateCount(p.collection)}; источников=${numberValue(p.sourceCount) || collectionSourceCount(p.collection)}`;
  if (type === "QUEUE_FREEZE_COMPLETED") return `Очередь заморожена: ${queueCount(p.snapshot)} вакансий`;
  if (type === "VACANCY_OBSERVATION_READY") return vacancyObservationMessage(p);
  if (type === "AI_STAGE0_ACCEPTED") return [`vacancyId=${String(p.vacancyId ?? "unknown")}`, "Stage 0 sanitize принят", aiAttemptMessage(p), `signals=${stringArray(p.signalIds).join(",") || "none"}`, providerFallbackMessage(p)].filter(Boolean).join("; ");
  if (type === "AI_STAGE1_ACCEPTED") return stage1Message(p);
  if (type === "AI_STAGE2_ACCEPTED") return [`vacancyId=${String(p.vacancyId ?? "unknown")}`, "план отклика принят", aiAttemptMessage(p), p.selectedResumeId ? `resumeId=${String(p.selectedResumeId)}` : "", providerFallbackMessage(p)].filter(Boolean).join("; ");
  if (type === "AI_STAGE3_ACCEPTED") return [`vacancyId=${String(p.vacancyId ?? "unknown")}`, "финальное письмо принято", aiAttemptMessage(p), providerFallbackMessage(p)].filter(Boolean).join("; ");
  if (type === "NATIVE_TEST_READ") return nativeTestReadMessage(p);
  if (type === "NATIVE_TEST_ANSWER_ACCEPTED") return nativeTestAnswerMessage(p);
  if (type === "NATIVE_TEST_ANSWER_REJECTED") return nativeTestAnswerRejectedMessage(p);
  if (type === "NATIVE_TEST_FILL_COMPLETED") return nativeTestFillMessage(p);
  if (type === "PLANNED_HH_RESPONSE_ACTION_CREATED") return plannedActionMessage(p);
  if (type === "ResponseSafetyChecked") return responseSafetyMessage(p);
  if (type === "ResponseLedgerCommitted") return responseLedgerMessage(p);
  if (type === "POST_SESSION_ANALYSIS_STARTED") return `Запущены post-session отчеты: fit capsules=${numberValue(p.fitCapsuleCount)}; market=queued; companion=queued`;
  if (type === "MARKET_INTELLIGENCE_REPORT_ACCEPTED") return marketReportMessage(p);
  if (type === "COMPANION_FINAL_SESSION_REPORT_ACCEPTED") return companionFinalReportMessage(p);
  if (type === "HH_VACANCY_TERMINAL_RECORDED") return vacancyTerminalMessage(p);
  if (type === "ManualAttentionQueued") return manualAttentionMessage(p);
  if (type === "SessionParked") return sessionParkedMessage(p);
  if (type === "SESSION_DONE") return `Сессия завершена: вакансий терминализировано=${numberValue(p.terminalVacancyCount)}; fit capsules=${numberValue(p.fitCapsuleCount)}`;
  if (type === "RUNTIME_BLOCKED") {
    const adapterKind = p.adapterKind ? ` (${String(p.adapterKind)})` : "";
    const notes = stringArray(p.diagnosticsNotes).slice(0, 3);
    return `Blocked: ${String(p.reason ?? "unknown")}${adapterKind}${notes.length ? `; ${notes.join("; ")}` : ""}`;
  }
  if (type === "RUNTIME_COMMAND_ACKNOWLEDGED") return runtimeCommandMessage(String(p.commandId ?? "unknown"));
  if (type === "WORKSPACE_RECONNECTED") return `Папка: ${String(p.pathLabel ?? p.folderName ?? "выбрана")}`;
  if (type === "LOCAL_PRODUCT_DATA_DELETED") return `Scope: ${String(p.scope ?? "unknown")}; physicalFileDeletion=false`;
  if (type === "RESUME_UPKEEP_COMPLETED") return `Поднято=${numberValue(p.raisedCount)}; cooldown=${numberValue(p.cooldownSkippedCount)}; диагностика=${numberValue(p.diagnosticCount)}`;
  if (type === "TURBO_MUTATION_LEASE_ACQUIRED" || type === "TURBO_MUTATION_LEASE_RELEASED") {
    return [
      `lane=${String(p.turboLaneId ?? "unknown")}`,
      `DeepSeek=${String(p.deepSeekSpaceId ?? "unknown")}`,
      `vacancyId=${String(p.vacancyId ?? "unknown")}`,
      `effect=${String(p.effectType ?? "unknown")}`,
    ].join("; ");
  }
  if ("vacancyId" in p) return `vacancyId=${String(p.vacancyId)}`;
  return type;
}

function runtimeCommandMessage(commandId: string): string {
  const labels: Record<string, string> = {
    [RUNTIME_COMMAND_ID_MAP.startOrResume]: "Команда: старт или продолжение workflow",
    [RUNTIME_COMMAND_ID_MAP.pauseSession]: "Команда: поставить сессию на паузу",
    [RUNTIME_COMMAND_ID_MAP.restartSession]: "Команда: перезапустить сессию",
    [RUNTIME_COMMAND_ID_MAP.verifyBlockerResolution]: "Команда: проверить, устранен ли глобальный блокер",
    [RUNTIME_COMMAND_ID_MAP.openDeepSeekSurface]: "Команда: открыть или сфокусировать вкладку DeepSeek",
    [RUNTIME_COMMAND_ID_MAP.openJournalSurface]: "Команда: открыть журнал",
    [RUNTIME_COMMAND_ID_MAP.reconnectWorkspace]: "Команда: переподключить рабочую папку",
    [RUNTIME_COMMAND_ID_MAP.deleteLocalProductData]: "Команда: удалить локальные данные продукта",
    [RUNTIME_COMMAND_ID_MAP.saveFilterSettings]: "Команда: сохранить фильтры",
    [RUNTIME_COMMAND_ID_MAP.addUnwantedEmployerRule]: "Команда: добавить нежелательного работодателя",
    [RUNTIME_COMMAND_ID_MAP.addUnwantedKeywordRule]: "Команда: добавить нежелательную фразу",
  };
  return labels[commandId] ?? `Команда: ${commandId}`;
}

function stage1Message(payload: Record<string, unknown>): string {
  const stage1 = objectValue(payload.stage1);
  const fitCapsule = objectValue(stage1?.fitCapsule);
  const capsuleState = fitCapsule?.diagnostic ? `diagnostic:${String(fitCapsule.diagnostic)}` : fitCapsule ? "ok" : "missing";
  return [
    `vacancyId=${String(payload.vacancyId ?? "unknown")}`,
    `route=${String(stage1?.route ?? "unknown")}`,
    `fitCapsule=${capsuleState}`,
    aiAttemptMessage(payload),
    fitCapsule?.role ? `role=${String(fitCapsule.role)}` : "",
    providerFallbackMessage(payload),
  ].filter(Boolean).join("; ");
}

function aiAttemptMessage(payload: Record<string, unknown>): string {
  const records = Array.isArray(payload.aiAttemptRecords) ? payload.aiAttemptRecords : [];
  return records.length ? `attempts=${records.length}` : "";
}

function providerFallbackMessage(payload: Record<string, unknown>): string {
  return payload.providerFallbackUsed === "instant_after_provider_busy"
    ? "DeepSeek busy: использован Instant Mode только для текущей вакансии"
    : "";
}

function vacancyObservationMessage(payload: Record<string, unknown>): string {
  const vacancy = objectValue(payload.vacancy);
  const observation = objectValue(payload.vacancyObservation);
  const ordinaryResponsePath = objectValue(observation?.ordinaryResponsePath);
  const decision = objectValue(payload.decision);
  const terminalRecord = objectValue(payload.terminalRecord);
  const diagnostics = Array.isArray(decision?.diagnostics) ? decision.diagnostics.filter((item): item is string => typeof item === "string") : [];
  const reasonCode = String(terminalRecord?.reasonCode ?? decision?.reasonCode ?? "");
  return [
    `vacancyId=${String(vacancy?.vacancyId ?? "unknown")}`,
    payload.observationPurpose === "response_preflight_refresh" ? "цель=response_preflight_refresh" : "",
    `observation=${String(payload.observationName ?? observation?.observationName ?? "unknown")}`,
    decision?.kind ? `decision=${String(decision.kind)}` : "",
    terminalRecord?.terminalKind ? `terminal=${String(terminalRecord.terminalKind)}` : "",
    reasonCode ? `reason=${reasonCode}` : "",
    reasonCode === "locally_filtered" ? `локальный фильтр${diagnostics.length ? `: ${diagnostics.slice(0, 2).join("; ")}` : ""}` : "",
    observation?.responseState ? `responseState=${String(observation.responseState)}` : "",
    ordinaryResponsePath ? `responsePath=${String(ordinaryResponsePath.present === true ? "present" : "missing")}` : "",
    vacancy?.observedAt ? `observedAt=${String(vacancy.observedAt)}` : "",
  ].filter(Boolean).join("; ");
}

function plannedActionMessage(payload: Record<string, unknown>): string {
  const action = objectValue(payload.action);
  const letter = typeof action?.coverLetterText === "string" ? action.coverLetterText : "";
  return [
    `vacancyId=${String(action?.vacancyId ?? "unknown")}`,
    `letterChars=${letter.length}`,
    `submitAllowed=${String(action?.submitAllowed ?? false)}`,
  ].join("; ");
}

function responseSafetyMessage(payload: Record<string, unknown>): string {
  const gate = objectValue(payload.gate);
  const outcome = objectValue(payload.responseOutcomeLedgerRecord);
  return [
    `vacancyId=${String(gate?.vacancyId ?? "unknown")}`,
    `allowed=${String(payload.allowed ?? gate?.allowed ?? false)}`,
    `reason=${String(gate?.finalReasonCode ?? "unknown")}`,
    outcome?.terminalOutcome ? `plannedOutcome=${String(outcome.terminalOutcome)}` : "",
  ].filter(Boolean).join("; ");
}

function responseLedgerMessage(payload: Record<string, unknown>): string {
  const record = objectValue(payload.record);
  return [
    `vacancyId=${String(record?.vacancyId ?? "unknown")}`,
    `outcome=${String(record?.outcome ?? "unknown")}`,
    `reason=${String(record?.reasonCode ?? "unknown")}`,
  ].join("; ");
}

function marketReportMessage(payload: Record<string, unknown>): string {
  const report = objectValue(payload.report);
  return [
    `status=${String(report?.status ?? "unknown")}`,
    `fitCapsules=${numberValue(payload.fitCapsuleCount)}`,
    report?.failureReason ? `reason=${String(report.failureReason)}` : "",
    report?.marketShortPreview ? `preview=${String(report.marketShortPreview).slice(0, 160)}` : "",
  ].filter(Boolean).join("; ");
}

function companionFinalReportMessage(payload: Record<string, unknown>): string {
  const report = objectValue(payload.report);
  return [
    `status=${String(report?.status ?? "unknown")}`,
    report?.failureReason ? `reason=${String(report.failureReason)}` : "",
    report?.sessionHealthShortPreview ? `preview=${String(report.sessionHealthShortPreview).slice(0, 160)}` : "",
  ].filter(Boolean).join("; ");
}

function vacancyTerminalMessage(payload: Record<string, unknown>): string {
  const record = objectValue(payload.record);
  const providerHealth = objectValue(payload.providerHealthObservation);
  return [
    `vacancyId=${String(record?.vacancyId ?? "unknown")}`,
    `terminal=${String(record?.terminalKind ?? "unknown")}`,
    `reason=${String(record?.reasonCode ?? "unknown")}`,
    providerHealth?.status ? `providerHealth=${String(providerHealth.status)}` : "",
    record?.route ? `route=${String(record.route)}` : "",
  ].filter(Boolean).join("; ");
}

function manualAttentionMessage(payload: Record<string, unknown>): string {
  const entry = objectValue(payload.entry);
  return [
    `vacancyId=${String(entry?.vacancyId ?? "unknown")}`,
    `reason=${String(entry?.reasonCode ?? entry?.reason ?? "unknown")}`,
  ].join("; ");
}

function sessionParkedMessage(payload: Record<string, unknown>): string {
  const record = objectValue(payload.record);
  const gate = objectValue(payload.gate);
  const diagnostics = objectValue(record?.diagnostics);
  const reason = diagnostics?.reason;
  return [
    reason === "provider_rate_limited_too_frequent" ? `DeepSeek ограничил частоту сообщений: текущая вакансия/stage/очередь сохранены, продолжение через ${WAKE_REASON_ID_MAP.providerWaitContinue}` : "",
    `kind=${String(record?.kind ?? "unknown")}`,
    record?.resumeAfter ? `resumeAfter=${String(record.resumeAfter)}` : "",
    diagnostics?.providerHealthStatus ? `providerHealth=${String(diagnostics.providerHealthStatus)}` : "",
    diagnostics?.strikeCount ? `strikeCount=${String(diagnostics.strikeCount)}` : "",
    reason ? `reason=${String(reason)}` : "",
    diagnostics?.immediatePark ? `immediatePark=${String(diagnostics.immediatePark)}` : "",
    gate?.finalReasonCode ? `reason=${String(gate.finalReasonCode)}` : "",
  ].filter(Boolean).join("; ");
}

function nativeTestReadMessage(payload: Record<string, unknown>): string {
  const nativeTest = objectValue(payload.nativeTest);
  const observation = objectValue(payload.observation);
  const responseSurface = objectValue(observation?.responseSurfaceObservation);
  const questions = Array.isArray(observation?.questions) ? observation.questions.length : 0;
  const status = String(nativeTest?.status ?? "unknown");
  const support = String(observation?.support ?? "unknown");
  const deferredUntilResponseSurface = status === "absent" && support === "absent" && responseSurface?.phase === "unknown" && !observation?.responseFormSnapshotId;
  const human = deferredUntilResponseSurface
    ? "форма отклика ещё не открыта; наличие теста проверим перед отправкой"
    : status === "absent" || support === "absent"
    ? "тест работодателя не найден"
    : support === "supported" || status === "observed" || status === "answer_accepted" || status === "filled"
      ? `тест работодателя найден${questions ? `: вопросов=${questions}` : ""}`
      : support === "unsupported" || status === "manual_required"
        ? `тест работодателя требует ручной обработки${questions ? `: вопросов=${questions}` : ""}`
        : "форма проверена на тест работодателя";
  return [
    `vacancyId=${String(payload.vacancyId ?? nativeTest?.vacancyId ?? "unknown")}`,
    human,
    `status=${status}`,
    `support=${support}`,
    `questions=${questions}`,
    `policy=${String(payload.policyMode ?? "unknown")}`,
    nativeTest?.manualReasonCode ? `reason=${String(nativeTest.manualReasonCode)}` : "",
  ].filter(Boolean).join("; ");
}

function nativeTestAnswerMessage(payload: Record<string, unknown>): string {
  const nativeTest = objectValue(payload.nativeTest);
  const plan = objectValue(nativeTest?.answerPlan);
  return [
    `vacancyId=${String(payload.vacancyId ?? nativeTest?.vacancyId ?? "unknown")}`,
    `status=${String(nativeTest?.status ?? "unknown")}`,
    `attempts=${String(nativeTest?.attemptCount ?? 0)}`,
    Array.isArray(plan?.answeredQuestionKeys) ? `answered=${plan.answeredQuestionKeys.length}` : "",
    nativeTest?.manualReasonCode ? `reason=${String(nativeTest.manualReasonCode)}` : "",
    providerFallbackMessage(payload),
  ].filter(Boolean).join("; ");
}

function nativeTestAnswerRejectedMessage(payload: Record<string, unknown>): string {
  const nativeTest = objectValue(payload.nativeTest);
  return [
    `vacancyId=${String(payload.vacancyId ?? nativeTest?.vacancyId ?? "unknown")}`,
    `attempts=${String(nativeTest?.attemptCount ?? 0)}`,
    `retryContext=${String(nativeTest?.retryContext ?? payload.reason ?? "unknown")}`,
  ].join("; ");
}

function nativeTestFillMessage(payload: Record<string, unknown>): string {
  const nativeTest = objectValue(payload.nativeTest);
  const fill = objectValue(payload.fillObservation);
  return [
    `vacancyId=${String(payload.vacancyId ?? nativeTest?.vacancyId ?? "unknown")}`,
    `status=${String(nativeTest?.status ?? "unknown")}`,
    `fill=${String(fill?.status ?? "unknown")}`,
    Array.isArray(fill?.verifiedFields) ? `verified=${fill.verifiedFields.length}` : "",
    nativeTest?.manualReasonCode ? `reason=${String(nativeTest.manualReasonCode)}` : "",
  ].filter(Boolean).join("; ");
}

function structuredEventFields(type: string, payload: Record<string, unknown>): Partial<JournalProjectionRecord> {
  const record = objectValue(payload.record) ?? objectValue(payload.terminalRecord);
  const action = objectValue(payload.action);
  const gate = objectValue(payload.gate);
  const outcome = objectValue(payload.responseOutcomeLedgerRecord);
  const vacancy = objectValue(payload.vacancy);
  const observation = objectValue(payload.vacancyObservation);
  const observationVacancy = objectValue(observation?.vacancy);
  const nativeTest = objectValue(payload.nativeTest);
  const nativeObservation = objectValue(payload.observation);
  const nativePlan = objectValue(objectValue(nativeTest?.answerPlan));
  const entry = objectValue(payload.entry);
  const report = objectValue(payload.report);
  const stage1 = objectValue(payload.stage1);
  const fitCapsule = objectValue(stage1?.fitCapsule) ?? objectValue(record?.fitCapsule);
  const parking = objectValue(payload.record);
  const parkingDiagnostics = objectValue(parking?.diagnostics);
  const vacancyId = firstString(
    payload.vacancyId,
    record?.vacancyId,
    action?.vacancyId,
    gate?.vacancyId,
    outcome?.vacancyId,
    entry?.vacancyId,
    nativeTest?.vacancyId,
    vacancy?.vacancyId,
    observationVacancy?.vacancyId,
    parkingDiagnostics?.vacancyId,
  );
  const route = firstString(stage1?.route, record?.route);
  const reasonCode = firstString(
    record?.reasonCode,
    gate?.finalReasonCode,
    entry?.reasonCode,
    nativeTest?.manualReasonCode,
    payload.reason,
    parkingDiagnostics?.reason,
    parkingDiagnostics?.responsePacingReasonCode,
  );
  return {
    scope: eventScope(type),
    vacancyId,
    vacancyTitle: firstString(vacancy?.title, observationVacancy?.title),
    company: firstString(vacancy?.company, observationVacancy?.company),
    url: firstString(vacancy?.url, observationVacancy?.url),
    route,
    stage: eventStage(type),
    outcome: firstString(record?.outcome, outcome?.terminalOutcome),
    reasonCode,
    terminalKind: firstString(record?.terminalKind),
    params: compactRecord({
      allowed: payload.allowed ?? gate?.allowed,
      answerHash: payload.answerHash,
      candidates: numberValue(payload.candidateCount) || candidateCount(payload.candidates),
      collectionCandidates: numberValue(payload.candidateCount) || collectionCandidateCount(payload.collection),
      collectionPages: numberValue(payload.pageCount) || collectionCurrentPageCount(payload.collection),
      collectionSources: numberValue(payload.sourceCount) || collectionSourceCount(payload.collection),
      eventType: type,
      fitCapsuleRole: fitCapsule?.role,
      fitCapsuleDiagnostic: fitCapsule?.diagnostic,
      fitMatch: fitCapsule?.match,
      fitMismatch: fitCapsule?.mismatch,
      letterChars: typeof action?.coverLetterText === "string"
        ? action.coverLetterText.length
        : typeof payload.coverLetterText === "string" ? payload.coverLetterText.length : undefined,
      marketPreview: report?.marketShortPreview,
      nativeTestQuestions: Array.isArray(nativeObservation?.questions) ? nativeObservation.questions.length : undefined,
      nativeTestStatus: nativeTest?.status,
      nativeTestSupport: nativeObservation?.support,
      outcome: firstString(record?.outcome, outcome?.terminalOutcome),
      providerFallbackUsed: payload.providerFallbackUsed,
      queueCount: queueCount(payload.snapshot),
      reasonCode,
      reportStatus: report?.status,
      resumeAfter: parking?.resumeAfter,
      route,
      selectedResumeId: payload.selectedResumeId,
      terminalKind: record?.terminalKind,
      vacancyId,
      verifiedNativeTestFields: Array.isArray(objectValue(payload.fillObservation)?.verifiedFields) ? (objectValue(payload.fillObservation)?.verifiedFields as unknown[]).length : undefined,
      answeredNativeTestQuestions: Array.isArray(nativePlan?.answeredQuestionKeys) ? nativePlan.answeredQuestionKeys.length : undefined,
      turboLaneId: payload.turboLaneId,
      deepSeekSpaceId: payload.deepSeekSpaceId,
      turboQueueCursor: payload.turboQueueCursor,
    }),
  };
}

function eventScope(type: string): JournalProjectionRecord["scope"] {
  if (type.includes("SOURCE") || type.includes("QUEUE") || type === "HH_CURRENT_BROWSER_CONTEXT_RESOLVED") return "source";
  if (type.includes("VACANCY") || type.includes("STAGE") || type.includes("NATIVE_TEST") || type.includes("Response") || type.includes("TURBO_MUTATION_LEASE") || type === "ManualAttentionQueued") return "vacancy";
  if (type.includes("REPORT") || type.includes("ANALYSIS") || type === "SESSION_DONE") return "export";
  return "session";
}

function eventStage(type: string): JournalProjectionRecord["stage"] {
  if (type === "AI_STAGE0_ACCEPTED") return "S0";
  if (type === "AI_STAGE1_ACCEPTED") return "S1";
  if (type === "AI_STAGE2_ACCEPTED") return "S2";
  if (type === "AI_STAGE3_ACCEPTED") return "S3";
  return undefined;
}

function bridgeActionScope(effectType: string): JournalProjectionRecord["scope"] {
  if (effectType.startsWith("HH_COLLECT") || effectType === "HH_INSPECT_CURRENT_CONTEXT") return "source";
  if (effectType.startsWith("HH_") || effectType.startsWith("DEEPSEEK_")) return "vacancy";
  return "session";
}

function scopeFromTitle(title: string): JournalProjectionRecord["scope"] {
  if (/ваканс/i.test(title)) return "vacancy";
  if (/источник|сбор|очеред|замороз/i.test(title)) return "source";
  if (/экспорт|отчет|файл/i.test(title)) return "export";
  return "session";
}

function bridgeActionTitle(effectType: string): string {
  return ({
    HH_INSPECT_CURRENT_CONTEXT: "Действие: ищем источник",
    HH_COLLECT_CURRENT_SOURCE: "Действие: собираем вакансии",
    HH_SCRAPE_VACANCY: "Действие: читаем вакансию",
    HH_READ_NATIVE_TEST: "Действие: читаем тест",
    DEEPSEEK_NATIVE_TEST_ANSWER: "Действие: DeepSeek отвечает на тест",
    HH_FILL_NATIVE_TEST_ANSWERS: "Действие: заполняем тест",
    HH_EXECUTE_RESPONSE_FLOW: "Действие: отправляем отклик",
    DEEPSEEK_STAGE0_PROMPT_INJECTION_SANITIZE: "Действие: DeepSeek Stage 0",
    DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE: "Действие: DeepSeek Stage 1",
    DEEPSEEK_STAGE2_RESPONSE_PLAN_FIXED_RESUME: "Действие: DeepSeek Stage 2",
    DEEPSEEK_STAGE3_COVER_LETTER: "Действие: DeepSeek Stage 3",
  } as Record<string, string>)[effectType] ?? `Действие: ${effectType}`;
}

function bridgeActionMessage(effectType: string, commandId: string, status: string): string {
  const action = ({
    HH_INSPECT_CURRENT_CONTEXT: "Проверяем активную или открытую вкладку как источник работы",
    HH_COLLECT_CURRENT_SOURCE: "Собираем вакансии из текущего источника",
    HH_SCRAPE_VACANCY: "Открываем/обновляем страницу вакансии и читаем scoped vacancy facts",
    HH_READ_NATIVE_TEST: "Открываем форму отклика и читаем встроенный тест без отправки",
    DEEPSEEK_NATIVE_TEST_ANSWER: "Отправляем native-test answer prompt и ждем строгий tagged ответ",
    HH_FILL_NATIVE_TEST_ANSWERS: "Заполняем встроенный тест из принятого answer sheet и проверяем поля",
    HH_EXECUTE_RESPONSE_FLOW: "Открываем response path, вставляем финальное письмо, отправляем отклик или прикрепляем follow-up письмо",
    DEEPSEEK_STAGE0_PROMPT_INJECTION_SANITIZE: "Отправляем sanitize prompt перед обычным Stage 1",
    DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE: "Отправляем route + fit capsule prompt в настроенный DeepSeek chat",
    DEEPSEEK_STAGE2_RESPONSE_PLAN_FIXED_RESUME: "Отправляем response-plan prompt без выбора резюме, если резюме фиксировано",
    DEEPSEEK_STAGE3_COVER_LETTER: "Отправляем cover-letter prompt и ждем bound assistant-main ответ",
  } as Record<string, string>)[effectType] ?? "Выполняем внешний adapter command";
  return `${action}; command=${commandId}; status=${status}`;
}

function bridgeActionEventSeq(bridgeJobId: string, index: number): number {
  const match = bridgeJobId.match(/_(\d+)_[A-Z0-9_]+$/);
  return (match ? Number(match[1]) : index + 1) - 0.25;
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? value as Record<string, unknown> : undefined;
}

function firstString(...values: unknown[]): string | undefined {
  return values.find((value): value is string => typeof value === "string" && value.trim().length > 0)?.trim();
}

function compactRecord(record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined && value !== "" && value !== null));
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length > 0) : [];
}

function eventEvidenceRefs(eventEvidenceRefs: readonly string[] | undefined, payload: Record<string, unknown>): string[] {
  const record = objectValue(payload.record) ?? objectValue(payload.terminalRecord);
  const diagnostics = objectValue(record?.diagnostics);
  const providerHealth = objectValue(payload.providerHealthObservation);
  const gate = objectValue(payload.gate);
  return uniqueStrings([
    ...(eventEvidenceRefs ?? []),
    ...stringArray(payload.evidenceRefs),
    ...stringArray(record?.conditionEvidenceRefs),
    ...stringArray(diagnostics?.evidenceRefs),
    ...stringArray(providerHealth?.evidenceRefs),
    ...stringArray(gate?.evidenceRefs),
  ]);
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values.filter((value) => value.length > 0))];
}

function candidateCount(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

function collectionSourceCount(collection: unknown): number {
  const value = objectValue(collection)?.sources;
  return Array.isArray(value) ? value.length : 0;
}

function collectionCandidateCount(collection: unknown): number {
  const sources = objectValue(collection)?.sources;
  return Array.isArray(sources) ? sources.reduce((total, source) => total + candidateCount(objectValue(source)?.candidates), 0) : 0;
}

function collectionCurrentPageCount(collection: unknown): number {
  const c = objectValue(collection);
  const sources = c?.sources;
  if (!Array.isArray(sources)) return 0;
  const cursor = typeof c?.sourceCursor === "number" ? c.sourceCursor : 0;
  return numberValue(objectValue(sources[cursor])?.pageCount);
}

function queueCount(snapshot: unknown): number {
  return typeof snapshot === "object" && snapshot !== null && Array.isArray((snapshot as { queue?: unknown }).queue) ? (snapshot as { queue: unknown[] }).queue.length : 0;
}

function numberValue(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
