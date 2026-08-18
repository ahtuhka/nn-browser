import type { VacancySnapshot } from "../../domain/vacancy/VacancySnapshot";

export function formatVacancyForAiPrompt(currentVacancy?: VacancySnapshot): string {
  if (!currentVacancy) return "unknown";
  return [
    `title: ${currentVacancy.title}`,
    `company: ${currentVacancy.company ?? "unknown"}`,
    currentVacancy.salary && `salary: ${currentVacancy.salary}`,
    currentVacancy.experience && `experience: ${currentVacancy.experience}`,
    currentVacancy.employment && `employment: ${currentVacancy.employment}`,
    currentVacancy.hiringFormats && `hiring_formats: ${currentVacancy.hiringFormats}`,
    currentVacancy.schedule && `schedule: ${currentVacancy.schedule}`,
    currentVacancy.workingHours && `working_hours: ${currentVacancy.workingHours}`,
    currentVacancy.workFormat && `work_format: ${currentVacancy.workFormat}`,
    currentVacancy.location && `location: ${currentVacancy.location}`,
    `description:\n${currentVacancy.descriptionText}`,
  ].filter(Boolean).join("\n");
}
