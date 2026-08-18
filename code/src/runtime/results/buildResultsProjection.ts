import type { RuntimeState } from "../state/RuntimeState";
import type { ResponseLedgerRecord } from "../ledgers/ResponseLedger";
import type { ResultsProjectionRecord } from "./ResultsProjectionRecord";
import { mapResponseOutcomeToStatus } from "../response-engine/responseOutcomeMapper";
import { renderDisplayReason, toDisplayReasonCode } from "./displayReasonLabels";
import type { HhDuplicateGroupRecord, PreAiHhQueueExcludedCandidate } from "../hh-queue/freezeHhVacancyQueue";
import type { ManualAttentionEntry } from "../manual-attention/ManualAttentionEntry";
import type { ResponseGateRecord } from "../response-safety/ResponseGateRecord";

function routeForResults(route?: string): ResultsProjectionRecord["route"] {
  if (route === "ROUTE_GOOD") return "good";
  if (route === "ROUTE_MEH") return "medium";
  if (route === "ROUTE_BAD") return "bad";
  return undefined;
}

function buildPendingReason(hasPlannedAction: boolean): string | undefined {
  return hasPlannedAction ? "planned_action_ready" : undefined;
}

export function buildResultsProjection(state: RuntimeState): ResultsProjectionRecord[] {
  const plannedActionByVacancyId = new Map<string, RuntimeState["plannedActions"][number]>();
  for (const action of state.plannedActions) {
    if (!plannedActionByVacancyId.has(action.vacancyId)) plannedActionByVacancyId.set(action.vacancyId, action);
  }
  const latestResumeGateByVacancyId = new Map<string, ResponseGateRecord>();
  const passedSubmitEvidenceGates = new Set<string>();
  for (const gate of state.responseSafetyLedger.responseGateRecords) {
    if (gate.resumeResolutionGateRecord) latestResumeGateByVacancyId.set(gate.vacancyId, gate);
    if (gate.submitEvidenceGateRecord?.passed) passedSubmitEvidenceGates.add(responseGateVacancyKey(gate.responseGateRecordId, gate.vacancyId));
  }
  const byVacancyId = new Map<string, ResponseLedgerRecord>();
  for (const record of state.responseLedger.records) byVacancyId.set(record.vacancyId, authoritativeResultsLedgerRecord(record, passedSubmitEvidenceGates));
  const manualAttentionByVacancyId = buildManualAttentionByVacancyId(state.manualAttentionQueue.entries);
  const terminalByVacancyId = new Map(state.hhVacancyTerminals.map((record) => [record.vacancyId, record]));
  const duplicateGroupByVacancyId = buildDuplicateGroupByVacancyId(state.queueFreeze?.duplicateGroups ?? []);

  const queueRows = state.queue.flatMap((vacancy) => {
    const ledgerRecord = byVacancyId.get(vacancy.vacancyId);
    const manualAttention = manualAttentionByVacancyId.get(vacancy.vacancyId);
    const hasPlannedAction = plannedActionByVacancyId.has(vacancy.vacancyId);
    const terminal = terminalByVacancyId.get(vacancy.vacancyId);
    const current = state.currentVacancy?.vacancyId === vacancy.vacancyId;
    if (!ledgerRecord && !manualAttention && !hasPlannedAction && !terminal && !current) return [];
    const vacancySnapshot = terminal?.vacancySnapshot ?? (current ? state.currentVacancy : undefined);
    const stage1 = terminal?.route ? { route: terminal.route, fitCapsule: terminal.fitCapsule } : current ? state.stage1 : undefined;
    const coverLetterText = terminal?.coverLetterText ?? (current ? state.coverLetterText : undefined);
    const terminalOutcome = terminalResponseOutcome(terminal?.terminalKind);
    const responseOutcome = ledgerRecord?.outcome ?? (!manualAttention && !hasPlannedAction ? terminalOutcome : undefined);
    const responseStatus = ledgerRecord ? mapResponseOutcomeToStatus(ledgerRecord.outcome) : manualAttention ? "manual_response" : hasPlannedAction ? "pending" : terminalOutcome ? mapResponseOutcomeToStatus(terminalOutcome) : "not_sent";
    const internalReasonCode = ledgerRecord?.reasonCode ?? manualAttention?.reasonCode ?? terminal?.reasonCode ?? buildPendingReason(hasPlannedAction);
    const displayReasonCode = toDisplayReasonCode(internalReasonCode);
    const plannedAction = plannedActionByVacancyId.get(vacancy.vacancyId);
    const duplicateGroup = duplicateGroupByVacancyId.get(vacancy.vacancyId);
    const duplicatePolicyResult = duplicateGroup?.representativeVacancyId === vacancy.vacancyId
      ? "kept"
      : duplicateGroup?.policy === "respond_to_all_duplicate_locations" ? "handled_by_duplicate_policy" : undefined;
    const resume = resumeResolutionForVacancy(latestResumeGateByVacancyId.get(vacancy.vacancyId), plannedAction?.selectedResumeId ?? terminal?.selectedResumeId ?? (current ? state.stage2SelectedResumeId : undefined));

    return [{
      vacancy_id: vacancy.vacancyId,
      vacancy_url: vacancySnapshot?.url ?? vacancy.url,
      vacancy_title: vacancySnapshot?.title ?? vacancy.title,
      employer_name: vacancySnapshot?.company ?? vacancy.company,
      employer_id: vacancySnapshot?.employerId ?? vacancy.employerId,
      employer_url: vacancySnapshot?.employerUrl ?? vacancy.employerUrl,
      duplicate_policy_result: duplicatePolicyResult,
      location: vacancySnapshot?.location,
      salary: vacancySnapshot?.salary,
      work_format: vacancySnapshot?.workFormat,
      schedule: vacancySnapshot?.schedule,
      working_hours: vacancySnapshot?.workingHours,
      employment: vacancySnapshot?.employment,
      hiring_or_contract_formats: vacancySnapshot?.hiringFormats,
      experience: vacancySnapshot?.experience,
      vacancy_description: vacancySnapshot?.descriptionText,
      employer_rating: vacancySnapshot?.employerRating,
      employer_reviews_count: vacancySnapshot?.employerReviewsCount,
      analysis_status: stage1 ? "accepted" : state.externalAiConsentAccepted ? "not_started" : "disabled",
      route: routeForResults(stage1?.route),
      fit_role: stage1?.fitCapsule?.role,
      fit_match: stage1?.fitCapsule?.match,
      fit_mismatch: stage1?.fitCapsule?.mismatch,
      selected_resume_intended: resume.intended,
      selected_resume_actual: resume.actual,
      resume_resolution: resume.resolution,
      cover_letter_text: plannedAction?.coverLetterText ?? coverLetterText,
      cover_letter_presence: plannedAction?.coverLetterText || coverLetterText ? "present" : state.mode === "collect" ? "not_required" : "unknown",
      response_status: responseStatus,
      response_outcome: responseOutcome,
      display_reason_code: displayReasonCode,
      display_reason: renderDisplayReason(internalReasonCode),
      response_timestamp: ledgerRecord?.submittedAt,
      not_sent_reason: responseStatus === "not_sent" ? renderDisplayReason(internalReasonCode) : undefined,
      manual_response_context: ledgerRecord?.manualResponseContext ?? manualAttention?.manualResponseContext,
      sent_without_letter: ledgerRecord?.outcome === "sent_confirmed_without_letter",
      submit_uncertainty: Boolean(ledgerRecord?.conservativeAmbiguityCount || ledgerRecord?.reasonCode === "submit_uncertain"),
      sent_with_nuance_reason: ledgerRecord?.anomalyClass === "sent_confirmed_without_letter" ? renderDisplayReason("sent_confirmed_without_letter") : undefined,
      pending_state: responseStatus === "pending" ? renderDisplayReason(internalReasonCode) : undefined,
      blocker_context: responseStatus === "blocker" ? renderDisplayReason(internalReasonCode) : undefined,
      response_attempt_summary: ledgerRecord?.responseAttemptSummary,
      native_test_state: nativeTestState(state, vacancy.vacancyId, ledgerRecord),
    } satisfies ResultsProjectionRecord];
  });
  const queuedVacancyIds = new Set(state.queue.map((vacancy) => vacancy.vacancyId));
  return [...queueRows, ...buildPreAiExcludedRows(state.queueFreeze?.excludedCandidates ?? [], duplicateGroupByVacancyId, queuedVacancyIds)];
}

export function hasResultsProjectionRows(state: RuntimeState): boolean {
  const representedVacancyIds = new Set([
    ...(state.currentVacancy ? [state.currentVacancy.vacancyId] : []),
    ...state.plannedActions.map((action) => action.vacancyId),
    ...state.responseLedger.records.map((record) => record.vacancyId),
    ...state.hhVacancyTerminals.map((record) => record.vacancyId),
    ...state.manualAttentionQueue.entries.flatMap((entry) =>
      entry.vacancyId && !entry.resolvedAt && (entry.kind === "manual_response" || entry.kind === "manually_sendable")
        ? [entry.vacancyId]
        : []),
  ]);
  if (state.queue.some((vacancy) => representedVacancyIds.has(vacancy.vacancyId))) return true;
  const queuedVacancyIds = new Set(state.queue.map((vacancy) => vacancy.vacancyId));
  return (state.queueFreeze?.excludedCandidates ?? []).some((candidate) =>
    !queuedVacancyIds.has(candidate.vacancyId) && (
      candidate.exclusionReason === "locally_filtered"
      || candidate.exclusionReason === "already_processed"
      || candidate.exclusionReason === "prior_mutation_uncertain"
      || candidate.exclusionReason === "prior_manual_action"
      || candidate.exclusionReason === "duplicate_group_policy"
      || candidate.exclusionReason === "duplicate_shared_result_pending"
    ));
}

function terminalResponseOutcome(terminalKind?: string): ResponseLedgerRecord["outcome"] | undefined {
  if (terminalKind === "sent_confirmed" || terminalKind === "sent_confirmed_without_letter" || terminalKind === "manually_sendable" || terminalKind === "impossible_to_send" || terminalKind === "already_applied" || terminalKind === "local_error_before_submit" || terminalKind === "local_error_after_submit") return terminalKind;
  return undefined;
}

function buildManualAttentionByVacancyId(entries: readonly ManualAttentionEntry[]): Map<string, ManualAttentionEntry> {
  const byVacancyId = new Map<string, ManualAttentionEntry>();
  for (const entry of entries) {
    if (!entry.vacancyId || entry.resolvedAt) continue;
    if (entry.kind !== "manual_response" && entry.kind !== "manually_sendable") continue;
    byVacancyId.set(entry.vacancyId, entry);
  }
  return byVacancyId;
}

function authoritativeResultsLedgerRecord(record: ResponseLedgerRecord, passedSubmitEvidenceGates: ReadonlySet<string>): ResponseLedgerRecord {
  if (record.outcome !== "sent_confirmed" && record.outcome !== "sent_confirmed_without_letter") return record;
  const hasPassedSubmitEvidenceGate = Boolean(record.responseGateRecordId
    && passedSubmitEvidenceGates.has(responseGateVacancyKey(record.responseGateRecordId, record.vacancyId)));
  return hasPassedSubmitEvidenceGate
    ? record
    : {
        ...record,
        outcome: "ambiguous_after_click",
        submittedAt: undefined,
        countsTowardRolling24h: false,
        conservativeAmbiguityCount: true,
        reasonCode: "submit_uncertain",
        anomalyClass: "submit_uncertainty",
      };
}

function responseGateVacancyKey(responseGateRecordId: string, vacancyId: string): string {
  return `${responseGateRecordId}\0${vacancyId}`;
}

function buildDuplicateGroupByVacancyId(groups: readonly Readonly<HhDuplicateGroupRecord>[]): Map<string, HhDuplicateGroupRecord> {
  const byVacancyId = new Map<string, HhDuplicateGroupRecord>();
  for (const group of groups) {
    for (const vacancyId of group.memberVacancyIds) byVacancyId.set(vacancyId, group);
  }
  return byVacancyId;
}

function resumeResolutionForVacancy(gate: ResponseGateRecord | undefined, plannedOrTerminalResumeId?: string): { intended?: string; actual?: string; resolution?: string } {
  const resume = gate?.resumeResolutionGateRecord;
  if (!resume) {
    return plannedOrTerminalResumeId
      ? { intended: plannedOrTerminalResumeId, actual: plannedOrTerminalResumeId, resolution: "planned" }
      : {};
  }
  const intended = resume.intendedResume === "unknown" ? plannedOrTerminalResumeId : resume.intendedResume;
  const actual = resume.actualResume === "unknown" || resume.actualResume === "none" ? plannedOrTerminalResumeId : resume.actualResume;
  return {
    intended,
    actual,
    resolution: resume.passed
      ? resume.substitutionUsed ? "substituted" : "matched"
      : resume.mismatchReason ?? resume.reasonCodes[0] ?? "resume_resolution_failed",
  };
}

function buildPreAiExcludedRows(
  excluded: readonly Readonly<PreAiHhQueueExcludedCandidate>[],
  duplicateGroupByVacancyId: ReadonlyMap<string, HhDuplicateGroupRecord>,
  queuedVacancyIds: ReadonlySet<string>,
): ResultsProjectionRecord[] {
  return [...new Map(excluded
    .filter((candidate) => candidate.exclusionReason === "locally_filtered" || candidate.exclusionReason === "already_processed" || candidate.exclusionReason === "prior_mutation_uncertain" || candidate.exclusionReason === "prior_manual_action" || candidate.exclusionReason === "duplicate_group_policy" || candidate.exclusionReason === "duplicate_shared_result_pending")
    .filter((candidate) => !queuedVacancyIds.has(candidate.vacancyId))
    .map((candidate) => [`${candidate.exclusionReason}:${candidate.vacancyId}`, candidate] as const)).values()]
    .map((candidate) => {
      if (candidate.exclusionReason === "locally_filtered") return buildLocalFilterRow(candidate);
      if (candidate.exclusionReason === "already_processed" || candidate.exclusionReason === "prior_mutation_uncertain" || candidate.exclusionReason === "prior_manual_action") return buildPriorWorkRow(candidate);
      const group = duplicateGroupByVacancyId.get(candidate.vacancyId);
      return {
        vacancy_id: candidate.vacancyId,
        vacancy_url: candidate.canonicalUrl,
        vacancy_title: candidate.title ?? undefined,
        employer_name: candidate.company ?? undefined,
        employer_id: candidate.employerId ?? undefined,
        employer_url: candidate.employerUrl ?? undefined,
        location: candidate.address ?? undefined,
        analysis_status: "skipped",
        ai_terminal_reason: "duplicate_policy",
        duplicate_policy_result: candidate.exclusionReason === "duplicate_shared_result_pending" ? "handled_by_duplicate_policy" : "skipped",
        response_status: "not_sent",
        display_reason_code: "duplicate_skipped",
        display_reason: renderDisplayReason("duplicate_skipped"),
        not_sent_reason: group
          ? `Повтор роли: используется представитель ${group.representativeVacancyId}`
          : renderDisplayReason("duplicate_skipped"),
        cover_letter_presence: "not_required",
        sent_without_letter: false,
        submit_uncertainty: false,
      } satisfies ResultsProjectionRecord;
    });
}

function buildPriorWorkRow(candidate: Readonly<PreAiHhQueueExcludedCandidate>): ResultsProjectionRecord {
  const reasonCode = candidate.exclusionReason === "prior_mutation_uncertain"
    ? "prior_mutation_uncertain"
    : candidate.exclusionReason === "prior_manual_action" ? "prior_manual_action" : "already_processed";
  return {
    vacancy_id: candidate.vacancyId,
    vacancy_url: candidate.canonicalUrl,
    vacancy_title: candidate.title ?? undefined,
    employer_name: candidate.company ?? undefined,
    employer_id: candidate.employerId ?? undefined,
    employer_url: candidate.employerUrl ?? undefined,
    location: candidate.address ?? undefined,
    analysis_status: "skipped",
    ai_terminal_reason: reasonCode,
    response_status: reasonCode === "prior_mutation_uncertain" ? "blocker" : reasonCode === "prior_manual_action" ? "manual_response" : "not_sent",
    display_reason_code: reasonCode,
    display_reason: renderDisplayReason(reasonCode),
    not_sent_reason: renderDisplayReason(reasonCode),
    cover_letter_presence: reasonCode === "already_processed" ? "not_required" : "unknown",
    sent_without_letter: false,
    submit_uncertainty: reasonCode === "prior_mutation_uncertain",
  };
}

function buildLocalFilterRow(candidate: Readonly<PreAiHhQueueExcludedCandidate>): ResultsProjectionRecord {
  const filterReason = candidate.filterMatch
    ? localFilterSummary(candidate.filterMatch)
    : renderDisplayReason("local_filter_excluded");
  return {
    vacancy_id: candidate.vacancyId,
    vacancy_url: candidate.canonicalUrl,
    vacancy_title: candidate.title ?? undefined,
    employer_name: candidate.company ?? undefined,
    employer_id: candidate.employerId ?? undefined,
    employer_url: candidate.employerUrl ?? undefined,
    location: candidate.address ?? undefined,
    vacancy_description: candidate.descriptionText ?? undefined,
    local_filter_reason: filterReason,
    analysis_status: "skipped",
    ai_terminal_reason: "locally_filtered",
    response_status: "not_sent",
    display_reason_code: "local_filter_excluded",
    display_reason: renderDisplayReason("local_filter_excluded"),
    not_sent_reason: candidate.filterMatch
      ? `Локальный фильтр: ${candidate.filterMatch.matchedField} содержит "${candidate.filterMatch.rule}"`
      : renderDisplayReason("local_filter_excluded"),
    cover_letter_presence: "not_required",
    sent_without_letter: false,
    submit_uncertainty: false,
  };
}

function nativeTestState(state: RuntimeState, vacancyId: string, ledgerRecord?: ResponseLedgerRecord): string | undefined {
  if (state.currentNativeTest?.vacancyId === vacancyId) {
    const current = state.currentNativeTest;
    const questionCount = current.observation?.questions.length;
    const verifiedCount = current.fillObservation?.verifiedFields.length;
    return [
      nativeTestStatusLabel(current.status, current.manualReasonCode),
      questionCount ? `вопросов: ${questionCount}` : "",
      current.attemptCount ? `попыток ответа: ${current.attemptCount}` : "",
      current.answerPlan ? `подготовлено ответов: ${current.answerPlan.answeredQuestionKeys.length}` : "",
      verifiedCount ? `проверено полей: ${verifiedCount}` : "",
    ].filter(Boolean).join("; ");
  }
  if (ledgerRecord?.reasonCode?.startsWith("native_test")) return renderDisplayReason(ledgerRecord.reasonCode);
  return undefined;
}

function nativeTestStatusLabel(status: string, reasonCode?: string): string {
  if (status === "absent") return "Тест работодателя не найден";
  if (status === "observed") return "Тест работодателя найден, нужен ответ";
  if (status === "answer_accepted") return "Ответ на тест подготовлен";
  if (status === "filled") return "Ответы на тест заполнены и проверены";
  if (status === "manual_required") return renderDisplayReason(reasonCode ?? "native_test_unanswerable_no_facts");
  return "Состояние теста работодателя уточняется";
}

function localFilterSummary(match: NonNullable<PreAiHhQueueExcludedCandidate["filterMatch"]>): string {
  const field = ({
    title: "названии",
    description: "описании",
    employer: "работодателе",
  } as Record<string, string>)[match.matchedField] ?? match.matchedField;
  const kind = ({
    keyword: "запрещенная фраза",
    employer: "запрещенный работодатель",
  } as Record<string, string>)[match.ruleKind] ?? "локальное правило";
  return `Локальный фильтр: ${kind} "${match.rule}" в ${field}`;
}
