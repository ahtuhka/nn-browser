import type { VacancySnapshot } from "../../../../domain/vacancy/VacancySnapshot";
import type { VacancyEmployerContact } from "../../../../domain/vacancy/VacancySnapshot";
import { captureHhPageSurfaceSnapshot } from "../live-dom/captureHhPageSurfaceSnapshot";
import { canonicalHhVacancyUrl, extractHhVacancyId, firstHhText, hasHhNode, normalizeHhText } from "../live-dom/hhDomText";
import { HH_CURRENT_DOM_SIGNATURES } from "../../dom-signatures/hhCurrentDomSignatures";
import { HH_ROOT_URL, isHhHost } from "../../contracts/hhUrl";
import { isVerifiedHhOrdinaryResponsePath } from "../../contracts/HhOrdinaryResponsePathEvidence";
import { classifyHhVacancyObservation } from "../../vacancy/classifyHhVacancyObservation";
import type { HhVacancyObservation, HhVacancyObservationName } from "../../vacancy/HhVacancyObservation";
import type { HhVacancyPageSurface } from "../../vacancy/HhVacancyPageSurface";

export type HhVacancyPageReadOptions = {
  sourceId?: string;
  observedAt?: string;
};

type ContactFetchResponse = { ok: boolean; json(): Promise<unknown> };
export type HhVacancyContactFetch = (input: string, init?: { credentials?: "include" }) => Promise<ContactFetchResponse>;

export function readHhVacancyPage(document: Document, options: HhVacancyPageReadOptions = {}): HhVacancyObservation {
  const surface = captureHhPageSurfaceSnapshot(document);
  const scope = vacancyScope(document);
  const readRoot = scope ?? document;
  const url = surface.pageGlobals.canonicalUrl ?? surface.pageGlobals.ogUrl ?? surface.observedUrl ?? "";
  const vacancyId = extractHhVacancyId(url) ?? "";
  const ordinaryResponsePath = readHhOrdinaryResponsePathEvidence(document, vacancyId, scope);
  const responseAvailable = isVerifiedHhOrdinaryResponsePath(ordinaryResponsePath);
  const observationName = classifyHhVacancyObservationName(scope ?? document, responseAvailable, surface.pageKind);
  const classification = classifyHhVacancyObservation({ observationName, pageSurface: vacancyPageSurface(surface.pageKind), vacancyId });
  const employerScope = readRoot.querySelector(HH_CURRENT_DOM_SIGNATURES.vacancy.employerRoot) ?? null;
  const employerLink = employerAnchor(readRoot);
  const employerUrl = absoluteHhUrl(employerLink?.getAttribute("href"), url);
  const employerId = employerUrl?.match(/\/employer\/(\d+)/u)?.[1];
  const vacancy: VacancySnapshot = {
    vacancyId,
    sourceId: options.sourceId ?? "hh_dom_vacancy",
    url: vacancyId ? canonicalHhVacancyUrl(vacancyId) : url,
    title: firstHhText(readRoot, [HH_CURRENT_DOM_SIGNATURES.vacancy.title]) ?? "",
    company: firstHhText(readRoot, [HH_CURRENT_DOM_SIGNATURES.vacancy.companyName]) ?? undefined,
    employerId,
    employerUrl,
    employerContacts: readEmployerContactsFromDom(readRoot),
    descriptionText: firstHhText(readRoot, [HH_CURRENT_DOM_SIGNATURES.vacancy.description]) ?? "",
    salary: scopedText(readRoot, HH_CURRENT_DOM_SIGNATURES.vacancy.salary),
    experience: scopedText(readRoot, HH_CURRENT_DOM_SIGNATURES.vacancy.experience),
    employment: scopedText(readRoot, HH_CURRENT_DOM_SIGNATURES.vacancy.employment),
    hiringFormats: scopedText(readRoot, HH_CURRENT_DOM_SIGNATURES.vacancy.hiringFormats),
    schedule: scopedText(readRoot, HH_CURRENT_DOM_SIGNATURES.vacancy.schedule),
    workingHours: scopedText(readRoot, HH_CURRENT_DOM_SIGNATURES.vacancy.workingHours),
    workFormat: scopedText(readRoot, HH_CURRENT_DOM_SIGNATURES.vacancy.workFormat),
    location: scopedText(readRoot, HH_CURRENT_DOM_SIGNATURES.vacancy.location),
    employerRating: scopedText(employerScope, HH_CURRENT_DOM_SIGNATURES.vacancy.employerRating),
    employerReviewsCount: scopedText(employerScope, HH_CURRENT_DOM_SIGNATURES.vacancy.employerReviews),
    employerBadges: employerScope ? [...employerScope.querySelectorAll(HH_CURRENT_DOM_SIGNATURES.vacancy.employerBadge)].map((node) => normalizeHhText(node.textContent)).filter(Boolean) : undefined,
    observedAt: options.observedAt ?? new Date().toISOString(),
  };
  return { observationName, vacancy, responseAvailable, ordinaryResponsePath, hasNativeTest: hasHhNode(readRoot, [HH_CURRENT_DOM_SIGNATURES.response.nativeTest]), pageSurface: vacancyPageSurface(surface.pageKind), ...classification };
}

export async function readHhVacancyPageWithContacts(
  document: Document,
  options: HhVacancyPageReadOptions = {},
  fetchOverride?: HhVacancyContactFetch,
): Promise<HhVacancyObservation> {
  const observation = readHhVacancyPage(document, options);
  const vacancy = observation.vacancy;
  if (!vacancy.vacancyId || !vacancy.employerId) return observation;
  const fetcher = fetchOverride ?? browserFetch(document);
  if (!fetcher) return observation;
  try {
    const endpoint = new URL("/shards/vacancy/contact_info", HH_ROOT_URL);
    endpoint.searchParams.set("employer_id", vacancy.employerId);
    endpoint.searchParams.set("id", vacancy.vacancyId);
    const response = await fetcher(endpoint.toString(), { credentials: "include" });
    if (!response.ok) return observation;
    const apiContacts = parseEmployerContacts(await response.json());
    if (!apiContacts.length) return observation;
    return { ...observation, vacancy: { ...vacancy, employerContacts: mergeContacts(vacancy.employerContacts ?? [], apiContacts) } };
  } catch {
    return observation;
  }
}

export function classifyHhVacancyObservationName(document: Document | Element, responseAvailable: boolean, pageKind: string): HhVacancyObservationName {
  const bodyText = readableSurfaceText(document);
  const status = HH_CURRENT_DOM_SIGNATURES.vacancy.statusTextPatterns;
  if (pageKind === "captcha") return "global_captcha_candidate";
  if (pageKind === "global_login") return "global_login_candidate";
  if (pageKind === "vacancy_specific_permission_or_login") return "vacancy_specific_permission_or_login";
  if (responseAvailable) return "ordinary_response_path_present";
  if (hasHhNode(document, [HH_CURRENT_DOM_SIGNATURES.vacancy.viewTopic, HH_CURRENT_DOM_SIGNATURES.vacancy.respondAgain])) {
    if (status.discardOrRejected.test(bodyText)) return "discard_or_rejected";
    if (status.invited.test(bodyText)) return "invited";
    return "already_applied";
  }
  if (status.archived.test(bodyText)) return "archived";
  if (status.deleted.test(bodyText)) return "deleted";
  if (status.unavailable.test(bodyText)) return "unavailable";
  if (status.discardOrRejected.test(bodyText)) return "discard_or_rejected";
  if (status.invited.test(bodyText)) return "invited";
  if (status.alreadyApplied.test(bodyText)) return "already_applied";
  return "ordinary_response_path_absent";
}

function readableSurfaceText(node: Document | Element): string {
  if (node.nodeType === 9) {
    const document = node as Document;
    return normalizeHhText(document.body?.textContent ?? document.documentElement?.textContent);
  }
  return normalizeHhText(node.textContent);
}

export function readHhOrdinaryResponsePathEvidence(document: Document, vacancyId = extractHhVacancyId(document.location?.href), scope = vacancyScope(document)): HhVacancyObservation["ordinaryResponsePath"] {
  const root = scope ?? document;
  const node = [...root.querySelectorAll(HH_CURRENT_DOM_SIGNATURES.vacancy.ordinaryResponseTop)]
    .find((candidate) => isOrdinaryResponsePathForCurrentVacancy(candidate, vacancyId ?? null)) ?? null;
  const href = node ? normalizeHhResponseHref(hrefFromNode(node), document) : null;
  const text = normalizeHhText(node?.textContent).toLowerCase();
  const responseVacancyId = href ? new URL(href, HH_ROOT_URL).searchParams.get("vacancyId") : null;
  return {
    present: node !== null,
    href,
    dataQa: node?.getAttribute("data-qa") ?? null,
    textMatches: HH_CURRENT_DOM_SIGNATURES.response.responseLinkTexts.some((label) => label === text),
    vacancyIdMatches: Boolean(href?.includes(HH_CURRENT_DOM_SIGNATURES.response.responseLinkPath) && (!vacancyId || responseVacancyId === vacancyId)),
    scopedToMainActionZone: Boolean(node && !isExcludedVacancyResponseSurface(node)),
  };
}

function vacancyScope(document: Document): Element | null {
  return document.querySelector(HH_CURRENT_DOM_SIGNATURES.vacancy.title)?.closest(HH_CURRENT_DOM_SIGNATURES.vacancy.pageRoot) ?? null;
}

function isOrdinaryResponsePathForCurrentVacancy(node: Element, vacancyId: string | null): boolean {
  const href = hrefFromNode(node);
  if (!href.includes(HH_CURRENT_DOM_SIGNATURES.response.responseLinkPath)) return false;
  if (isExcludedVacancyResponseSurface(node)) return false;
  if (!vacancyId) return true;
  return new URL(href, HH_ROOT_URL).searchParams.get("vacancyId") === vacancyId;
}

function hrefFromNode(node: Element): string {
  return node.getAttribute("href") || ("href" in node ? String(node.href) : "");
}

function normalizeHhResponseHref(rawHref: string, document: Document): string {
  const href = rawHref.trim();
  if (!href) return href;
  try {
    return new URL(href, hhDocumentBaseUrl(document)).toString();
  } catch {
    return href;
  }
}

function hhDocumentBaseUrl(document: Document): string {
  const candidates = [
    document.location?.href,
    document.URL,
    document.querySelector(HH_CURRENT_DOM_SIGNATURES.pageSignals.canonicalLink)?.getAttribute("href"),
    document.querySelector(HH_CURRENT_DOM_SIGNATURES.pageSignals.socialUrlMeta)?.getAttribute("content"),
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      if (isHhHost(url.hostname)) return url.toString();
    } catch {
      // Try the next page-global URL.
    }
  }
  return HH_ROOT_URL;
}

function isExcludedVacancyResponseSurface(node: Element): boolean {
  return Boolean(
    node.closest(HH_CURRENT_DOM_SIGNATURES.search.realCardRoot)
      || node.closest(HH_CURRENT_DOM_SIGNATURES.search.compoundCardRoot)
      || node.closest(HH_CURRENT_DOM_SIGNATURES.vacancy.excludedResponseAncestors),
  );
}

function vacancyPageSurface(pageKind: string): HhVacancyPageSurface {
  if (pageKind === "archived_deleted_unavailable") return "archived_deleted_unavailable";
  if (pageKind === "already_applied_or_chat") return "already_applied_or_chat";
  if (pageKind === "captcha" || pageKind === "global_login" || pageKind === "vacancy_specific_permission_or_login") return pageKind;
  return pageKind === "vacancy" ? "ordinary_vacancy" : "unknown_response_surface";
}

function scopedText(scope: ParentNode | null, selector: string): string | undefined {
  return scope ? firstHhText(scope, [selector]) ?? undefined : undefined;
}

function employerAnchor(root: ParentNode): HTMLAnchorElement | null {
  const company = root.querySelector(HH_CURRENT_DOM_SIGNATURES.vacancy.companyName);
  if (company?.matches('a[href*="/employer/"]')) return company as HTMLAnchorElement;
  return company?.closest<HTMLAnchorElement>('a[href*="/employer/"]') ?? company?.querySelector<HTMLAnchorElement>('a[href*="/employer/"]') ?? null;
}

function absoluteHhUrl(value: string | null | undefined, fallback: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value, fallback || HH_ROOT_URL);
    return isHhHost(url.hostname) ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function readEmployerContactsFromDom(root: ParentNode): VacancyEmployerContact[] {
  const name = normalizeHhText(root.querySelector('[data-qa="vacancy-contacts__fio"]')?.textContent) || undefined;
  const email = root.querySelector<HTMLAnchorElement>('a[href^="mailto:"]')?.getAttribute("href")?.replace(/^mailto:/iu, "").trim() || undefined;
  const phones = [...root.querySelectorAll<HTMLAnchorElement>('a[href^="tel:"]')].map((node) => node.getAttribute("href")?.replace(/^tel:/iu, "").trim() ?? "").filter(Boolean);
  return name || email || phones.length ? [{ name, email, phones: [...new Set(phones)].slice(0, 20) }] : [];
}

function parseEmployerContacts(value: unknown): VacancyEmployerContact[] {
  const root = record(value);
  const payload = record(root.contactInfo ?? root.contact_info ?? root.contact ?? root);
  const candidates = Array.isArray(payload.contacts) ? payload.contacts : [payload];
  return candidates.flatMap((candidate) => {
    const contact = record(candidate);
    const name = boundedText(contact.fio ?? contact.name);
    const email = boundedText(contact.email);
    const phones = Array.isArray(contact.phones) ? contact.phones.map(formatPhone).filter((phone): phone is string => Boolean(phone)) : [];
    return name || email || phones.length ? [{ name, email, phones: [...new Set(phones)].slice(0, 20) }] : [];
  }).slice(0, 20);
}

function formatPhone(value: unknown): string | undefined {
  if (typeof value === "string") return value.trim().slice(0, 128) || undefined;
  const phone = record(value);
  const direct = boundedText(phone.formatted ?? phone.value ?? phone.phone);
  if (direct) return direct;
  const parts = [phone.country, phone.city, phone.number].filter((part): part is string | number => typeof part === "string" || typeof part === "number").map(String);
  return parts.length ? `+${parts.join("")}`.slice(0, 128) : undefined;
}

function mergeContacts(left: VacancyEmployerContact[], right: VacancyEmployerContact[]): VacancyEmployerContact[] {
  const values = new Map<string, VacancyEmployerContact>();
  for (const contact of [...left, ...right]) values.set(`${contact.email ?? ""}|${contact.name ?? ""}|${contact.phones.join(",")}`, contact);
  return [...values.values()].slice(0, 20);
}

function browserFetch(document: Document): HhVacancyContactFetch | undefined {
  const fetcher = document.defaultView?.fetch;
  return fetcher ? fetcher.bind(document.defaultView) as HhVacancyContactFetch : undefined;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function boundedText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 1_000) : undefined;
}
