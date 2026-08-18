export type VacancyRef = {
  vacancyId: string;
  sourceId: string;
  sourceAttributionKey: string;
  url: string;
  title?: string;
  company?: string;
  employerId?: string;
  employerUrl?: string;
  duplicatePolicyRole?: "representative" | "shared_letter_member";
  duplicateGroupId?: string;
  duplicateRepresentativeVacancyId?: string;
};
