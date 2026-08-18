import type { HhCandidateCrmObservation, HhCandidateCrmSurface } from "../src/adapters/hh/candidate-crm/HhCandidateCrmObservation";
import type { CandidateCrmSourceFailureKind, CandidateCrmSourceOutcome } from "../src/domain/candidate-crm/CandidateCrmSnapshot";
import type { CandidateCrmEntityInput } from "./candidateCrmStore";

type MutableOutcome = CandidateCrmSourceOutcome & { entityKeys: Set<string> };

export class CandidateCrmSourceOutcomeLedger {
  readonly #startedAt: string;
  readonly #outcomes = new Map<string, MutableOutcome>();

  constructor(startedAt: string) {
    this.#startedAt = startedAt;
  }

  observe(accountSpaceId: string, observation: HhCandidateCrmObservation, durable: readonly CandidateCrmEntityInput[]): void {
    const outcome = this.#outcome(accountSpaceId, observation.surface);
    outcome.attempts += 1;
    outcome.observedAt = laterTimestamp(outcome.observedAt, observation.observedAt);
    outcome.observedRows += observationRows(observation);
    if ("pageCount" in observation && Number.isSafeInteger(observation.pageCount)) {
      outcome.providerPageCount = Math.max(outcome.providerPageCount ?? 0, observation.pageCount);
    }
    if (observation.surface === "chat_index") outcome.providerTotal = observation.total;
    if (observation.surface === "employer_vacancies" && observation.availabilityState === "hidden_by_applicant") outcome.failureKind = mergeFailureKind(outcome.failureKind, "unavailable");
    if (observation.surface === "negotiations") for (const facet of observation.tabs) {
      const current = outcome.facets.findIndex((candidate) => candidate.key === facet.key);
      const next = { key: facet.key, label: facet.label.slice(0, 500), count: facet.count, selected: facet.selected };
      if (current >= 0) outcome.facets[current] = next;
      else if (outcome.facets.length < 100) outcome.facets.push(next);
    }
    outcome.status = mergeStatus(outcome.status, observation.completeness);
    for (const diagnostic of observation.diagnostics) addDiagnostic(outcome, diagnostic);
    for (const entity of durable) outcome.entityKeys.add(entity.entityKey);
    outcome.durableEntities = outcome.entityKeys.size;
  }

  fail(accountSpaceId: string, surface: HhCandidateCrmSurface, diagnostic: string): void {
    const outcome = this.#outcome(accountSpaceId, surface);
    outcome.attempts += 1;
    outcome.status = outcome.observedAt || outcome.observedRows > 0 ? "partial" : "failed";
    outcome.failureKind = mergeFailureKind(outcome.failureKind, classifyFailure(diagnostic));
    addDiagnostic(outcome, diagnostic);
  }

  defer(accountSpaceId: string, surface: HhCandidateCrmSurface, diagnostic: string): void {
    const outcome = this.#outcome(accountSpaceId, surface);
    if (outcome.status !== "failed") outcome.status = "partial";
    addDiagnostic(outcome, diagnostic);
  }

  confirmEmpty(accountSpaceId: string, surface: HhCandidateCrmSurface, observedAt: string): void {
    const outcome = this.#outcome(accountSpaceId, surface);
    if (outcome.attempts > 0 || outcome.observedRows > 0 || outcome.status === "failed") return;
    outcome.status = "empty_confirmed";
    outcome.failureKind = null;
    outcome.observedAt = laterTimestamp(outcome.observedAt, observedAt);
    outcome.diagnostics = [];
  }

  credit(accountSpaceId: string, surface: HhCandidateCrmSurface, entity: CandidateCrmEntityInput): void {
    const outcome = this.#outcome(accountSpaceId, surface);
    outcome.entityKeys.add(entity.entityKey);
    outcome.durableEntities = outcome.entityKeys.size;
  }

  recordSerializedError(serialized: string): void {
    const [accountSpaceId, candidateSurface, diagnostic] = serialized.split("|", 3);
    if (!accountSpaceId || !diagnostic || !isSurface(candidateSurface)) return;
    const outcome = this.#outcome(accountSpaceId, candidateSurface);
    if (outcome.attempts === 0) outcome.attempts = 1;
    outcome.status = outcome.observedAt || outcome.observedRows > 0 ? "partial" : "failed";
    outcome.failureKind = mergeFailureKind(outcome.failureKind, classifyFailure(diagnostic));
    addDiagnostic(outcome, diagnostic);
  }

  snapshot(): CandidateCrmSourceOutcome[] {
    return [...this.#outcomes.values()]
      .sort((left, right) => left.accountSpaceId.localeCompare(right.accountSpaceId) || left.surface.localeCompare(right.surface))
      .map(({ entityKeys: _entityKeys, ...outcome }) => ({ ...outcome, diagnostics: [...outcome.diagnostics] }));
  }

  #outcome(accountSpaceId: string, surface: HhCandidateCrmSurface): MutableOutcome {
    const key = `${accountSpaceId}:${surface}`;
    const existing = this.#outcomes.get(key);
    if (existing) return existing;
    const outcome: MutableOutcome = {
      accountSpaceId,
      surface,
      status: "empty_confirmed",
      failureKind: null,
      attemptedAt: this.#startedAt,
      observedAt: null,
      attempts: 0,
      observedRows: 0,
      durableEntities: 0,
      diagnostics: [],
      providerTotal: null,
      providerPageCount: null,
      facets: [],
      entityKeys: new Set(),
    };
    this.#outcomes.set(key, outcome);
    return outcome;
  }
}

function classifyFailure(diagnostic: string): CandidateCrmSourceFailureKind {
  const normalized = diagnostic.toLowerCase();
  if (normalized.includes("captcha")) return "captcha";
  if (normalized.includes("login_required") || normalized.includes("auth_required") || normalized.includes("not_logged")) return "login_required";
  if (normalized.includes("err_") || normalized.includes("network") || normalized.includes("timeout") || normalized.includes("timed_out")) return "network";
  if (normalized.includes("unavailable") || normalized.includes("blocked") || normalized.includes("access_denied")) return "unavailable";
  return "parse_failed";
}

function mergeFailureKind(current: CandidateCrmSourceFailureKind | null, next: CandidateCrmSourceFailureKind): CandidateCrmSourceFailureKind {
  if (!current) return next;
  const priority: Record<CandidateCrmSourceFailureKind, number> = {
    parse_failed: 1,
    network: 2,
    unavailable: 3,
    login_required: 4,
    captcha: 5,
  };
  return priority[next] > priority[current] ? next : current;
}

function isSurface(value: string | undefined): value is HhCandidateCrmSurface {
  return value === "profile" || value === "resumes" || value === "resume_history" || value === "negotiations" || value === "chat_index" || value === "chat" || value === "employer" || value === "employer_vacancies";
}

function observationRows(observation: HhCandidateCrmObservation): number {
  if (observation.surface === "profile") return 1 + observation.resumes.length;
  if (observation.surface === "resumes") return observation.resumes.length;
  if (observation.surface === "resume_history") return observation.days.reduce((total, day) => total + day.views.length, 0);
  if (observation.surface === "negotiations") return observation.items.length;
  if (observation.surface === "chat_index") return observation.chats.length;
  if (observation.surface === "chat") return observation.messages.length;
  if (observation.surface === "employer_vacancies") return observation.vacancies.length;
  return 1;
}

function mergeStatus(current: CandidateCrmSourceOutcome["status"], observed: HhCandidateCrmObservation["completeness"]): CandidateCrmSourceOutcome["status"] {
  if (current === "failed" || current === "partial" || observed === "partial") return "partial";
  if (current === "complete" || observed === "complete") return "complete";
  return "empty_confirmed";
}

function laterTimestamp(current: string | null, next: string): string {
  return !current || Date.parse(next) >= Date.parse(current) ? next : current;
}

function addDiagnostic(outcome: MutableOutcome, diagnostic: string): void {
  const bounded = diagnostic.slice(0, 500);
  if (!bounded || outcome.diagnostics.includes(bounded) || outcome.diagnostics.length >= 50) return;
  outcome.diagnostics.push(bounded);
}
