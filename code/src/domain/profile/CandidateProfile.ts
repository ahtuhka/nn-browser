export type CandidateProfile = {
  candidateProfileId: string;
  searchStrategy: string;
  marketOffer: string;
  desiredPrice: string;
  stopFactors: string;
  contacts: string;
  coverLetterStylePreferences: string | null;
  updatedAt: string;
};

export type CandidateKnowledgeFact = {
  schemaVersion: 2;
  factId: string;
  scope: "candidate_owner";
  question: string;
  answer: string;
  provenance: {
    authoredBy: "candidate";
    stability: "stable";
    confirmedAt: string;
  };
  updatedAt: string;
};
