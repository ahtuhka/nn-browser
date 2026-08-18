import type { PreAiHhQueueExcludedCandidate, RuntimeHhQueueCandidate } from "./freezeHhVacancyQueue";
import type { DuplicateResponsePolicy } from "../../domain/session/SessionSnapshot";
import type { HhDuplicateGroupRecord } from "./freezeHhVacancyQueue";

export function dedupeHhVacancyCandidates(candidates: readonly RuntimeHhQueueCandidate[], policy: DuplicateResponsePolicy): {
  accepted: RuntimeHhQueueCandidate[];
  excluded: PreAiHhQueueExcludedCandidate[];
  duplicateGroups: HhDuplicateGroupRecord[];
} {
  const seen = new Set<string>();
  const accepted: RuntimeHhQueueCandidate[] = [];
  const excluded: PreAiHhQueueExcludedCandidate[] = [];
  for (const candidate of candidates) {
    const key = candidate.vacancyId || candidate.canonicalUrl;
    if (seen.has(key)) excluded.push({ ...candidate, exclusionReason: "duplicate_vacancy" });
    else { seen.add(key); accepted.push(candidate); }
  }
  const grouped = groupNearDuplicates(accepted, policy);
  return { accepted: grouped.accepted, excluded: [...excluded, ...grouped.excluded], duplicateGroups: grouped.groups };
}

function groupNearDuplicates(candidates: RuntimeHhQueueCandidate[], policy: DuplicateResponsePolicy) {
  const groups: HhDuplicateGroupRecord[] = [];
  const excluded: PreAiHhQueueExcludedCandidate[] = [];
  const removed = new Set<string>();
  const duplicateRoles = new Map<string, Pick<RuntimeHhQueueCandidate, "duplicatePolicyRole" | "duplicateGroupId" | "duplicateRepresentativeVacancyId">>();
  const byKey = new Map<string, RuntimeHhQueueCandidate[]>();
  for (const candidate of candidates) {
    const key = hhVacancySimilarityFingerprint(candidate);
    if (!key) continue;
    byKey.set(key, [...(byKey.get(key) ?? []), candidate]);
  }
  for (const [key, members] of byKey) {
    if (members.length < 2) continue;
    const representative = members[0];
    const groupId = `hh_duplicate_${representative.vacancyId}`;
    const duplicateMembers = members.slice(1);
    duplicateRoles.set(representative.vacancyId, { duplicatePolicyRole: "representative", duplicateGroupId: groupId });
    duplicateMembers.forEach((member) => {
      if (policy === "one_representative_per_duplicate_group") {
        removed.add(member.vacancyId);
        excluded.push({ ...member, exclusionReason: "duplicate_group_policy", duplicateGroupId: groupId });
        return;
      }
      duplicateRoles.set(member.vacancyId, {
        duplicatePolicyRole: "shared_letter_member",
        duplicateGroupId: groupId,
        duplicateRepresentativeVacancyId: representative.vacancyId,
      });
    });
    groups.push({
      duplicateGroupId: groupId,
      duplicateKeyEvidence: duplicateKeyEvidence(key, members),
      representativeVacancyId: representative.vacancyId,
      memberVacancyIds: members.map((item) => item.vacancyId),
      policy,
      excludedCount: policy === "one_representative_per_duplicate_group" ? duplicateMembers.length : 0,
      copiedCount: 0,
      pendingSharedCount: policy === "respond_to_all_duplicate_locations" ? duplicateMembers.length : 0,
    });
  }
  const accepted = candidates
    .filter((candidate) => !removed.has(candidate.vacancyId))
    .map((candidate) => ({ ...candidate, ...(duplicateRoles.get(candidate.vacancyId) ?? {}) }));
  return { accepted, excluded, groups };
}

export function hhVacancySimilarityFingerprint(candidate: Pick<RuntimeHhQueueCandidate, "title" | "company" | "employerId" | "employerUrl" | "address">): string | null {
  const employer = duplicateEmployerKey(candidate);
  const title = duplicateTitleKey(candidate);
  return employer && title ? `hh_role_v1:${employer}\0${title}` : null;
}

function normalize(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/\u0451/g, "\u0435").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}

function duplicateEmployerKey(candidate: Pick<RuntimeHhQueueCandidate, "company" | "employerId" | "employerUrl">): string {
  if (candidate.employerId) return `id:${candidate.employerId}`;
  if (candidate.employerUrl) {
    const employerId = candidate.employerUrl.match(/\/employer\/(\d+)/)?.[1];
    if (employerId) return `id:${employerId}`;
  }
  return candidate.company ? `name:${normalize(candidate.company)}` : "";
}

function duplicateTitleKey(candidate: Pick<RuntimeHhQueueCandidate, "title" | "address">): string {
  const locations = locationAliases(candidate.address);
  const normalized = normalizeTitleSegments(candidate.title ?? "", locations);
  if (!normalized) return "";
  return stripTrailingLocation(normalized, locations);
}

function normalizeTitleSegments(title: string, locations: string[]): string {
  const parts = title
    .split("/")
    .map((part) => stripTrailingLocation(normalize(part), locations))
    .filter(Boolean);
  if (parts.length > 1 && parts.length <= 4 && parts.every((part) => part.split(" ").length <= 8)) {
    return [...new Set(parts)].sort().join(" ");
  }
  return stripTrailingLocation(normalize(title), locations);
}

function locationAliases(address: string | null | undefined): string[] {
  const firstAddressPart = (address ?? "").split(/[,;|•]/)[0] ?? "";
  const normalized = normalize(firstAddressPart);
  return normalized ? [...new Set([normalized, locativeLocationAlias(normalized)].filter(Boolean))] : [];
}

function locativeLocationAlias(location: string): string {
  if (location.endsWith("а")) return `${location.slice(0, -1)}е`;
  if (location.endsWith("ь")) return `${location.slice(0, -1)}и`;
  if (/[бвгджзклмнпрстфхцчшщ]$/u.test(location)) return `${location}е`;
  return location;
}

function stripTrailingLocation(title: string, locations: string[]): string {
  let next = title;
  for (const location of locations) {
    const escaped = escapeRegExp(location);
    next = stripIfNonEmpty(next, new RegExp(`\\s+(?:в|во|на|in)\\s+${escaped}$`, "u"));
    next = stripIfNonEmpty(next, new RegExp(`\\s+${escaped}$`, "u"));
  }
  return next;
}

function stripIfNonEmpty(value: string, pattern: RegExp): string {
  const stripped = value.replace(pattern, "").trim();
  return stripped || value;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function duplicateKeyEvidence(key: string, members: RuntimeHhQueueCandidate[]): string {
  const locations = [...new Set(members.map((item) => normalize(item.address ?? "")).filter(Boolean))];
  return [
    key.replace(/^hh_role_v1:/u, "").replace("\0", " + "),
    locations.length ? `locations:${locations.join("|")}` : "locations:unknown",
  ].join(" + ");
}
