import { createInitialRuntimeState } from "../../src/runtime/state/RuntimeState";
import { assertAiAllowedForHhVacancy } from "../../src/runtime/hh-ai-handoff/assertAiAllowedForHhVacancy";
import { classifyAiRouteTerminalOutcome } from "../../src/runtime/hh-ai-handoff/classifyAiRouteTerminalOutcome";
import { validateHhAiStageResult } from "../../src/runtime/hh-ai-stages/validateHhAiStageResult";

function fail(message: string): never { throw new Error(message); }

const base = createInitialRuntimeState("ai_gate", "2026-01-01T00:00:00.000Z");
if (assertAiAllowedForHhVacancy(base).reasonCode !== "queue_freeze_not_completed") fail("AI allowed before queue freeze");
const vacancy = { vacancyId: "1001", sourceId: "s", url: "https://hh.ru/vacancy/1001", title: "Vacancy", descriptionText: "Read-only scrape", observedAt: "t" };
const event = (type: string, payload: Record<string, unknown>) => ({ eventId: type, eventSeq: 1, sessionId: base.sessionId, correlationId: base.correlationId, type, occurredAt: "t", payload });
const readyForConsentChecks = {
  ...base,
  mode: "collect_plus_process" as const,
  queueFreeze: { queueFreezeId: "q", frozenAt: "t", sourceBatchId: null, frozen: true as const, queue: [], excludedCandidates: [], sourceStats: [], sourceAttributionRefsByVacancyId: [], duplicateGroups: [] },
  activeVacancyUnit: { vacancyId: vacancy.vacancyId, queueCursor: 0, startedAt: "t" },
  currentVacancy: vacancy,
  vacancyUnitState: "queued_for_ai" as const,
  events: [
    event("QUEUE_FREEZE_COMPLETED", {}),
    event("VACANCY_UNIT_STARTED", { vacancyId: vacancy.vacancyId }),
    event("VACANCY_OBSERVATION_READY", { vacancy }),
  ],
};
if (assertAiAllowedForHhVacancy({ ...readyForConsentChecks, externalAiConsentAccepted: false, candidateProfileContextAccepted: true }).reasonCode !== "external_ai_consent_missing") fail("AI allowed without external consent");
if (assertAiAllowedForHhVacancy({ ...readyForConsentChecks, externalAiConsentAccepted: true, candidateProfileContextAccepted: false }).reasonCode !== "candidate_profile_context_missing") fail("AI allowed without candidate profile context");
const allowed = { ...readyForConsentChecks, externalAiConsentAccepted: true, candidateProfileContextAccepted: true };
if (assertAiAllowedForHhVacancy(allowed).decision !== "allow") fail("AI gate denied after freeze and vacancy observation");
const meh = classifyAiRouteTerminalOutcome({ route: "ROUTE_MEH" }, "respond_good_only");
if (meh.action !== "terminal" || meh.terminalKind !== "route_meh_excluded") fail("MEH policy drift");
if (validateHhAiStageResult("route", "ROUTE_GOOD\nROUTE_BAD").accepted) fail("invalid route accepted");
if (!validateHhAiStageResult("final_letter_validation", "COVER_LETTER_START\nHi\nCOVER_LETTER_FINISH").accepted) fail("final letter rejected");

console.log(JSON.stringify({ smoke: "hh_ai_handoff_stages", aiGate: "allow_after_required_events" }, null, 2));
