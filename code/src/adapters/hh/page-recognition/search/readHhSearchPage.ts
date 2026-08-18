import type { VacancyRef } from "../../../../domain/vacancy/VacancyRef";
import type { HhDiagnosticCode } from "../../contracts/HhDiagnosticCode";
import type { HhTypedObservationEnvelope } from "../../contracts/hhObservations";
import type { HhSearchPageObservation } from "../../contracts/hhObservations";
import { HH_CURRENT_DOM_SIGNATURES } from "../../dom-signatures/hhCurrentDomSignatures";
import { captureHhPageSurfaceSnapshot } from "../live-dom/captureHhPageSurfaceSnapshot";
import { canonicalHhVacancyUrl, extractHhVacancyId, firstHhHref, firstHhText, hasHhNode, normalizeHhText } from "../live-dom/hhDomText";
import type { HhSearchSourcePageObservation } from "../../search/HhSearchSourceState";
import { buildHhSearchPreviewRecord } from "../../search/HhSearchPreviewRecord";
import { hhQueueCandidateFromSearchPreview } from "../../queue/HhQueueCandidate";
import { readHhSearchPagination } from "./readHhSearchPagination";
import { HH_ROOT_URL } from "../../contracts/hhUrl";

export type HhSearchCardActionState =
  | "ordinary_apply"
  | "already_applied"
  | "discard_or_rejected"
  | "invited"
  | "chat_or_contacts_only"
  | "unknown";

export type HhSearchCardObservation = {
  vacancyId: string;
  vacancyIdSource: "title_href" | "quick_response_href" | "card_root" | "unresolved";
  rootKind: "real_card" | "promoted_or_ad_wrapper" | "unknown_card_like_surface";
  position: number;
  title: string | null;
  company: string | null;
  originalTitleHref: string | null;
  employerUrl: string | null;
  employerId: string | null;
  address: string | null;
  responsibilitySnippet: string | null;
  requirementSnippet: string | null;
  url: string;
  actionState: HhSearchCardActionState;
  hasOrdinaryResponseControl: boolean;
  ordinaryResponseHref: string | null;
  diagnostics: HhDiagnosticCode[];
};

export type HhSearchPageReadOptions = {
  sourceId?: string;
  sourceAttributionKey?: string;
  normalizedPageUrl?: string;
  pageOrdinal?: number;
  observedAt?: string;
  evidenceRef?: string;
};

export function readHhSearchPage(document: Document, options: HhSearchPageReadOptions = {}): HhSearchPageObservation {
  const page = readHhSearchSourcePageObservation(document, options);
  const candidates: VacancyRef[] = page.previewRecords
    .filter((card) => card.queueAdmission === "ai_eligible")
    .map((card) => ({ vacancyId: card.vacancyId, sourceId: card.sourceId, sourceAttributionKey: card.sourceAttributionKey, url: card.canonicalUrl, title: card.title ?? undefined, company: card.company ?? undefined }));
  const ignoredCandidates = page.previewRecords
    .filter((card) => card.queueAdmission !== "ai_eligible")
    .map((card) => ({ vacancyId: card.vacancyId, reason: card.actionState }));
  return {
    observationName: page.diagnostics.includes("local_source_unavailable") ? "source_unavailable_or_error" : candidates.length > 0 ? "ordinary_response_path_present" : "ordinary_response_path_absent",
    candidates,
    ignoredCandidates,
    queueCandidates: page.previewRecords.map(hhQueueCandidateFromSearchPreview),
    normalizedPageUrl: page.normalizedPageUrl,
    hydrationReadiness: page.diagnostics.includes("hydration_timeout") || page.diagnostics.includes("unknown_response_surface")
      ? "parser_drift_or_hydration_timeout"
      : page.reliableEmpty ? "empty_verified" : "hydrated",
    pagination: page.pagination,
    diagnostics: page.diagnostics,
  };
}

export function readHhSearchPageTypedObservation(document: Document, options: HhSearchPageReadOptions = {}): HhTypedObservationEnvelope<HhSearchSourcePageObservation> {
  const observation = readHhSearchSourcePageObservation(document, options);
  const evidenceRef = options.evidenceRef ?? `search_page_${observation.sourceId}_${observation.pageOrdinal}`;
  return {
    observationKind: "search_page_observation",
    observation,
    evidence: [
      { evidenceKind: "scoped_dom_evidence", evidenceRef },
      { evidenceKind: "search_card_evidence", evidenceRef: `${evidenceRef}:cards:${observation.previewRecords.length}` },
      { evidenceKind: "search_hydration_evidence", evidenceRef: `${evidenceRef}:hydration` },
      { evidenceKind: "pagination_evidence", evidenceRef: `${evidenceRef}:${observation.pagination.paginationPathMode}` },
    ],
    diagnostics: observation.diagnostics.map((code) => ({ code, message: code })),
  };
}

export function readHhSearchSourcePageObservation(document: Document, options: HhSearchPageReadOptions = {}): HhSearchSourcePageObservation {
  const surface = captureHhPageSurfaceSnapshot(document);
  const sourceId = options.sourceId ?? "hh_dom_search";
  const sourceAttributionKey = options.sourceAttributionKey ?? sourceId;
  const diagnostics = new Set<HhDiagnosticCode>();
  if (surface.pageKind === "captcha") diagnostics.add("captcha_candidate");
  if (surface.pageKind === "global_login") diagnostics.add("global_login_candidate");
  if (surface.pageKind === "unknown") diagnostics.add("unknown_response_surface");
  if (surface.pageKind !== "search") diagnostics.add("local_source_unavailable");
  const sourceUnavailable = surface.pageKind === "search" && isLocalSourceUnavailable(document);
  if (sourceUnavailable) diagnostics.add("local_source_unavailable");
  const previewRecords = surface.pageKind === "search" && !sourceUnavailable
    ? readHhSearchCards(document).map((card) => buildHhSearchPreviewRecord({
        sourceId, sourceAttributionKey, sourcePageUrl: options.normalizedPageUrl ?? surface.pageGlobals.canonicalUrl ?? surface.observedUrl,
        vacancyId: card.vacancyId, vacancyIdSource: card.vacancyIdSource, canonicalUrl: card.url, originalTitleHref: card.originalTitleHref,
        position: card.position, title: card.title, company: card.company, employerUrl: card.employerUrl, employerId: card.employerId,
        address: card.address, responsibilitySnippet: card.responsibilitySnippet, requirementSnippet: card.requirementSnippet,
        rootKind: card.rootKind, actionState: card.actionState, hasOrdinaryResponseControl: card.hasOrdinaryResponseControl,
        ordinaryResponseHref: card.ordinaryResponseHref, observedAt: options.observedAt, diagnostics: card.diagnostics,
      }))
    : [];
  previewRecords.flatMap((record) => record.diagnostics).forEach((code) => diagnostics.add(code));
  const reliableEmpty = surface.pageKind === "search" && isReliableEmptySearch(document);
  if (surface.pageKind === "search" && !sourceUnavailable && previewRecords.length === 0 && !reliableEmpty) diagnostics.add("hydration_timeout");
  return {
    sourceId,
    sourceAttributionKey,
    normalizedPageUrl: options.normalizedPageUrl ?? surface.pageGlobals.canonicalUrl ?? surface.pageGlobals.ogUrl ?? document.location?.href ?? "about:blank",
    pageOrdinal: options.pageOrdinal ?? 0,
    observedAt: options.observedAt ?? new Date().toISOString(),
    previewRecords,
    reliableEmpty,
    pagination: readHhSearchPagination(document),
    diagnostics: [...diagnostics],
  };
}

export function readHhSearchCards(document: Document): HhSearchCardObservation[] {
  const roots = [...document.querySelectorAll(HH_CURRENT_DOM_SIGNATURES.search.compoundCardRoot)].filter((root) => {
    const marker = normalizeHhText(root.getAttribute("data-qa"));
    return marker === HH_CURRENT_DOM_SIGNATURES.search.realCardDataQaToken || HH_CURRENT_DOM_SIGNATURES.search.promotedOrAdDataQaPattern.test(marker);
  });
  const byVacancyId = new Map<string, HhSearchCardObservation>();
  roots.forEach((root, position) => {
    const titleHref = firstHhHref(root, [HH_CURRENT_DOM_SIGNATURES.search.titleLink, HH_CURRENT_DOM_SIGNATURES.search.fallbackTitleLink]);
    const ordinaryResponseHref = firstHhHref(root, [HH_CURRENT_DOM_SIGNATURES.search.ordinaryResponse]);
    const identity = readCardIdentity(root, titleHref, ordinaryResponseHref);
    const diagnostics: HhDiagnosticCode[] = identity.source === "quick_response_href"
      ? ["vacancy_id_recovered_from_response_control"]
      : identity.source === "card_root" ? ["vacancy_id_recovered_from_card_root"] : identity.vacancyId ? [] : ["vacancy_identity_unresolved"];
    const employerUrl = firstHhHref(root, [HH_CURRENT_DOM_SIGNATURES.search.employerLink]);
    const hasOrdinaryResponseControl = hasHhNode(root, [HH_CURRENT_DOM_SIGNATURES.search.ordinaryResponse]);
    const card: HhSearchCardObservation = {
      vacancyId: identity.vacancyId ?? "",
      vacancyIdSource: identity.source,
      rootKind: classifyCardRoot(root),
      position,
      title: firstHhText(root, [HH_CURRENT_DOM_SIGNATURES.search.titleText, HH_CURRENT_DOM_SIGNATURES.search.titleLink]),
      company: firstHhText(root, [HH_CURRENT_DOM_SIGNATURES.search.employerText, HH_CURRENT_DOM_SIGNATURES.search.employerLink]),
      originalTitleHref: titleHref,
      employerUrl,
      employerId: extractEmployerId(employerUrl),
      address: firstHhText(root, [HH_CURRENT_DOM_SIGNATURES.search.address]),
      responsibilitySnippet: firstHhText(root, [HH_CURRENT_DOM_SIGNATURES.search.responsibilitySnippet]),
      requirementSnippet: firstHhText(root, [HH_CURRENT_DOM_SIGNATURES.search.requirementSnippet]),
      url: identity.vacancyId ? canonicalHhVacancyUrl(identity.vacancyId) : "",
      actionState: classifySearchCardActionState(root),
      hasOrdinaryResponseControl,
      ordinaryResponseHref,
      diagnostics,
    };
    const key = identity.vacancyId || `unresolved:${position}`;
    if (!byVacancyId.has(key)) byVacancyId.set(key, card);
  });
  return [...byVacancyId.values()];
}

function readCardIdentity(root: Element, titleHref: string | null, responseHref: string | null): { vacancyId: string | null; source: HhSearchCardObservation["vacancyIdSource"] } {
  const titleId = extractHhVacancyId(titleHref);
  if (titleId) return { vacancyId: titleId, source: "title_href" };
  const responseId = responseHref ? new URL(responseHref, HH_ROOT_URL).searchParams.get("vacancyId") : null;
  if (responseId && /^\d+$/.test(responseId)) return { vacancyId: responseId, source: "quick_response_href" };
  const rootId = HH_CURRENT_DOM_SIGNATURES.search.cardRootVacancyIdAttributes
    .map((attribute) => attribute === "id" ? root.id : root.getAttribute(attribute))
    .map((value) => value?.match(HH_CURRENT_DOM_SIGNATURES.search.numericVacancyIdPattern)?.[0])
    .find(Boolean) ?? null;
  return { vacancyId: rootId, source: rootId ? "card_root" : "unresolved" };
}

function extractEmployerId(value: string | null): string | null {
  return value?.match(HH_CURRENT_DOM_SIGNATURES.search.employerPathIdPattern)?.[1] ?? null;
}

function isReliableEmptySearch(document: Document): boolean {
  const text = normalizeHhText(document.body?.textContent).toLowerCase();
  return text.includes(normalizeHhText(HH_CURRENT_DOM_SIGNATURES.search.reliableEmptyText).toLowerCase()) ||
    HH_CURRENT_DOM_SIGNATURES.search.reliableEmptyFallbackTextPattern.test(text);
}

function isLocalSourceUnavailable(document: Document): boolean {
  const text = normalizeHhText(document.body?.textContent).toLowerCase();
  return HH_CURRENT_DOM_SIGNATURES.search.localUnavailableTextPattern.test(text);
}

function classifySearchCardActionState(root: Element): HhSearchCardActionState {
  // Terminal/non-apply markers win over stale response controls that live search cards may keep in the DOM.
  if (hasHhNode(root, [HH_CURRENT_DOM_SIGNATURES.search.responded])) return "already_applied";
  if (hasHhNode(root, [HH_CURRENT_DOM_SIGNATURES.search.discard])) return "discard_or_rejected";
  if (hasHhNode(root, [HH_CURRENT_DOM_SIGNATURES.search.invited])) return "invited";
  if (hasHhNode(root, [HH_CURRENT_DOM_SIGNATURES.search.ordinaryResponse])) return "ordinary_apply";
  if (hasHhNode(root, [HH_CURRENT_DOM_SIGNATURES.search.chatButton, HH_CURRENT_DOM_SIGNATURES.search.contactsButton])) return "chat_or_contacts_only";
  return "unknown";
}

function classifyCardRoot(root: Element): HhSearchCardObservation["rootKind"] {
  const marker = normalizeHhText(root.getAttribute("data-qa"));
  if (marker.split(" ").includes(HH_CURRENT_DOM_SIGNATURES.search.realCardDataQaToken)) return "real_card";
  if (HH_CURRENT_DOM_SIGNATURES.search.promotedOrAdDataQaPattern.test(marker)) return "promoted_or_ad_wrapper";
  return "unknown_card_like_surface";
}
