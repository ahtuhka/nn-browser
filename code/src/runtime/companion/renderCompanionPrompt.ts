import { exportBriefJournal, project, type RuntimeEvent, type Tone } from "../../../../interface/external-surfaces/journal-surface-v2/journal-model";
import { renderAuthorApprovedPrompt, type PromptRenderResult } from "../../prompts/renderPrompt";
import type { JournalProjectionRecord } from "../journal/JournalProjectionRecord";
import type { RuntimeState } from "../state/RuntimeState";
import { buildRuntimeTruthProjection } from "../truth/buildRuntimeTruthProjection";
import { buildCompanionContextSnippet } from "./buildCompanionContextSnippet";

export async function renderCompanionFinalSessionReportPrompt(state: RuntimeState, createdAt = new Date().toISOString()): Promise<PromptRenderResult> {
  const truth = buildRuntimeTruthProjection(state, createdAt);
  const context = buildCompanionContextSnippet(truth, createdAt);
  return renderAuthorApprovedPrompt("companion.final_session_report", {
    companion_context_snippet: JSON.stringify(context.structuredDigestJson, null, 2),
    session_journal: buildBriefSessionJournalPromptText(truth.journalEvents),
  });
}

function buildBriefSessionJournalPromptText(records: readonly JournalProjectionRecord[]): string {
  const events = records.map(toJournalSurfaceEvent);
  return exportBriefJournal(project(events).entries) || "Краткий журнал сессии пуст.";
}

function toJournalSurfaceEvent(record: JournalProjectionRecord): RuntimeEvent {
  return {
    at: record.createdAt,
    company: record.company,
    detail: record.message,
    id: record.journalId,
    kind: record.kind ?? record.title,
    outcome: record.outcome,
    params: record.params,
    reasonCode: record.reasonCode,
    route: journalRoute(record.route),
    scope: record.scope ?? "session",
    stage: record.stage,
    terminalKind: record.terminalKind,
    title: record.title,
    tone: journalTone(record.level),
    url: record.url,
    vacancyId: record.vacancyId,
    vacancyTitle: record.vacancyTitle,
  };
}

function journalTone(level: JournalProjectionRecord["level"]): Tone {
  if (level === "error") return "danger";
  if (level === "warning") return "warning";
  return "info";
}

function journalRoute(route: string | undefined): RuntimeEvent["route"] | undefined {
  if (route === "GOOD" || route === "MEH" || route === "BAD" || route === "NOT_EVALUATED") return route;
  return undefined;
}
