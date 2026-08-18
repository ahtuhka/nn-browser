export type PlannedHhResponseAction = {
  actionId: string;
  type: "planned_hh_response_action";
  vacancyId: string;
  coverLetterText: string;
  createdAt: string;
  submitAllowed: boolean;
  selectedResumeId?: string;
  duplicateGroupId?: string;
  duplicateRepresentativeVacancyId?: string;
};
