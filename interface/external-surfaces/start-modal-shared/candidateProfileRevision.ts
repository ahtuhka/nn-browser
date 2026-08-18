import type { CandidateProfileSnapshot } from "./candidateProfileModel"

export function candidateProfileRevision(profile: CandidateProfileSnapshot): string {
  const canonical = candidateProfileCanonicalJson(profile)
  const hashes = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35]
  for (let index = 0; index < canonical.length; index += 1) {
    const code = canonical.charCodeAt(index)
    for (let hashIndex = 0; hashIndex < hashes.length; hashIndex += 1) {
      hashes[hashIndex] = Math.imul((hashes[hashIndex]! ^ code) >>> 0, 0x01000193) >>> 0
    }
  }
  return `candidate_profile_v1_${hashes.map((hash) => hash.toString(16).padStart(8, "0")).join("")}`
}

export function candidateProfileCanonicalJson(profile: CandidateProfileSnapshot): string {
  return JSON.stringify([
    normalized(profile.searchStrategy),
    normalized(profile.marketOffer),
    normalized(profile.desiredPrice),
    normalized(profile.stopFactors),
    normalized(profile.contacts),
    profile.coverLetterStylePreferences === null ? null : normalized(profile.coverLetterStylePreferences),
  ])
}

function normalized(value: string): string {
  return value.replace(/\r\n?/gu, "\n").trim().normalize("NFC")
}
