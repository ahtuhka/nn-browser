import { classifyHhVacancyObservation } from "../../src/adapters/hh/vacancy";

const ordinary = classifyHhVacancyObservation({ observationName: "ordinary_response_path_present", pageSurface: "ordinary_vacancy", vacancyId: "900" });
const already = classifyHhVacancyObservation({ observationName: "already_applied", pageSurface: "already_applied_or_chat", vacancyId: "901" });
const unknown = classifyHhVacancyObservation({ observationName: "unknown_response_surface", pageSurface: "unknown_response_surface", vacancyId: "" });

const report = { ordinary, already, unknown };
console.log(JSON.stringify(report, null, 2));
if (
  ordinary.queueAdmission !== "ai_route_eligible" ||
  ordinary.terminalReason !== null ||
  already.queueAdmission !== "terminal_before_ai" ||
  already.terminalReason !== "already_applied" ||
  unknown.queueAdmission !== "terminal_before_ai" ||
  !unknown.diagnostics.includes("vacancy_identity_unresolved")
) process.exitCode = 1;
