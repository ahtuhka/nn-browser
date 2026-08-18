import { acceptHhVacancyObservation } from "../../src/runtime/hh-vacancy-processing/acceptHhVacancyObservation";
import { buildHhVacancyTerminalRecord, markHhVacancyTerminal } from "../../src/runtime/hh-vacancy-processing/markHhVacancyTerminal";
import { selectNextHhVacancyAfterTerminal } from "../../src/runtime/hh-vacancy-processing/selectNextHhVacancyAfterTerminal";
import type { HhVacancyObservation } from "../../src/adapters/hh/contracts/hhObservations";
import type { VacancyRef } from "../../src/domain/vacancy/VacancyRef";

function fail(message: string): never { throw new Error(message); }
function observation(input: Partial<HhVacancyObservation>): HhVacancyObservation {
  return { observationName: "ordinary_response_path_present", responseAvailable: true, ordinaryResponsePath: { present: true, dataQa: "vacancy-response-link-top", href: "https://hh.ru/applicant/vacancy_response?vacancyId=1001", textMatches: true, vacancyIdMatches: true, scopedToMainActionZone: true }, hasNativeTest: false, pageSurface: "ordinary_vacancy", responseState: "ordinary_response_path_present", queueAdmission: "ai_route_eligible", terminalReason: null, diagnostics: [], vacancy: { vacancyId: "1001", sourceId: "source", url: "https://hh.ru/vacancy/1001", title: "Vacancy", descriptionText: "Read-only scrape", observedAt: "2026-01-01T00:00:00.000Z" }, ...input };
}

const ready = acceptHhVacancyObservation(observation({}));
const terminal = acceptHhVacancyObservation(observation({ observationName: "already_applied", responseState: "already_applied", queueAdmission: "terminal_before_ai", terminalReason: "already_applied" }));
if (ready.kind !== "ai_ready") fail("ordinary vacancy not AI-ready after observation");
if (terminal.kind !== "terminal" || terminal.terminalKind !== "already_applied") fail("terminal vacancy not preserved before AI");

const queue: VacancyRef[] = [
  { vacancyId: "1001", sourceId: "source", sourceAttributionKey: "s1", url: "https://hh.ru/vacancy/1001" },
  { vacancyId: "1002", sourceId: "source", sourceAttributionKey: "s1", url: "https://hh.ru/vacancy/1002" },
];
const record = buildHhVacancyTerminalRecord({ sessionId: "s", vacancyId: "1001", terminalKind: "letter_ready", reasonCode: "letter_ready", recordedAt: "2026-01-01T00:00:00.000Z", evidenceRefs: ["VACANCY_OBSERVATION_READY"] });
const records = markHhVacancyTerminal([], record);
if (selectNextHhVacancyAfterTerminal(queue, [], "1001") !== null) fail("next vacancy selected before current terminal");
if (selectNextHhVacancyAfterTerminal(queue, records, "1001")?.vacancy.vacancyId !== "1002") fail("next vacancy not selected after terminal");
if (markHhVacancyTerminal(records, record).length !== 1) fail("terminal record duplicate drift");

console.log(JSON.stringify({ smoke: "hh_vacancy_processing", firstTerminal: records[0].terminalKind, nextVacancy: "1002" }, null, 2));
