export type VacancyEmployerContact = {
  name?: string;
  email?: string;
  phones: string[];
};

export type VacancySnapshot = {
  vacancyId: string;
  sourceId: string;
  url: string;
  title: string;
  company?: string;
  employerId?: string;
  employerUrl?: string;
  employerContacts?: VacancyEmployerContact[];
  descriptionText: string;
  salary?: string;
  experience?: string;
  employment?: string;
  hiringFormats?: string;
  schedule?: string;
  workingHours?: string;
  workFormat?: string;
  location?: string;
  employerRating?: string;
  employerReviewsCount?: string;
  employerBadges?: string[];
  observedAt: string;
};
