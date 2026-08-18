import { createHash } from "node:crypto";
import type { RuntimeState } from "../src/runtime/state/RuntimeState";
import type { CandidateKnowledgeFact } from "../src/domain/profile/CandidateProfile";
import type { PriorVacancyWork, PriorVacancyWorkDisposition, RouteResponsePolicy } from "../src/domain/session/SessionSnapshot";
import type { FitCapsule, Stage1RouteFitCapsule } from "../src/domain/ai/RouteOutcome";
import {
  sanitizeStage1Diagnostics,
  sanitizeStage1FactsBlock,
  sanitizeStage1FitDetailBlock,
  sanitizeStage1PayBlock,
  sanitizeStage1Route,
} from "../src/domain/ai/stage1StructuredData";
import { hhVacancySimilarityFingerprint } from "../src/runtime/hh-queue/dedupeHhVacancyCandidates";
import type { CandidateCrmEntityInput } from "./candidateCrmStore";
import { CandidateCrmStore } from "./candidateCrmStore";
import { sanitizeFitContractStage1Detail } from "../src/domain/fit-contract/FitContract";

const SETTLED_TERMINAL_KINDS = new Set([
  "route_bad",
  "route_meh_excluded",
  "sent_confirmed",
  "sent_confirmed_without_letter",
  "already_applied",
]);
const ANALYSIS_SETTLED_TERMINAL_KINDS = new Set(["route_bad", "route_meh_excluded"]);

export type CandidatePriorWorkContext = {
  candidateProfileId: string | null;
  candidateKnowledgeUpdatedAt: string | null;
  candidateContextRevision: string;
  contractRev?: number | null;
};

export async function syncRuntimeVacancyEvaluations(store: CandidateCrmStore, state: RuntimeState, hhSpaceId: string | null): Promise<void> {
  if (!hhSpaceId) return;
  const companyDetails = runtimeEmployerDetailEntities(state, hhSpaceId);
  if (companyDetails.length) {
    const merged = await Promise.all(companyDetails.map(async (entity) => mergeEmployerDetailEntity(entity, (await store.readEntity(entity.entityKey)) ?? undefined)));
    await store.upsertEntities(merged);
  }
  const next = vacancyEvaluationEntities(state, hhSpaceId);
  if (!next.length) return;
  const hhSubjectKey = String(next[0]!.payload.hhSubjectKey);
  const existingEntities = await readVacancyEvaluationsForCandidates(
    store,
    hhSpaceId,
    hhSubjectKey,
    next.flatMap((entity) => typeof entity.payload.vacancyId === "string" ? [entity.payload.vacancyId] : []),
    next.flatMap((entity) => typeof entity.payload.vacancyFingerprint === "string" ? [entity.payload.vacancyFingerprint] : []),
  );
  const existing = new Map(existingEntities.map((entity) => [entity.entityKey, entity]));
  const changed = next
    .map((entity) => mergeVacancyEvaluationDisposition(entity, bestPriorEvaluation(existingEntities, entity, state.routeResponsePolicy), state.routeResponsePolicy))
    .filter((entity) => {
      const previous = existing.get(entity.entityKey);
      return !previous || previous.observedAt !== entity.observedAt || JSON.stringify(previous.payload) !== JSON.stringify(entity.payload);
    });
  if (changed.length) await store.upsertEntities(changed);
}

export function runtimeEmployerDetailEntities(state: RuntimeState, hhSpaceId: string): CandidateCrmEntityInput[] {
  const snapshots = [
    state.currentCompanyContext?.status === "ready" ? state.currentCompanyContext.employer : undefined,
    ...state.hhVacancyTerminals.map((terminal) => terminal.companySnapshot),
    ...(state.turboRuntime?.lanes.map((lane) => lane.runtime?.currentCompanyContext?.status === "ready" ? lane.runtime.currentCompanyContext.employer : undefined) ?? []),
  ].filter((value): value is NonNullable<typeof value> => Boolean(value));
  const entities = new Map<string, CandidateCrmEntityInput>();
  for (const snapshot of snapshots) {
    const entity: CandidateCrmEntityInput = {
      entityKey: `${hhSpaceId}:employer_detail:${snapshot.employerId}`,
      entityType: "employer_detail",
      accountSpaceId: hhSpaceId,
      observedAt: snapshot.observedAt,
      payload: snapshot,
    };
    const previous = entities.get(entity.entityKey);
    if (!previous || Date.parse(previous.observedAt) <= Date.parse(entity.observedAt)) entities.set(entity.entityKey, entity);
  }
  return [...entities.values()];
}

function mergeEmployerDetailEntity(next: CandidateCrmEntityInput, previous: CandidateCrmEntityInput | undefined): CandidateCrmEntityInput {
  if (!previous) return next;
  if (Date.parse(previous.observedAt) > Date.parse(next.observedAt)) return previous;
  const payload = next.payload;
  const old = previous.payload;
  const descriptionFound = payload.descriptionFound === true || (payload.descriptionFound === undefined && Boolean(payload.descriptionText));
  const detailsFound = payload.detailsFound === true || (payload.detailsFound === undefined && Boolean(payload.detailsText));
  return {
    ...next,
    payload: {
      ...old,
      ...payload,
      descriptionText: descriptionFound ? payload.descriptionText : old.descriptionText ?? payload.descriptionText,
      detailsText: detailsFound ? payload.detailsText : old.detailsText ?? payload.detailsText,
      siteUrl: payload.siteUrl ?? old.siteUrl ?? null,
      logoUrl: payload.logoUrl ?? old.logoUrl ?? null,
      address: payload.address ?? old.address ?? null,
      industries: payload.industries ?? old.industries ?? null,
      category: payload.category ?? old.category ?? null,
      rating: payload.rating ?? old.rating ?? null,
      reviewCount: payload.reviewCount ?? old.reviewCount ?? null,
      recommendation: payload.recommendation ?? old.recommendation ?? null,
      vacancyCount: payload.vacancyCount ?? old.vacancyCount ?? null,
      badges: Array.isArray(payload.badges) && payload.badges.length ? payload.badges : old.badges ?? [],
    },
  };
}

export async function readPriorVacancyWorkForCandidates(
  store: CandidateCrmStore,
  hhSpaceId: string,
  hhSubjectKey: string | null,
  vacancyIds: readonly string[],
  vacancyFingerprints: readonly string[],
  routeResponsePolicy?: RouteResponsePolicy,
  context?: CandidatePriorWorkContext,
): Promise<PriorVacancyWork[]> {
  if (!validHhSubjectKey(hhSubjectKey)) return [];
  const entities = await readVacancyEvaluationsForCandidates(store, hhSpaceId, hhSubjectKey, vacancyIds, vacancyFingerprints);
  return priorVacancyWorkFromEntities(entities, hhSpaceId, hhSubjectKey, routeResponsePolicy, context);
}

async function readVacancyEvaluationsForCandidates(
  store: CandidateCrmStore,
  hhSpaceId: string,
  hhSubjectKey: string,
  vacancyIds: readonly string[],
  vacancyFingerprints: readonly string[],
): Promise<CandidateCrmEntityInput[]> {
  const targeted = (store as unknown as {
    readVacancyEvaluationsForCandidates?: CandidateCrmStore["readVacancyEvaluationsForCandidates"];
  }).readVacancyEvaluationsForCandidates;
  if (typeof targeted === "function") return targeted.call(store, hhSpaceId, hhSubjectKey, vacancyIds, vacancyFingerprints);
  // In-memory adapters used by runtime tests intentionally keep the old small
  // interface. Production always takes the indexed SQLite path above.
  const ids = new Set(vacancyIds);
  const fingerprints = new Set(vacancyFingerprints);
  return (await store.readEntities("vacancy_evaluation", new Set([hhSpaceId]))).filter((entity) => entity.accountSpaceId === hhSpaceId
    && entity.payload.hhSubjectKey === hhSubjectKey
    && (ids.has(String(entity.payload.vacancyId ?? "")) || fingerprints.has(String(entity.payload.vacancyFingerprint ?? ""))));
}

export async function readConfirmedCandidateFacts(store: CandidateCrmStore): Promise<CandidateKnowledgeFact[]> {
  return confirmedCandidateFactsFromEntities(await store.readEntities("candidate_memory"));
}

export function confirmedCandidateFactsFromEntities(entities: readonly CandidateCrmEntityInput[]): CandidateKnowledgeFact[] {
  return entities.flatMap((entity) => {
    if (entity.entityType !== "candidate_memory" || entity.accountSpaceId !== "global" || entity.payload.schemaVersion !== 2 || entity.payload.scope !== "candidate_owner" || entity.payload.authoredBy !== "candidate" || entity.payload.stability !== "stable") return [];
    const question = boundedText(entity.payload.questionTitle, 500);
    const answer = boundedText(entity.payload.answer, 4_000);
    const confirmedAt = isoTimestamp(entity.payload.confirmedAt);
    const updatedAt = isoTimestamp(entity.payload.updatedAt) ?? entity.observedAt;
    if (!question || !answer || !confirmedAt || !Number.isFinite(Date.parse(updatedAt))) return [];
    return [{ schemaVersion: 2 as const, factId: entity.entityKey, scope: "candidate_owner" as const, question, answer, provenance: { authoredBy: "candidate" as const, stability: "stable" as const, confirmedAt }, updatedAt }];
  }).sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt) || left.factId.localeCompare(right.factId)).slice(0, 100);
}

export function candidateContextRevision(candidateProfileId: string | null | undefined, facts: readonly CandidateKnowledgeFact[]): string {
  const canonicalFacts = [...facts].sort((left, right) => left.factId.localeCompare(right.factId)).map(({ factId, question, answer }) => ({ factId, question, answer }));
  return `sha256:${createHash("sha256").update(JSON.stringify({ candidateProfileId: candidateProfileId ?? null, facts: canonicalFacts }), "utf8").digest("hex")}`;
}

export function runtimeCandidateContextRevision(state: RuntimeState): string {
  return candidateContextRevision(state.sessionSnapshot?.candidateProfile?.candidateProfileId, state.sessionSnapshot?.confirmedCandidateFacts ?? []);
}

export function vacancyEvaluationEntities(state: RuntimeState, hhSpaceId: string): CandidateCrmEntityInput[] {
  const verifiedSubjectKey = validHhSubjectKey(state.sessionSnapshot?.hhSubjectKey) ? state.sessionSnapshot!.hhSubjectKey! : null;
  if (!verifiedSubjectKey) return [];
  const hhSubjectKey = verifiedSubjectKey;
  const terminalEntities = state.hhVacancyTerminals.flatMap((terminal) => {
    const workflowSettled = SETTLED_TERMINAL_KINDS.has(terminal.terminalKind);
    return terminal.vacancyId && terminal.vacancyId !== "unknown_vacancy" ? [{
    entityKey: `${hhSpaceId}:vacancy_evaluation:${hhSubjectKey}:${terminal.vacancyId}`,
    entityType: "vacancy_evaluation" as const,
    accountSpaceId: hhSpaceId,
    observedAt: terminal.recordedAt,
    payload: {
      schemaVersion: 1,
      terminalRecordId: terminal.terminalRecordId,
      sessionId: terminal.sessionId,
      mode: state.mode,
      vacancyId: terminal.vacancyId,
      terminalKind: terminal.terminalKind,
      reasonCode: terminal.reasonCode,
      recordedAt: terminal.recordedAt,
      evidenceRefs: [...terminal.evidenceRefs],
      route: terminal.route ?? null,
      fitCapsule: terminal.fitCapsule ?? null,
      ...stage1Payload(terminal.stage1),
      directCompanyRepresentativeContacts: terminal.fitCapsule?.directCompanyRepresentativeContacts ?? null,
      vacancySnapshot: compactVacancySnapshot(terminal.vacancySnapshot),
      coverLetterText: boundedText(terminal.coverLetterText, 50_000),
      stage2PlanningText: boundedText(terminal.stage2PlanningText, 50_000),
      selectedResumeId: terminal.selectedResumeId ?? null,
      duplicateGroupId: terminal.duplicateGroupId ?? null,
      duplicateRepresentativeVacancyId: terminal.duplicateRepresentativeVacancyId ?? null,
      vacancyFingerprint: vacancyFingerprintFromSnapshot(terminal.vacancySnapshot),
      candidateProfileId: state.sessionSnapshot?.candidateProfile?.candidateProfileId ?? null,
      contractRev: state.sessionSnapshot?.fitContract?.contractRev ?? null,
      candidateContextRevision: runtimeCandidateContextRevision(state),
      hhSubjectKey: verifiedSubjectKey,
      analysisReusable: terminal.route === "ROUTE_GOOD" || terminal.route === "ROUTE_MEH" || terminal.route === "ROUTE_BAD",
      workflowSettled,
      everSettled: workflowSettled,
      settledAt: workflowSettled ? terminal.recordedAt : null,
      settledTerminalKind: workflowSettled ? terminal.terminalKind : null,
      settledReasonCode: workflowSettled ? terminal.reasonCode : null,
      settledRoute: workflowSettled ? terminal.route ?? null : null,
    },
  }] : [];
  });
  const terminalVacancyIds = new Set(state.hhVacancyTerminals.map((terminal) => terminal.vacancyId));
  const uncertain = unconfirmedSubmitEntity(state, hhSpaceId, hhSubjectKey);
  const uncertainVacancyId = typeof uncertain?.payload.vacancyId === "string" ? uncertain.payload.vacancyId : null;
  const provisional = provisionalStage1Entity(state, hhSpaceId, hhSubjectKey);
  const provisionalVacancyId = typeof provisional?.payload.vacancyId === "string" ? provisional.payload.vacancyId : null;
  return [
    ...terminalEntities,
    ...(uncertain && uncertainVacancyId && !terminalVacancyIds.has(uncertainVacancyId) ? [uncertain] : []),
    ...(provisional && provisionalVacancyId && !terminalVacancyIds.has(provisionalVacancyId) && provisionalVacancyId !== uncertainVacancyId ? [provisional] : []),
  ];
}

function provisionalStage1Entity(state: RuntimeState, hhSpaceId: string, hhSubjectKey: string): CandidateCrmEntityInput | null {
  const vacancy = state.currentVacancy;
  const stage1 = state.stage1;
  if (!vacancy || !stage1) return null;
  const stage1Event = [...state.events].reverse().find((event) => event.type === "AI_STAGE1_ACCEPTED" && event.payload.vacancyId === vacancy.vacancyId);
  const recordedAt = isoTimestamp(stage1Event?.occurredAt) ?? isoTimestamp(vacancy.observedAt) ?? state.sessionSnapshot?.createdAt ?? new Date(0).toISOString();
  const terminalKind = stage1.route === "ROUTE_BAD" ? "route_bad"
    : stage1.route === "ROUTE_MEH" && state.routeResponsePolicy === "respond_good_only" ? "route_meh_excluded"
      : "analysis_ready";
  const workflowSettled = ANALYSIS_SETTLED_TERMINAL_KINDS.has(terminalKind);
  return {
    entityKey: `${hhSpaceId}:vacancy_evaluation:${hhSubjectKey}:${vacancy.vacancyId}`,
    entityType: "vacancy_evaluation",
    accountSpaceId: hhSpaceId,
    observedAt: recordedAt,
    payload: {
      schemaVersion: 1,
      terminalRecordId: `stage1_${state.sessionId}_${vacancy.vacancyId}`,
      sessionId: state.sessionId,
      mode: state.mode,
      vacancyId: vacancy.vacancyId,
      terminalKind,
      reasonCode: terminalKind,
      recordedAt,
      evidenceRefs: stage1Event ? [`runtime_event:${stage1Event.eventId}`] : [],
      route: stage1.route,
      fitCapsule: stage1.fitCapsule ?? null,
      ...stage1Payload(stage1),
      directCompanyRepresentativeContacts: stage1.fitCapsule?.directCompanyRepresentativeContacts ?? null,
      vacancySnapshot: compactVacancySnapshot(vacancy),
      coverLetterText: boundedText(state.coverLetterText, 50_000),
      stage2PlanningText: boundedText(state.stage2PlanningText, 50_000),
      selectedResumeId: state.stage2SelectedResumeId ?? null,
      duplicateGroupId: null,
      duplicateRepresentativeVacancyId: null,
      vacancyFingerprint: vacancyFingerprintFromSnapshot(vacancy),
      candidateProfileId: state.sessionSnapshot?.candidateProfile?.candidateProfileId ?? null,
      contractRev: state.sessionSnapshot?.fitContract?.contractRev ?? null,
      candidateContextRevision: runtimeCandidateContextRevision(state),
      hhSubjectKey,
      analysisReusable: true,
      workflowSettled,
      everSettled: workflowSettled,
      settledAt: workflowSettled ? recordedAt : null,
      settledTerminalKind: workflowSettled ? terminalKind : null,
      settledReasonCode: workflowSettled ? terminalKind : null,
      settledRoute: workflowSettled ? stage1.route : null,
    },
  };
}

function unconfirmedSubmitEntity(state: RuntimeState, hhSpaceId: string, hhSubjectKey: string): CandidateCrmEntityInput | null {
  const unit = [...state.durableUnits].reverse().find((candidate) =>
    candidate.effect.type === "HH_EXECUTE_RESPONSE_FLOW"
      && (candidate.status === "persisted_before_effect" || candidate.status === "effect_in_flight" || candidate.status === "effect_failed" || candidate.status === "recovery_required"),
  );
  if (!unit) return null;
  const vacancyId = unit.vacancyId ?? state.currentVacancy?.vacancyId ?? state.queue[state.queueCursor]?.vacancyId;
  if (!vacancyId || vacancyId === "unknown_vacancy") return null;
  const vacancy = state.currentVacancy?.vacancyId === vacancyId ? state.currentVacancy : undefined;
  const queueVacancy = state.queue.find((candidate) => candidate.vacancyId === vacancyId);
  const recordedAt = isoTimestamp(unit.updatedAt) ?? state.sessionSnapshot?.createdAt ?? unit.createdAt;
  const evidenceRefs = [...new Set([...unit.evidenceRefs, `durable_unit:${unit.durableUnitId}`])];
  return {
    entityKey: `${hhSpaceId}:vacancy_evaluation:${hhSubjectKey}:${vacancyId}`,
    entityType: "vacancy_evaluation",
    accountSpaceId: hhSpaceId,
    observedAt: recordedAt,
    payload: {
      schemaVersion: 1,
      terminalRecordId: `reset_uncertain_${unit.durableUnitId}`,
      sessionId: state.sessionId,
      mode: state.mode,
      vacancyId,
      terminalKind: "local_error_after_submit",
      reasonCode: "session_reset_during_unconfirmed_submit",
      recordedAt,
      evidenceRefs,
      route: state.stage1?.route ?? null,
      fitCapsule: state.stage1?.fitCapsule ?? null,
      ...stage1Payload(state.stage1),
      directCompanyRepresentativeContacts: state.stage1?.fitCapsule?.directCompanyRepresentativeContacts ?? null,
      vacancySnapshot: compactVacancySnapshot(vacancy),
      coverLetterText: boundedText(state.coverLetterText, 50_000),
      stage2PlanningText: boundedText(state.stage2PlanningText, 50_000),
      selectedResumeId: state.stage2SelectedResumeId ?? null,
      duplicateGroupId: queueVacancy?.duplicateGroupId ?? null,
      duplicateRepresentativeVacancyId: queueVacancy?.duplicateRepresentativeVacancyId ?? null,
      vacancyFingerprint: vacancyFingerprintFromSnapshot(vacancy),
      candidateProfileId: state.sessionSnapshot?.candidateProfile?.candidateProfileId ?? null,
      contractRev: state.sessionSnapshot?.fitContract?.contractRev ?? null,
      candidateContextRevision: runtimeCandidateContextRevision(state),
      hhSubjectKey,
      analysisReusable: Boolean(state.stage1?.route),
      workflowSettled: false,
      everSettled: false,
      settledAt: null,
      settledTerminalKind: null,
      settledReasonCode: null,
      settledRoute: null,
      uncertaintyEffectType: unit.effect.type,
      uncertaintyDurableUnitStatus: unit.status,
    },
  };
}

export function processedVacancyIdsFromEntities(entities: readonly CandidateCrmEntityInput[], _hhSpaceId: string, hhSubjectKey: string | null, routeResponsePolicy?: RouteResponsePolicy, context?: CandidatePriorWorkContext): string[] {
  if (!validHhSubjectKey(hhSubjectKey)) return [];
  const ids = entities.flatMap((entity) => {
    const settledTerminalKind = String(entity.payload.settledTerminalKind ?? entity.payload.terminalKind);
    if (entity.entityType !== "vacancy_evaluation" || entity.payload.hhSubjectKey !== hhSubjectKey || (entity.payload.workflowSettled !== true && entity.payload.everSettled !== true && !SETTLED_TERMINAL_KINDS.has(settledTerminalKind))) return [];
    if (settledTerminalKind === "route_meh_excluded" && routeResponsePolicy === "respond_good_and_meh") return [];
    if (!analysisContextStillCurrent(entity, settledTerminalKind, context)) return [];
    const vacancyId = entity.payload.vacancyId;
    return typeof vacancyId === "string" && vacancyId.length > 0 && vacancyId.length <= 128 ? [vacancyId] : [];
  });
  return [...new Set(ids)].sort((left, right) => left.localeCompare(right, "en"));
}

export function priorVacancyWorkFromEntities(entities: readonly CandidateCrmEntityInput[], _hhSpaceId: string, hhSubjectKey: string | null, routeResponsePolicy?: RouteResponsePolicy, context?: CandidatePriorWorkContext): PriorVacancyWork[] {
  if (!validHhSubjectKey(hhSubjectKey)) return [];
  const newestFirst = entities
    .filter((entity) => entity.entityType === "vacancy_evaluation" && entity.payload.hhSubjectKey === hhSubjectKey)
    .sort((left, right) => priorWorkRank(right, routeResponsePolicy, context) - priorWorkRank(left, routeResponsePolicy, context)
      || effectiveTerminalPriority(right, routeResponsePolicy) - effectiveTerminalPriority(left, routeResponsePolicy)
      || evaluationTime(right) - evaluationTime(left)
      || left.entityKey.localeCompare(right.entityKey));
  const byVacancyId = new Map<string, PriorVacancyWork>();
  for (const entity of newestFirst) {
    const vacancyId = boundedText(entity.payload.vacancyId, 128);
    const recordedAt = isoTimestamp(entity.payload.recordedAt) ?? isoTimestamp(entity.payload.settledAt) ?? isoTimestamp(entity.observedAt);
    if (!vacancyId || !recordedAt || byVacancyId.has(vacancyId)) continue;
    const terminalKind = boundedText(entity.payload.settledTerminalKind, 160) ?? boundedText(entity.payload.terminalKind, 160);
    const reasonCode = boundedText(entity.payload.settledReasonCode, 160) ?? boundedText(entity.payload.reasonCode, 160);
    const disposition = priorWorkDisposition(entity, terminalKind, routeResponsePolicy, context);
    const artifacts = priorWorkArtifacts(entity.payload);
    const vacancyFingerprint = vacancyFingerprintFromPayload(entity.payload);
    const candidateProfileId = boundedText(entity.payload.candidateProfileId, 512) ?? undefined;
    const contractRev = positiveInteger(entity.payload.contractRev);
    byVacancyId.set(vacancyId, {
      schemaVersion: 1,
      vacancyId,
      ...(vacancyFingerprint ? { vacancyFingerprint } : {}),
      disposition,
      recordedAt,
      sourceEvaluationId: entity.entityKey,
      ...(terminalKind ? { terminalKind } : {}),
      ...(reasonCode ? { reasonCode } : {}),
      ...(candidateProfileId ? { candidateProfileId } : {}),
      ...(contractRev ? { contractRev } : {}),
      ...(artifacts ? { artifacts } : {}),
    });
  }
  return [...byVacancyId.values()].sort((left, right) => left.vacancyId.localeCompare(right.vacancyId, "en"));
}

export function mergeVacancyEvaluationDisposition(next: CandidateCrmEntityInput, previous: CandidateCrmEntityInput | undefined, routeResponsePolicy?: RouteResponsePolicy): CandidateCrmEntityInput {
  if (next.entityType !== "vacancy_evaluation" || !previous || previous.payload.hhSubjectKey !== next.payload.hhSubjectKey) return next;
  const previousKind = String(previous.payload.settledTerminalKind ?? previous.payload.terminalKind);
  const previousSettled = isSettledForPolicy(previous, previousKind, routeResponsePolicy);
  if (!previousSettled) return next;
  const nextKind = String(next.payload.settledTerminalKind ?? next.payload.terminalKind);
  const nextSettled = isSettledForPolicy(next, nextKind, routeResponsePolicy);
  const nextContextRevision = boundedText(next.payload.candidateContextRevision, 100);
  const previousContextRevision = boundedText(previous.payload.candidateContextRevision, 100);
  if (ANALYSIS_SETTLED_TERMINAL_KINDS.has(previousKind) && nextContextRevision && nextContextRevision !== previousContextRevision) {
    return {
      ...next,
      payload: {
        ...next.payload,
        evidenceRefs: [...new Set([...textArray(previous.payload.evidenceRefs, 512), ...textArray(next.payload.evidenceRefs, 512)])].slice(0, 200),
        vacancySnapshot: mergeBoundedRecord(previous.payload.vacancySnapshot, next.payload.vacancySnapshot),
        ...reusableMarketFields(previous.payload, next.payload),
        lastEncounteredAt: next.observedAt,
      },
    };
  }
  const nextWins = nextSettled && (terminalPriority(nextKind) > terminalPriority(previousKind)
    || (terminalPriority(nextKind) === terminalPriority(previousKind) && evaluationTime(next) >= evaluationTime(previous)));
  if (nextWins) {
    return {
      ...next,
      payload: {
        ...next.payload,
        evidenceRefs: [...new Set([...textArray(previous.payload.evidenceRefs, 512), ...textArray(next.payload.evidenceRefs, 512)])].slice(0, 200),
        vacancySnapshot: mergeBoundedRecord(previous.payload.vacancySnapshot, next.payload.vacancySnapshot),
        ...reusableMarketFields(previous.payload, next.payload),
        lastEncounteredAt: next.observedAt,
        workflowSettled: true,
        everSettled: true,
        settledAt: isoTimestamp(next.payload.settledAt) ?? isoTimestamp(next.payload.recordedAt) ?? next.observedAt,
        settledTerminalKind: nextKind,
        settledReasonCode: boundedText(next.payload.settledReasonCode, 160) ?? boundedText(next.payload.reasonCode, 160) ?? nextKind,
        settledRoute: route(next.payload.settledRoute) ?? route(next.payload.route),
      },
    };
  }
  const settledAt = isoTimestamp(previous.payload.settledAt) ?? isoTimestamp(previous.payload.recordedAt) ?? previous.observedAt;
  const settledTerminalKind = boundedText(previous.payload.settledTerminalKind, 160) ?? boundedText(previous.payload.terminalKind, 160) ?? "settled";
  const settledReasonCode = boundedText(previous.payload.settledReasonCode, 160) ?? boundedText(previous.payload.reasonCode, 160) ?? settledTerminalKind;
  const settledRoute = route(previous.payload.settledRoute) ?? route(previous.payload.route);
  const previousEvidenceRefs = textArray(previous.payload.evidenceRefs, 512);
  const nextEvidenceRefs = textArray(next.payload.evidenceRefs, 512);
  return {
    ...next,
    payload: {
      ...next.payload,
      terminalRecordId: previous.payload.terminalRecordId ?? next.payload.terminalRecordId,
      sessionId: previous.payload.sessionId ?? next.payload.sessionId,
      terminalKind: settledTerminalKind,
      reasonCode: settledReasonCode,
      route: settledRoute,
      recordedAt: settledAt,
      evidenceRefs: [...new Set([...previousEvidenceRefs, ...nextEvidenceRefs])].slice(0, 200),
      fitCapsule: previous.payload.fitCapsule ?? next.payload.fitCapsule,
      ...reusableMarketFields(previous.payload, next.payload),
      vacancySnapshot: mergeBoundedRecord(previous.payload.vacancySnapshot, next.payload.vacancySnapshot),
      coverLetterText: previous.payload.coverLetterText ?? next.payload.coverLetterText,
      stage2PlanningText: previous.payload.stage2PlanningText ?? next.payload.stage2PlanningText,
      selectedResumeId: previous.payload.selectedResumeId ?? next.payload.selectedResumeId,
      duplicateGroupId: previous.payload.duplicateGroupId ?? next.payload.duplicateGroupId,
      duplicateRepresentativeVacancyId: previous.payload.duplicateRepresentativeVacancyId ?? next.payload.duplicateRepresentativeVacancyId,
      candidateProfileId: previous.payload.candidateProfileId ?? next.payload.candidateProfileId,
      lastEncounteredAt: next.observedAt,
      workflowSettled: true,
      everSettled: true,
      settledAt,
      settledTerminalKind,
      settledReasonCode,
      settledRoute,
    },
  };
}

function bestPriorEvaluation(entities: readonly CandidateCrmEntityInput[], next: CandidateCrmEntityInput, routeResponsePolicy?: RouteResponsePolicy): CandidateCrmEntityInput | undefined {
  const candidates = entities.filter((entity) => entity.entityType === "vacancy_evaluation"
    && entity.payload.hhSubjectKey === next.payload.hhSubjectKey
    && entity.payload.vacancyId === next.payload.vacancyId);
  return candidates.sort((left, right) => {
    const priority = effectiveTerminalPriority(right, routeResponsePolicy) - effectiveTerminalPriority(left, routeResponsePolicy);
    return priority || evaluationTime(right) - evaluationTime(left) || left.entityKey.localeCompare(right.entityKey);
  })[0];
}

function isSettledForPolicy(entity: CandidateCrmEntityInput, terminalKind: string, routeResponsePolicy?: RouteResponsePolicy): boolean {
  if (terminalKind === "route_meh_excluded" && routeResponsePolicy === "respond_good_and_meh") return false;
  return entity.payload.workflowSettled === true
    || entity.payload.everSettled === true
    || SETTLED_TERMINAL_KINDS.has(terminalKind);
}

function effectiveTerminalPriority(entity: CandidateCrmEntityInput, routeResponsePolicy?: RouteResponsePolicy): number {
  const terminalKind = String(entity.payload.settledTerminalKind ?? entity.payload.terminalKind);
  return terminalKind === "route_meh_excluded" && routeResponsePolicy === "respond_good_and_meh" ? 0 : terminalPriority(terminalKind);
}

function terminalPriority(kind: string): number {
  if (kind === "sent_confirmed" || kind === "sent_confirmed_without_letter") return 4;
  if (kind === "already_applied") return 3;
  if (kind === "route_bad") return 2;
  if (kind === "route_meh_excluded") return 1;
  return 0;
}

function priorWorkRank(entity: CandidateCrmEntityInput, routeResponsePolicy?: RouteResponsePolicy, context?: CandidatePriorWorkContext): number {
  const terminalKind = boundedText(entity.payload.settledTerminalKind, 160) ?? boundedText(entity.payload.terminalKind, 160);
  const disposition = priorWorkDisposition(entity, terminalKind, routeResponsePolicy, context);
  return disposition === "completed" ? 5 : disposition === "mutation_uncertain" ? 4 : disposition === "manual_action" ? 3 : disposition === "reusable" ? 2 : 1;
}

function evaluationTime(entity: CandidateCrmEntityInput): number {
  return Date.parse(String(entity.payload.settledAt ?? entity.payload.recordedAt ?? entity.observedAt)) || 0;
}

function compactVacancySnapshot(value: RuntimeState["currentVacancy"]): Record<string, unknown> | null {
  if (!value) return null;
  return {
    vacancyId: value.vacancyId,
    sourceId: value.sourceId,
    url: value.url,
    title: value.title.slice(0, 2_000),
    company: value.company?.slice(0, 2_000),
    employerId: value.employerId,
    employerUrl: value.employerUrl,
    employerContacts: value.employerContacts?.slice(0, 20).map((contact) => ({
      name: contact.name?.slice(0, 1_000),
      email: contact.email?.slice(0, 1_000),
      phones: contact.phones.slice(0, 20).map((phone) => phone.slice(0, 128)),
    })),
    descriptionText: value.descriptionText.slice(0, 100_000),
    salary: value.salary?.slice(0, 1_000),
    experience: value.experience?.slice(0, 1_000),
    employment: value.employment?.slice(0, 1_000),
    hiringFormats: value.hiringFormats?.slice(0, 2_000),
    schedule: value.schedule?.slice(0, 1_000),
    workingHours: value.workingHours?.slice(0, 2_000),
    workFormat: value.workFormat?.slice(0, 1_000),
    location: value.location?.slice(0, 2_000),
    employerRating: value.employerRating?.slice(0, 200),
    employerReviewsCount: value.employerReviewsCount?.slice(0, 200),
    employerBadges: value.employerBadges?.slice(0, 50).map((badge) => badge.slice(0, 500)),
    observedAt: value.observedAt,
  };
}

function priorWorkDisposition(entity: CandidateCrmEntityInput, terminalKind: string | null, routeResponsePolicy?: RouteResponsePolicy, context?: CandidatePriorWorkContext): PriorVacancyWorkDisposition {
  const settled = entity.payload.workflowSettled === true
    || entity.payload.everSettled === true
    || SETTLED_TERMINAL_KINDS.has(String(terminalKind));
  if (terminalKind === "route_meh_excluded" && routeResponsePolicy === "respond_good_and_meh") return "reusable";
  if (!analysisContextStillCurrent(entity, terminalKind, context)) return "retryable";
  if (settled) return "completed";
  if (terminalKind === "letter_ready" || terminalKind === "analysis_ready") return "reusable";
  if (terminalKind === "local_error_after_submit") return "mutation_uncertain";
  if (terminalKind === "manually_sendable" || terminalKind === "impossible_to_send") return "manual_action";
  return "retryable";
}

function analysisContextStillCurrent(entity: CandidateCrmEntityInput, terminalKind: string | null, context?: CandidatePriorWorkContext): boolean {
  if (!context || !ANALYSIS_SETTLED_TERMINAL_KINDS.has(String(terminalKind))) return true;
  const storedRevision = boundedText(entity.payload.candidateContextRevision, 100);
  const storedContractRev = positiveInteger(entity.payload.contractRev) ?? null;
  if ("contractRev" in context && storedContractRev !== context.contractRev) return false;
  if (storedRevision) return storedRevision === context.candidateContextRevision;
  const storedProfileId = boundedText(entity.payload.candidateProfileId, 512);
  if (!context.candidateProfileId || storedProfileId !== context.candidateProfileId) return false;
  const evaluatedAt = evaluationTime(entity);
  return !context.candidateKnowledgeUpdatedAt || Date.parse(context.candidateKnowledgeUpdatedAt) <= evaluatedAt;
}

function priorWorkArtifacts(payload: Record<string, unknown>): PriorVacancyWork["artifacts"] | undefined {
  const artifact = {
    route: route(payload.route) ?? route(payload.settledRoute) ?? undefined,
    fitCapsule: fitCapsule(payload.fitCapsule),
    pay: sanitizeStage1PayBlock(payload.pay),
    facts: sanitizeStage1FactsBlock(payload.facts),
    fitDetail: sanitizeStage1FitDetailBlock(payload.fitDetail),
    fitContractDetail: sanitizeFitContractStage1Detail(payload.fitContractDetail),
    derivedRoute: sanitizeStage1Route(payload.derivedRoute),
    diagnostics: sanitizeStage1Diagnostics(payload.stage1Diagnostics),
    vacancyTextHash: boundedText(payload.vacancyTextHash, 128) ?? undefined,
    stage2PlanningText: boundedText(payload.stage2PlanningText, 50_000) ?? undefined,
    coverLetterText: boundedText(payload.coverLetterText, 50_000) ?? undefined,
    selectedResumeId: boundedText(payload.selectedResumeId, 512) ?? undefined,
  };
  return Object.values(artifact).some((value) => value !== undefined) ? artifact : undefined;
}

function stage1Payload(stage1: Stage1RouteFitCapsule | undefined): Record<string, unknown> {
  return {
    pay: stage1?.pay ?? null,
    facts: stage1?.facts ?? null,
    fitDetail: stage1?.fitDetail ?? null,
    fitContractDetail: stage1?.fitContractDetail ?? null,
    derivedRoute: stage1?.derivedRoute ?? null,
    stage1Diagnostics: stage1?.diagnostics ?? [],
    vacancyTextHash: stage1?.vacancyTextHash ?? null,
  };
}

function reusableMarketFields(previous: Record<string, unknown>, next: Record<string, unknown>): Record<string, unknown> {
  const previousHash = boundedText(previous.vacancyTextHash, 128);
  const nextHash = boundedText(next.vacancyTextHash, 128);
  if (!previousHash || previousHash !== nextHash) return {};
  return {
    vacancyTextHash: nextHash,
    pay: next.pay ?? previous.pay ?? null,
    facts: next.facts ?? previous.facts ?? null,
  };
}

function fitCapsule(value: unknown): FitCapsule | undefined {
  const input = record(value);
  if (!input) return undefined;
  const routeLabel = input.routeLabel === "вакансия хорошая" || input.routeLabel === "вакансия средненькая" || input.routeLabel === "вакансия плохая" ? input.routeLabel : undefined;
  const capsule: FitCapsule = {
    ...(routeLabel ? { routeLabel } : {}),
    ...(boundedText(input.role, 10_000) ? { role: boundedText(input.role, 10_000)! } : {}),
    ...(boundedText(input.match, 10_000) ? { match: boundedText(input.match, 10_000)! } : {}),
    ...(boundedText(input.mismatch, 10_000) ? { mismatch: boundedText(input.mismatch, 10_000)! } : {}),
    ...(boundedText(input.salary, 1_000) ? { salary: boundedText(input.salary, 1_000)! } : {}),
    ...(boundedText(input.directCompanyRepresentativeContacts, 10_000) ? { directCompanyRepresentativeContacts: boundedText(input.directCompanyRepresentativeContacts, 10_000)! } : {}),
    ...(boundedText(input.diagnostic, 10_000) ? { diagnostic: boundedText(input.diagnostic, 10_000)! } : {}),
  };
  return Object.keys(capsule).length ? capsule : undefined;
}

function vacancyFingerprintFromPayload(payload: Record<string, unknown>): string | null {
  return boundedText(payload.vacancyFingerprint, 4_096) ?? vacancyFingerprintFromSnapshot(payload.vacancySnapshot);
}

function vacancyFingerprintFromSnapshot(value: unknown): string | null {
  const snapshot = record(value);
  if (!snapshot) return null;
  return hhVacancySimilarityFingerprint({
    title: boundedText(snapshot.title, 2_000),
    company: boundedText(snapshot.company, 2_000),
    employerId: boundedText(snapshot.employerId, 512),
    employerUrl: boundedText(snapshot.employerUrl, 2_000),
    address: boundedText(snapshot.location, 2_000),
  });
}

function mergeBoundedRecord(previous: unknown, next: unknown): Record<string, unknown> | null {
  const left = record(previous);
  const right = record(next);
  if (!left && !right) return null;
  const result: Record<string, unknown> = { ...(left ?? {}) };
  for (const [key, value] of Object.entries(right ?? {})) if (value !== null && value !== undefined && value !== "") result[key] = value;
  return result;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function textArray(value: unknown, maxLength: number): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length > 0 && item.length <= maxLength) : [];
}

function boundedText(value: unknown, maxLength: number): string | null {
  return typeof value === "string" && value.trim() && value.length <= maxLength ? value.trim() : null;
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function isoTimestamp(value: unknown): string | null {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) return null;
  return new Date(Date.parse(value)).toISOString();
}

function validHhSubjectKey(value: unknown): value is string {
  return typeof value === "string" && /^hh_subject_v2_[a-f0-9]{64}$/u.test(value);
}

function route(value: unknown): "ROUTE_GOOD" | "ROUTE_MEH" | "ROUTE_BAD" | null {
  return value === "ROUTE_GOOD" || value === "ROUTE_MEH" || value === "ROUTE_BAD" ? value : null;
}
