import type { HhDiagnosticCode } from "../contracts/HhDiagnosticCode";

export const HH_SEARCH_PREVIEW_ACTION_STATES = [
  "ordinary_apply",
  "already_applied",
  "discard_or_rejected",
  "invited",
  "chat_or_contacts_only",
  "unknown",
] as const;

export type HhSearchPreviewActionState = (typeof HH_SEARCH_PREVIEW_ACTION_STATES)[number];

export type HhSearchCardRootKind = "real_card" | "promoted_or_ad_wrapper" | "unknown_card_like_surface";

export type HhSearchPreviewQueueAdmission = "ai_eligible" | "diagnostic_only";
export type HhSearchVacancyIdSource = "title_href" | "quick_response_href" | "card_root" | "unresolved";

export type HhSearchPreviewRecord = {
  sourceId: string;
  sourceAttributionKey: string;
  sourcePageUrl: string | null;
  position: number;
  vacancyId: string;
  vacancyIdSource: HhSearchVacancyIdSource;
  canonicalUrl: string;
  originalTitleHref: string | null;
  title: string | null;
  company: string | null;
  employerUrl: string | null;
  employerId: string | null;
  address: string | null;
  responsibilitySnippet: string | null;
  requirementSnippet: string | null;
  rootKind: HhSearchCardRootKind;
  actionState: HhSearchPreviewActionState;
  hasOrdinaryResponseControl: boolean;
  ordinaryResponseHref: string | null;
  queueAdmission: HhSearchPreviewQueueAdmission;
  observedAt: string;
  diagnostics: HhDiagnosticCode[];
};

export function buildHhSearchPreviewRecord(input: {
  sourceId: string;
  sourceAttributionKey: string;
  sourcePageUrl?: string | null;
  position?: number;
  vacancyId: string;
  vacancyIdSource?: HhSearchVacancyIdSource;
  canonicalUrl: string;
  originalTitleHref?: string | null;
  title?: string | null;
  company?: string | null;
  employerUrl?: string | null;
  employerId?: string | null;
  address?: string | null;
  responsibilitySnippet?: string | null;
  requirementSnippet?: string | null;
  rootKind?: HhSearchCardRootKind;
  actionState: HhSearchPreviewActionState;
  hasOrdinaryResponseControl?: boolean;
  ordinaryResponseHref?: string | null;
  observedAt?: string;
  diagnostics?: HhDiagnosticCode[];
}): HhSearchPreviewRecord {
  const diagnosticCodes = new Set<HhDiagnosticCode>(input.diagnostics ?? []);
  const rootKind = input.rootKind ?? "real_card";
  if (input.actionState === "already_applied") diagnosticCodes.add("already_applied_before_nn_click");
  // Responded/discard/invited are diagnostics only; Stage 1 admission is scoped ordinary-response evidence.
  if (input.actionState === "discard_or_rejected" || input.actionState === "invited") diagnosticCodes.add("zero_actionable_non_apply_states");
  if (!input.title || !input.company) diagnosticCodes.add("optional_field_missing");
  if (!input.vacancyId) diagnosticCodes.add("vacancy_identity_unresolved");
  const hasOrdinaryResponseControl = input.hasOrdinaryResponseControl ?? input.actionState === "ordinary_apply";

  return {
    sourceId: input.sourceId,
    sourceAttributionKey: input.sourceAttributionKey,
    sourcePageUrl: input.sourcePageUrl ?? null,
    position: input.position ?? 0,
    vacancyId: input.vacancyId,
    vacancyIdSource: input.vacancyIdSource ?? (input.vacancyId ? "title_href" : "unresolved"),
    canonicalUrl: input.canonicalUrl,
    originalTitleHref: input.originalTitleHref ?? null,
    title: input.title ?? null,
    company: input.company ?? null,
    employerUrl: input.employerUrl ?? null,
    employerId: input.employerId ?? null,
    address: input.address ?? null,
    responsibilitySnippet: input.responsibilitySnippet ?? null,
    requirementSnippet: input.requirementSnippet ?? null,
    rootKind,
    actionState: input.actionState,
    hasOrdinaryResponseControl,
    ordinaryResponseHref: input.ordinaryResponseHref ?? null,
    queueAdmission: input.vacancyId && hasOrdinaryResponseControl && input.actionState === "ordinary_apply" && rootKind !== "unknown_card_like_surface" ? "ai_eligible" : "diagnostic_only",
    observedAt: input.observedAt ?? new Date().toISOString(),
    diagnostics: [...diagnosticCodes],
  };
}
