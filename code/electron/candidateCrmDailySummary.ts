import { createHash } from "node:crypto";
import type { CandidateCrmAutopilotAgenda, CandidateCrmSituationSummary, CandidateCrmSnapshot } from "../src/domain/candidate-crm/CandidateCrmSnapshot";
import type { CandidateCrmSituationPacketV1, CandidateCrmSummaryWorkItem } from "../src/domain/candidate-crm/CandidateCrmSituationPacket";
import type { DeepSeekSettings } from "../src/domain/settings/DeepSeekSettings";
import { parseCandidateCrmDailyDigest } from "../src/prompts/parsers/candidateCrmDailyDigestParser";
import { renderCandidateCrmDailyDigestPrompt } from "../src/prompts/renderCandidateCrmPrompt";
import type { BrowserHost } from "./browserHost";
import { runCandidateCrmAi, type CandidateCrmAiResult } from "./candidateCrmAi";
import type { CandidateCrmEntityInput } from "./candidateCrmStore";
import { ensureCandidateCrmSourceTruth } from "../src/domain/candidate-crm/projectCandidateCrmSituationSummary";
import { assertCandidateCrmPromptSafe } from "./candidateCrmPromptSafety";
import { candidateCrmAutopilotOwnsAction } from "../src/domain/candidate-crm/projectCandidateCrmAutopilotAgenda";
import { sortCandidateCrmActions } from "../src/domain/candidate-crm/projectCandidateCrm";

const SUBJECT_KEY = /^hh_subject_v2_[a-f0-9]{64}$/u;
const SUMMARY_ENTITY_KEY = "global:crm_summary:daily";
const SUMMARY_FAILURE_ENTITY_KEY = "global:crm_summary:daily_failure";

export type CandidateCrmDailySummaryFailure = {
  inputHash: string;
  reason: "invalid_response";
  failedAt: string;
};

export function buildCandidateCrmSituationPacket(
  crm: CandidateCrmSnapshot,
  agenda: CandidateCrmAutopilotAgenda,
  hhSubjectKeys: readonly string[],
  autopilotActive: boolean,
): CandidateCrmSituationPacketV1 {
  const scopeHash = sha256([...new Set(hhSubjectKeys.filter((value) => SUBJECT_KEY.test(value)))].sort());
  const actions = sortCandidateCrmActions(
    crm.actions.filter((action) => !candidateCrmAutopilotOwnsAction(agenda, action, autopilotActive)),
    crm.generatedAt,
  ).slice(0, 50);
  const actionOrder = new Map(actions.map((action, index) => [action.opportunityId, index]));
  const withoutHash: Omit<CandidateCrmSituationPacketV1, "inputHash"> = {
    schemaVersion: 1,
    analysisKind: "crm_daily_digest",
    scopeHash,
    freshness: crm.freshness,
    sourceCompleteness: crm.sourceCompleteness,
    sourceErrors: sorted(crm.sourceErrors).slice(0, 20).map((value) => value.slice(0, 500)),
    totals: { ...crm.totals },
    actions: actions
      .map((action) => ({ ...action, evidenceRefs: sorted(action.evidenceRefs).slice(0, 25) })),
    opportunities: [...crm.opportunities]
      .sort((left, right) => opportunityPriority(left, actionOrder) - opportunityPriority(right, actionOrder)
        || milliseconds(right.lastActivityAt) - milliseconds(left.lastActivityAt)
        || left.opportunityId.localeCompare(right.opportunityId))
      .slice(0, 50)
      .map((opportunity) => ({
        opportunityId: opportunity.opportunityId,
        vacancyId: opportunity.vacancyId,
        vacancyTitle: bounded(opportunity.vacancyTitle, 500),
        employerId: opportunity.employerId,
        employerName: bounded(opportunity.employerName, 500),
        hiringStage: opportunity.hiringStage,
        waitingParty: opportunity.waitingParty,
        requiredActionKind: opportunity.requiredAction.kind,
        companyInterest: opportunity.companyInterest,
        isTerminal: opportunity.isTerminal,
        lastActivityAt: opportunity.lastActivityAt,
        engagement: opportunity.engagement,
        latestMessage: boundedLatestMessage(crm.conversations.find((conversation) => conversation.opportunityId === opportunity.opportunityId)?.latestMessage ?? null),
        evidenceRefs: sorted(opportunity.evidenceRefs).slice(0, 25),
      })),
    companies: [...crm.companies]
      .sort((left, right) => Number(right.openActionCount > 0) - Number(left.openActionCount > 0)
        || right.resumeViews14d - left.resumeViews14d
        || milliseconds(right.lastActivityAt) - milliseconds(left.lastActivityAt)
        || left.companyId.localeCompare(right.companyId))
      .slice(0, 25)
      .map((company) => ({
        companyId: company.companyId,
        employerId: company.employerId,
        employerName: bounded(company.employerName, 500),
        companyInterest: company.companyInterest,
        opportunityCount: company.opportunityCount,
        activeOpportunityCount: company.activeOpportunityCount,
        evaluatedVacancyCount: company.evaluatedVacancyCount,
        resumeViews14d: company.resumeViews14d,
        distinctViewDays14d: company.distinctViewDays14d,
        humanRecruiterMessages: company.humanRecruiterMessages,
        openActionCount: company.openActionCount,
        lastActivityAt: company.lastActivityAt,
        evidenceRefs: sorted(company.evidenceRefs).slice(0, 25),
      })),
    autopilot: {
      paused: agenda.paused,
      pausedReason: agenda.pausedReason,
      current: agenda.current ? workItem(agenda.current) : null,
      next: [...agenda.next].sort(byWorkItemId).slice(0, 25).map(workItem),
      needsHelp: [...agenda.needsHelp].sort(byWorkItemId).slice(0, 25).map(workItem),
    },
  };
  return { ...withoutHash, inputHash: sha256(withoutHash) };
}

export function candidateCrmDailySummaryTaskId(packet: CandidateCrmSituationPacketV1): string {
  return `crm_daily_digest_${packet.inputHash.slice(-24)}`;
}

export async function runCandidateCrmDailySummaryAi(
  browser: BrowserHost,
  packet: CandidateCrmSituationPacketV1,
  settings: DeepSeekSettings,
  controlEpoch: number,
  shouldContinue: () => boolean,
): Promise<{ summary: CandidateCrmSituationSummary; promptHash: string; ai: CandidateCrmAiResult }> {
  assertCandidateCrmPromptSafe(packet);
  const prompt = await renderCandidateCrmDailyDigestPrompt(packet);
  if (prompt.disabledReason) throw new Error("candidate_crm_daily_digest_prompt_disabled");
  const taskId = candidateCrmDailySummaryTaskId(packet);
  const ai = await runCandidateCrmAi(browser, taskId, "candidate_crm_daily_digest", prompt.text, prompt.promptHash, settings, controlEpoch, shouldContinue);
  if (!shouldContinue()) throw new Error("page_agent_pause_session");
  const parsed = parseCandidateCrmDailyDigest(ai.text, packet.inputHash, new Set(packet.actions.map((action) => action.actionId)), candidateCrmSituationPacketEvidenceRefs(packet));
  const summary = ensureCandidateCrmSourceTruth(bindDeterministicAttention(parsed, packet), packet.sourceCompleteness);
  return { summary, promptHash: prompt.promptHash, ai };
}

export function candidateCrmDailySummaryFailureEntity(inputHash: string, reason: "invalid_response", failedAt = new Date().toISOString()): CandidateCrmEntityInput {
  return {
    entityKey: SUMMARY_FAILURE_ENTITY_KEY,
    entityType: "crm_summary",
    accountSpaceId: "global",
    observedAt: failedAt,
    payload: {
      schemaVersion: 1,
      analysisKind: "crm_daily_digest",
      status: "failed",
      inputHash,
      reason,
      failedAt,
    },
  };
}

export function candidateCrmDailySummaryFailureFromCache(entities: readonly CandidateCrmEntityInput[], packet: CandidateCrmSituationPacketV1): CandidateCrmDailySummaryFailure | null {
  const entity = entities.find((candidate) => candidate.entityType === "crm_summary" && candidate.entityKey === SUMMARY_FAILURE_ENTITY_KEY);
  if (!entity
    || entity.payload.schemaVersion !== 1
    || entity.payload.analysisKind !== "crm_daily_digest"
    || entity.payload.status !== "failed"
    || entity.payload.inputHash !== packet.inputHash
    || entity.payload.reason !== "invalid_response"
    || typeof entity.payload.failedAt !== "string"
    || !Number.isFinite(Date.parse(entity.payload.failedAt))) return null;
  return { inputHash: packet.inputHash, reason: "invalid_response", failedAt: entity.payload.failedAt };
}

export function candidateCrmDailySummaryCacheEntity(summary: CandidateCrmSituationSummary, promptHash: string, ai?: CandidateCrmAiResult): CandidateCrmEntityInput {
  return {
    entityKey: SUMMARY_ENTITY_KEY,
    entityType: "crm_summary",
    accountSpaceId: "global",
    observedAt: summary.generatedAt,
    payload: {
      schemaVersion: 1,
      analysisKind: "crm_daily_digest",
      inputHash: summary.inputHash,
      generatedAt: summary.generatedAt,
      promptHash,
      ...(ai ? { aiInputHash: ai.aiInputHash, answerHash: ai.answerHash, deepSeekSpaceId: ai.deepSeekSpaceId } : {}),
      headline: summary.headline,
      brief: summary.brief,
      priorityActionIds: summary.priorityActionIds,
      risks: summary.risks,
      evidenceRefs: summary.evidenceRefs,
    },
  };
}

export function candidateCrmDailySummaryFromCache(entities: readonly CandidateCrmEntityInput[], packet: CandidateCrmSituationPacketV1): CandidateCrmSituationSummary | null {
  const entity = entities.find((candidate) => candidate.entityType === "crm_summary" && candidate.entityKey === SUMMARY_ENTITY_KEY);
  if (!entity || entity.payload.inputHash !== packet.inputHash || typeof entity.payload.generatedAt !== "string" || !Number.isFinite(Date.parse(entity.payload.generatedAt))) return null;
  try {
    return ensureCandidateCrmSourceTruth(bindDeterministicAttention(parseCandidateCrmDailyDigest(JSON.stringify({
      schemaVersion: entity.payload.schemaVersion,
      analysisKind: entity.payload.analysisKind,
      inputHash: entity.payload.inputHash,
      headline: entity.payload.headline,
      brief: entity.payload.brief,
      priorityActionIds: entity.payload.priorityActionIds,
      risks: entity.payload.risks,
      evidenceRefs: entity.payload.evidenceRefs,
    }), packet.inputHash, new Set(packet.actions.map((action) => action.actionId)), candidateCrmSituationPacketEvidenceRefs(packet), entity.payload.generatedAt), packet), packet.sourceCompleteness);
  } catch {
    return null;
  }
}

export function candidateCrmSituationPacketEvidenceRefs(packet: CandidateCrmSituationPacketV1): Set<string> {
  return new Set([
    ...packet.actions.flatMap((item) => item.evidenceRefs),
    ...packet.opportunities.flatMap((item) => item.evidenceRefs),
    ...packet.companies.flatMap((item) => item.evidenceRefs),
    ...(packet.autopilot.current?.evidenceRefs ?? []),
    ...packet.autopilot.next.flatMap((item) => item.evidenceRefs),
    ...packet.autopilot.needsHelp.flatMap((item) => item.evidenceRefs),
  ]);
}

function workItem(item: CandidateCrmAutopilotAgenda["next"][number]): CandidateCrmSummaryWorkItem {
  return {
    workItemId: item.workItemId,
    kind: item.kind,
    opportunityId: item.opportunityId,
    title: item.title.slice(0, 500),
    detail: item.detail.slice(0, 1_000),
    state: item.state,
    step: item.step.slice(0, 300),
    errorCode: item.errorCode,
    userAction: item.userAction,
    evidenceRefs: sorted(item.evidenceRefs).slice(0, 25),
  };
}

function byWorkItemId(left: CandidateCrmAutopilotAgenda["next"][number], right: CandidateCrmAutopilotAgenda["next"][number]): number { return left.workItemId.localeCompare(right.workItemId); }
function opportunityPriority(opportunity: CandidateCrmSnapshot["opportunities"][number], actionOrder: ReadonlyMap<string, number>): number { return actionOrder.get(opportunity.opportunityId) ?? 1_000 + (opportunity.isTerminal ? 100 : 0); }
function boundedLatestMessage(message: CandidateCrmSnapshot["conversations"][number]["latestMessage"]): CandidateCrmSnapshot["conversations"][number]["latestMessage"] { return message ? { ...message, text: message.text.slice(0, 1_000) } : null; }
function milliseconds(value: string | null): number { const result = Date.parse(value ?? ""); return Number.isFinite(result) ? result : 0; }
function sha256(value: unknown): `sha256:${string}` { return `sha256:${createHash("sha256").update(canonicalJson(value)).digest("hex")}`; }
function canonicalJson(value: unknown): string { if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`; if (value && typeof value === "object") { const object = value as Record<string, unknown>; return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`).join(",")}}`; } return JSON.stringify(value) ?? "null"; }
function sorted(values: readonly string[]): string[] { return [...new Set(values)].sort(); }
function bounded(value: string | null, maxLength: number): string | null { return value ? value.slice(0, maxLength) : null; }

function bindDeterministicAttention(summary: CandidateCrmSituationSummary, packet: CandidateCrmSituationPacketV1): CandidateCrmSituationSummary {
  const priorityActions = packet.actions.slice(0, 5);
  const needsHelpCount = packet.autopilot.needsHelp.length;
  if (!priorityActions.length && !needsHelpCount) return summary;
  const deterministicLines = [
    ...(needsHelpCount ? [`Автопилоту нужна ваша помощь: ${needsHelpCount}.`] : []),
    ...(priorityActions.length ? [`От вас требуется ${actionCountText(packet.actions.length)}.`] : []),
  ];
  const allClear = /(?:(?:срочн\p{L}*|важн\p{L}*)\s+действ\p{L}*\s+(?:сейчас\s+)?нет|ничего\s+не\s+требуется|поиск\s+под\s+контрол|no\s+(?:urgent\s+)?actions?\s+(?:are\s+)?required|all\s+clear)/iu;
  return {
    ...summary,
    headline: needsHelpCount
      ? `Нужна ваша помощь: ${needsHelpCount}`
      : `От вас требуется ${actionCountText(packet.actions.length)}`,
    brief: [...deterministicLines, ...summary.brief.filter((line) => !allClear.test(line))].slice(0, 4),
    priorityActionIds: priorityActions.map((action) => action.actionId),
    evidenceRefs: [...new Set([...priorityActions.flatMap((action) => action.evidenceRefs), ...summary.evidenceRefs])].slice(0, 20),
  };
}

function actionCountText(value: number): string {
  const remainder100 = Math.abs(value) % 100;
  const remainder10 = remainder100 % 10;
  const noun = remainder100 >= 11 && remainder100 <= 14 ? "действий" : remainder10 === 1 ? "действие" : remainder10 >= 2 && remainder10 <= 4 ? "действия" : "действий";
  return `${value} ${noun}`;
}
