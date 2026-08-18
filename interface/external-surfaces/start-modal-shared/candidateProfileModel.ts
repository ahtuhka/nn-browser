export type CandidateProfileSnapshot = {
  searchStrategy: string
  marketOffer: string
  desiredPrice: string
  stopFactors: string
  contacts: string
  coverLetterStylePreferences: string | null
}

export type ProfileFieldKey = keyof CandidateProfileSnapshot
