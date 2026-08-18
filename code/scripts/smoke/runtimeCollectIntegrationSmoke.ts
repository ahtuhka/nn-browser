import { buildRuntimeTruthProjection } from "../../src/runtime/truth/buildRuntimeTruthProjection";
import { buildJournalProjection } from "../../src/runtime/journal/buildJournalProjection";
import { createInitialRuntimeState } from "../../src/runtime/state/RuntimeState";
import { startOrResume } from "../../src/runtime/commands/startOrResume";
import { createMemoryRuntimeSessionStore } from "../../src/runtime/storage/RuntimeSessionStore";
import { runDurableLoop } from "../../src/runtime/workflow/runDurableLoop";
import { createFakeAiProviderPort } from "../../src/testing/fakes/fakeAiProviderPort";
import { createFakeHhPort } from "../../src/testing/fakes/fakeHhPort";
import { setCapabilityFlag } from "../../src/runtime/capability/capabilityFlags";

const at = "2026-01-01T00:00:00.000Z";
const sessionId = "session_runtime_collect_v1";
const initial = createInitialRuntimeState(sessionId, at);
const collectReleaseFlags = setCapabilityFlag(initial.releaseCapabilityFlags, "cap.collect.enabled", true, "ready_for_collect", at, ["smoke:runtime_collect_integration"]);
const started = startOrResume({ ...initial, releaseCapabilityFlags: collectReleaseFlags, capabilityFlags: collectReleaseFlags }, { commandId: "start_or_resume", commandInstanceId: "cmd_runtime_collect_v1", sessionId, issuedAt: at, payload: { mode: "collect", externalAiConsentAccepted: false, candidateProfileContextAccepted: false, finalSelectedSettingsPreviewAccepted: true } });
const state = await runDurableLoop(started, { hh: createFakeHhPort(), ai: createFakeAiProviderPort() }, createMemoryRuntimeSessionStore(), 10);
const truth = buildRuntimeTruthProjection(state, at);
const journal = buildJournalProjection(state);
const events = state.events.map((event) => event.type);
const excludedStates = state.queueFreeze?.excludedCandidates.map((candidate) => candidate.actionState) ?? [];
const report = { sessionState: state.sessionState, events, queue: state.queue.length, terminalVacancies: state.hhVacancyTerminals.length, excludedStates, resultRows: truth.resultRows.length, journal: journal.map((row) => row.title), aiUsed: events.some((event) => event.startsWith("AI_")), vacancyScraped: events.includes("VACANCY_OBSERVATION_READY"), responseMutation: events.some((event) => event.includes("ResponseAttempt")) };

console.log(JSON.stringify(report, null, 2));
if (report.sessionState !== "done" || report.queue !== 1 || report.terminalVacancies !== 1 || !report.excludedStates.includes("already_applied") || !report.excludedStates.includes("chat_or_contacts_only") || report.resultRows !== 1 || !report.journal.includes("Очередь заморожена") || report.aiUsed || !report.vacancyScraped || report.responseMutation) process.exitCode = 1;
if (!events.includes("QUEUE_FREEZE_COMPLETED")) process.exitCode = 1;
