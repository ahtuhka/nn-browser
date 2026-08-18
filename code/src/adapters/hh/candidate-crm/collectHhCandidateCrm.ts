import type { HhCollectCandidateCrmCommand } from "../contracts/hhCommands";
import { HH_CURRENT_DOM_SIGNATURES as S } from "../dom-signatures/hhCurrentDomSignatures";
import type {
  HhAutomationKind,
  HhCandidateCrmObservation,
  HhChatIndexItem,
  HhChatObservation,
  HhConversationActorKind,
  HhConversationMessage,
  HhResumeSummary,
} from "./HhCandidateCrmObservation";

type FetchResponse = { ok: boolean; status: number; json(): Promise<unknown> };
export type HhCandidateCrmFetch = (input: string, init?: {
  credentials?: "include";
  signal?: AbortSignal;
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
}) => Promise<FetchResponse>;

const CHAT_API = "https://chatik.hh.ru/chatik/api";
const PROFILE_ARTIFACTS_API = "https://resume-profile-front.hh.ru/profile/shards/artifacts/get?type=RESUME_PHOTO";
const PROFILE_SUITABLE_VACANCIES_API = "https://resume-profile-front.hh.ru/applicant/profile/shards/suitable_vacancies";
const MAX_CHAT_MESSAGE_PAGES = 100;
const MAX_MESSAGES = 1_000;
const MAX_TEXT = 100_000;
const MAX_RESOURCE_SNAPSHOT_BYTES = 512 * 1024;
const SYSTEM_MESSAGE_TYPES = new Set(["PARTICIPANT_JOINED", "PARTICIPANT_LEFT"]);
const MONTHS = new Map<string, number>([
  ...monthAliases(0, "января", "январь", "january", "jan", "қаңтар", "yanvar", "үчтүн айы"),
  ...monthAliases(1, "февраля", "февраль", "february", "feb", "ақпан", "fevral", "бирдин айы"),
  ...monthAliases(2, "марта", "март", "march", "mar", "наурыз", "mart", "жалган куран"),
  ...monthAliases(3, "апреля", "апрель", "april", "apr", "сәуір", "aprel", "чын куран"),
  ...monthAliases(4, "мая", "май", "may", "мамыр", "бугу"),
  ...monthAliases(5, "июня", "июнь", "june", "jun", "маусым", "iyun", "кулжа"),
  ...monthAliases(6, "июля", "июль", "july", "jul", "шілде", "iyul", "теке"),
  ...monthAliases(7, "августа", "август", "august", "aug", "тамыз", "avgust", "баш оона"),
  ...monthAliases(8, "сентября", "сентябрь", "september", "sep", "sept", "қыркүйек", "sentabr", "аяк оона"),
  ...monthAliases(9, "октября", "октябрь", "october", "oct", "қазан", "oktabr", "тогуздун айы"),
  ...monthAliases(10, "ноября", "ноябрь", "november", "nov", "қараша", "noyabr", "жетинин айы"),
  ...monthAliases(11, "декабря", "декабрь", "december", "dec", "желтоқсан", "dekabr", "бештин айы"),
]);
const RELATIVE_DAYS = new Map<string, number>([
  ["сегодня", 0], ["today", 0], ["бүгін", 0], ["bugun", 0], ["бүгүн", 0],
  ["вчера", -1], ["yesterday", -1], ["кеше", -1], ["kecha", -1], ["кечээ", -1],
]);
const HH_DATE_LABEL_PATTERN = new RegExp(`^((?:${[...RELATIVE_DAYS.keys()].map(escapeRegExp).join("|")})|\\d{1,2}(?:[.\\s-]+)(?:${[...MONTHS.keys()].sort((left, right) => right.length - left.length).map(escapeRegExp).join("|")}))`, "iu");
const HH_DAY_MONTH_PATTERN = /^(\d{1,2})(?:[.\s-]+)([\p{L}’ʼ' -]+)$/u;
const NO_NEW_VIEWS_PATTERN = /(?:no\s+new\s+views?|нет\s+нов|жаңа[^,;]{0,40}жоқ|yangi[^,;]{0,40}yo['’ʻʼ‘]?q|жаңы[^,;]{0,40}жок)/iu;
const TOTAL_VIEWS_PATTERN = /(?:all\s+(?:the\s+)?time\s+views?|total\s+views?|за\s+вс[её]\s+время|барлығы|жалпы|jami|бардыгы|жалпысы)/iu;
const RESUMES_EMPTY_PATTERN = /(?:нет\s+(?:ни\s+одного\s+)?резюме|созда(?:йте|ть)\s+(?:сво[её]\s+)?первое\s+резюме|no\s+resumes?)/iu;
const NEGOTIATIONS_EMPTY_PATTERN = /(?:нет\s+(?:ни\s+одного\s+)?(?:отклика|приглашения|переговор)|вы\s+ещ[её]\s+не\s+откликались|no\s+(?:applications?|negotiations?))/iu;

export async function collectHhCandidateCrm(
  documentRef: Document,
  command: HhCollectCandidateCrmCommand,
  fetchOverride?: HhCandidateCrmFetch,
): Promise<HhCandidateCrmObservation> {
  const observedAt = new Date().toISOString();
  const url = documentRef.location?.href ?? "https://hh.ru/";
  const status = pageStatus(documentRef);
  const base = { schemaVersion: 2 as const, observationName: "candidate_crm_observed" as const, surface: command.surface, status, completeness: "complete" as const, observedAt, url, diagnostics: [] as string[] };
  if (status !== "ready") return emptyObservation(base, command);

  const fetcher = fetchOverride ?? browserFetch(documentRef);
  if (command.surface === "profile") return readProfile(documentRef, base, fetcher);
  if (command.surface === "resumes") return readResumes(documentRef, base);
  if (command.surface === "negotiations") return readNegotiations(documentRef, command, base);
  if (command.surface === "resume_history") {
    await hydrateResumeHistory(documentRef);
    return readResumeHistory(documentRef, command, base);
  }
  if (command.surface === "employer") return readEmployer(documentRef, command, base);
  if (command.surface === "employer_vacancies") {
    await hydrateEmployerVacancies(documentRef);
    return readEmployerVacancies(documentRef, command, base);
  }

  if (command.surface === "chat_index") {
    if (fetcher) {
      try {
        return await readChatIndexApi(fetcher, command, base);
      } catch {
        base.diagnostics.push("chat_index_api_unavailable_dom_fallback");
      }
    }
    return readChatIndexDom(documentRef, command, base, await hydrateChatIndex(documentRef));
  }

  const visibleChatId = base.url.match(/\/chat\/(\d+)/u)?.[1] ?? null;
  const domHistoryComplete = command.chatId && visibleChatId === command.chatId
    ? await hydrateChatHistory(documentRef, command.includeAllHistory === true)
    : false;
  if (fetcher && command.chatId && command.applicantId) {
    try {
      return await readChatApi(fetcher, command, base);
    } catch {
      base.diagnostics.push("chat_api_unavailable");
    }
  }
  if (command.chatId && visibleChatId === command.chatId) return readChatDom(documentRef, command, base, domHistoryComplete);
  // A generic /chat document can display any currently selected conversation.
  // Without a provider API response or an identity-bearing URL, assigning that
  // DOM to command.chatId would copy one person's messages into another thread.
  base.diagnostics.push("chat_detail_identity_unproven");
  return emptyObservation({ ...base, status: "parse_failed", completeness: "partial" }, command) as HhChatObservation;
}

function readEmployer(documentRef: Document, command: HhCollectCandidateCrmCommand, base: CommonBase): Extract<HhCandidateCrmObservation, { surface: "employer" }> {
  const employerId = command.employerId ?? base.url.match(/\/employer\/(\d+)/u)?.[1] ?? "unknown";
  const description = documentRef.querySelector(S.candidateCrm.employerDescription)
    ?? documentRef.querySelector(S.candidateCrm.employerConstructorDescription)
    ?? documentRef.querySelector(S.candidateCrm.employerBrandedDescription);
  const details = documentRef.querySelector(S.candidateCrm.employerCompanyInfo);
  const site = documentRef.querySelector<HTMLAnchorElement>(S.candidateCrm.employerSite);
  const logo = documentRef.querySelector<HTMLImageElement>(S.candidateCrm.employerLogo);
  const vacancyTabText = nullableText(documentRef.querySelector(S.candidateCrm.employerVacancyTab));
  return {
    ...base,
    completeness: description || details ? "complete" : "partial",
    surface: "employer",
    employerId,
    name: nullableText(documentRef.querySelector(S.candidateCrm.employerName)),
    descriptionFound: Boolean(description),
    descriptionText: contentText(description).slice(0, MAX_TEXT),
    detailsFound: Boolean(details),
    detailsText: text(details).slice(0, MAX_TEXT),
    siteUrl: safeContactHref(site?.getAttribute("href")),
    logoUrl: safeContactHref(logo?.getAttribute("src")),
    address: employerInfoText(documentRef.querySelector(S.candidateCrm.employerAddress)),
    industries: employerInfoText(documentRef.querySelector(S.candidateCrm.employerIndustries)),
    category: employerInfoText(documentRef.querySelector(S.candidateCrm.employerCategory)),
    rating: nullableText(documentRef.querySelector(S.candidateCrm.employerRating)),
    reviewCount: nullableText(documentRef.querySelector(S.candidateCrm.employerReviewCount)),
    recommendation: percentageText(nullableText(documentRef.querySelector(S.candidateCrm.employerRecommendation))),
    vacancyCount: vacancyTabText ? numberFromText(vacancyTabText.replace(/\s/gu, ""), /(\d+)/u) : null,
    badges: [...documentRef.querySelectorAll(S.candidateCrm.employerBadge)].map((node) => node.getAttribute("data-qa")).filter((value): value is string => Boolean(value)),
  };
}

function readEmployerVacancies(documentRef: Document, command: HhCollectCandidateCrmCommand, base: CommonBase): Extract<HhCandidateCrmObservation, { surface: "employer_vacancies" }> {
  const employerId = command.employerId ?? base.url.match(/\/employer\/(\d+)/u)?.[1] ?? "unknown";
  const page = command.page ?? pageFromUrl(base.url);
  const byId = new Map<string, Extract<HhCandidateCrmObservation, { surface: "employer_vacancies" }>["vacancies"][number]>();
  const roots = [...documentRef.querySelectorAll(S.candidateCrm.employerVacancy)];
  for (const root of roots) {
    const link = root.querySelector<HTMLAnchorElement>(S.candidateCrm.employerVacancyTitle);
    const linkedUrl = absoluteHhUrl(link?.getAttribute("href"), base.url);
    const vacancyId = linkedUrl?.match(/\/vacancy\/(\d+)/u)?.[1] ?? root.getAttribute("data-vacancy-id")?.match(/\d+/u)?.[0];
    if (!vacancyId || byId.has(vacancyId)) continue;
    const employerLink = root.querySelector<HTMLAnchorElement>(S.candidateCrm.employerVacancyCompanyLink);
    byId.set(vacancyId, {
      vacancyId,
      title: nullableText(root.querySelector(S.candidateCrm.employerVacancyTitleText)),
      company: nullableText(root.querySelector(S.candidateCrm.employerVacancyCompany)),
      employerUrl: absoluteHhUrl(employerLink?.getAttribute("href"), base.url),
      address: nullableText(root.querySelector(S.candidateCrm.employerVacancyAddress)),
      responsibilitySnippet: nullableText(root.querySelector(S.candidateCrm.employerVacancyResponsibility)),
      requirementSnippet: nullableText(root.querySelector(S.candidateCrm.employerVacancyRequirement)),
      vacancyUrl: `https://hh.ru/vacancy/${vacancyId}`,
    });
  }
  const pageCount = pagerPageCount(documentRef);
  const next = documentRef.querySelector<HTMLElement>(S.candidateCrm.employerVacancyNextPage);
  const hasNextPage = page + 1 < pageCount || Boolean(next && next.getAttribute("aria-disabled") !== "true" && !next.hasAttribute("disabled"));
  const vacancyTabText = nullableText(documentRef.querySelector(S.candidateCrm.employerVacancyTab));
  const declaredVacancyCount = vacancyTabText ? numberFromText(vacancyTabText.replace(/\s/gu, ""), /(\d+)/u) : null;
  const pageText = contentText(documentRef.body);
  const hiddenByApplicant = roots.length === 0 && /(?:you have hidden (?:this )?employer['’]s vacancies|вы скрыли вакансии (?:этого|данного) работодателя|вакансии (?:этого|данного) работодателя (?:были )?скрыты)/iu.test(pageText);
  const explicitEmpty = Boolean(documentRef.querySelector(S.candidateCrm.employerVacancyEmpty));
  const availabilityState: Extract<HhCandidateCrmObservation, { surface: "employer_vacancies" }>["availabilityState"] = roots.length > 0
    ? "available"
    : hiddenByApplicant
      ? "hidden_by_applicant"
      : explicitEmpty || declaredVacancyCount === 0
        ? "empty"
        : "unknown";
  const partiallyRecognized = byId.size < roots.length;
  if (partiallyRecognized) base.diagnostics.push("employer_vacancies_partially_unrecognized");
  if (availabilityState === "hidden_by_applicant") base.diagnostics.push("employer_vacancies_hidden_by_applicant");
  if (availabilityState === "unknown") base.diagnostics.push("employer_vacancies_empty_state_unproven");
  return {
    ...base,
    surface: "employer_vacancies",
    completeness: partiallyRecognized || availabilityState === "hidden_by_applicant" || availabilityState === "unknown" ? "partial" : byId.size ? "complete" : "empty_confirmed",
    employerId,
    availabilityState,
    page,
    pageCount,
    hasNextPage,
    vacancies: [...byId.values()],
  };
}

async function hydrateEmployerVacancies(documentRef: Document): Promise<void> {
  await scrollDocumentToStableBottom(documentRef, () => documentRef.querySelectorAll(S.candidateCrm.employerVacancy).length);
}

async function scrollDocumentToStableBottom(documentRef: Document, count: () => number): Promise<void> {
  const windowRef = documentRef.defaultView;
  const scrolling = documentRef.scrollingElement ?? documentRef.documentElement;
  if (!windowRef || typeof windowRef.scrollBy !== "function" || !scrolling) return;
  const sleep = (milliseconds: number) => new Promise<void>((resolve) => windowRef.setTimeout(resolve, milliseconds));
  let previousCount = count();
  let stableRounds = 0;
  for (let iteration = 0; iteration < 30 && stableRounds < 4; iteration += 1) {
    windowRef.scrollBy(0, Math.max(650, Math.floor(windowRef.innerHeight * .85)));
    await sleep(350);
    const nextCount = count();
    stableRounds = nextCount === previousCount ? stableRounds + 1 : 0;
    previousCount = nextCount;
    const atBottom = scrolling.scrollHeight - scrolling.scrollTop - windowRef.innerHeight <= Math.max(24, windowRef.innerHeight * .08);
    if (atBottom && stableRounds >= 4) break;
  }
}

async function hydrateResumeHistory(documentRef: Document): Promise<void> {
  await scrollDocumentToStableBottom(documentRef, () => documentRef.querySelectorAll(S.candidateCrm.resumeHistoryCompany).length);
  const disclosures = [...documentRef.querySelectorAll<HTMLElement>(S.candidateCrm.resumeHistoryCompanyCount)].slice(0, 200)
    .filter((node) => node.tagName !== "A" || node.getAttribute("href") === "#" || node.getAttribute("href") === null)
    .filter((node) => !nullableText(node.closest(S.candidateCrm.resumeHistoryCompany)?.querySelector(S.candidateCrm.resumeHistoryCompanyTime)));
  if (!disclosures.length) return;
  for (const disclosure of disclosures) disclosure.click();
  const windowRef = documentRef.defaultView;
  if (windowRef) await new Promise<void>((resolve) => windowRef.setTimeout(resolve, 350));
}

type ChatIndexDomSnapshot = {
  chatId: string;
  title: string | null;
  subtitle: string | null;
  lastMessageAt: string | null;
  lastMessageText: string | null;
};

async function hydrateChatIndex(documentRef: Document): Promise<{ chats: ChatIndexDomSnapshot[]; complete: boolean }> {
  const chats = new Map<string, ChatIndexDomSnapshot>();
  const capture = () => {
    for (const node of documentRef.querySelectorAll<HTMLAnchorElement>(S.candidateCrm.chatListItem)) {
      const chatId = node.getAttribute("href")?.match(/\/chat\/(\d+)/u)?.[1];
      if (!chatId) continue;
      const timeNode = node.querySelector<HTMLElement>(S.candidateCrm.chatListTime);
      chats.set(chatId, {
        chatId,
        title: nullableText(node.querySelector(S.candidateCrm.chatListTitle)),
        subtitle: nullableText(node.querySelector(S.candidateCrm.chatListSubtitle)),
        lastMessageAt: machineTimestamp(timeNode) ?? parseHhChatActivityDateLabel(nullableText(timeNode), new Date().toISOString()),
        lastMessageText: nullableText(node),
      });
    }
  };
  capture();
  const windowRef = documentRef.defaultView;
  const seed = documentRef.querySelector<HTMLElement>(S.candidateCrm.chatListItem);
  const scrolling = scrollContainer(seed, documentRef);
  if (!windowRef) return { chats: [...chats.values()], complete: false };
  const sleep = (milliseconds: number) => new Promise<void>((resolve) => windowRef.setTimeout(resolve, milliseconds));
  if (!scrolling || scrolling.scrollHeight <= scrolling.clientHeight + 1) {
    let stableRounds = 0;
    let previousCount = chats.size;
    while (stableRounds < 4) {
      await sleep(250);
      capture();
      stableRounds = chats.size === previousCount ? stableRounds + 1 : 0;
      previousCount = chats.size;
    }
    return { chats: [...chats.values()], complete: chats.size > 0 };
  }
  let stableRounds = 0;
  let previousCount = chats.size;
  for (let iteration = 0; iteration < 200 && stableRounds < 4; iteration += 1) {
    scrolling.scrollTop = scrolling.scrollHeight;
    scrolling.dispatchEvent(new Event("scroll", { bubbles: true }));
    await sleep(250);
    capture();
    stableRounds = chats.size === previousCount ? stableRounds + 1 : 0;
    previousCount = chats.size;
  }
  const atBottom = scrolling.scrollHeight - scrolling.scrollTop - scrolling.clientHeight <= 4;
  return { chats: [...chats.values()], complete: atBottom && stableRounds >= 4 };
}

async function hydrateChatHistory(documentRef: Document, includeAllHistory: boolean): Promise<boolean> {
  const windowRef = documentRef.defaultView;
  const seed = documentRef.querySelector<HTMLElement>(S.candidateCrm.chatMessage);
  const scrolling = scrollContainer(seed, documentRef);
  if (!windowRef) return false;
  const sleep = (milliseconds: number) => new Promise<void>((resolve) => windowRef.setTimeout(resolve, milliseconds));
  const count = () => documentRef.querySelectorAll(S.candidateCrm.chatMessage).length;
  let previousCount = count();
  let stableRounds = 0;
  if (!scrolling || scrolling.scrollHeight <= scrolling.clientHeight + 1) {
    while (stableRounds < 4) {
      await sleep(250);
      const nextCount = count();
      stableRounds = nextCount === previousCount ? stableRounds + 1 : 0;
      previousCount = nextCount;
    }
    return previousCount > 0;
  }
  const limit = includeAllHistory ? 200 : 24;
  for (let iteration = 0; iteration < limit && stableRounds < 4; iteration += 1) {
    scrolling.scrollTop = 0;
    scrolling.dispatchEvent(new Event("scroll", { bubbles: true }));
    await sleep(250);
    const nextCount = count();
    stableRounds = nextCount === previousCount ? stableRounds + 1 : 0;
    previousCount = nextCount;
  }
  return scrolling.scrollTop <= 1 && stableRounds >= 4;
}

function scrollContainer(seed: HTMLElement | null, documentRef: Document): HTMLElement | null {
  for (let node = seed?.parentElement ?? null; node; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight + 1) return node;
  }
  const scrolling = documentRef.scrollingElement;
  return scrolling && "scrollTop" in scrolling ? scrolling as HTMLElement : null;
}

async function readProfile(documentRef: Document, base: CommonBase, fetcher?: HhCandidateCrmFetch): Promise<Extract<HhCandidateCrmObservation, { surface: "profile" }>> {
  const languageExpand = documentRef.querySelector<HTMLElement>(S.candidateCrm.profileLanguageExpand);
  if (languageExpand && languageExpand.getAttribute("aria-expanded") !== "true") {
    languageExpand.click();
    const windowRef = documentRef.defaultView;
    if (windowRef) await new Promise<void>((resolve) => windowRef.setTimeout(resolve, 350));
  }
  const resumeHashes = readResumeCards(documentRef, base.url, {}, false).map((resume) => resume.resumeHash);
  const { artifacts, artifactsObserved, suitableVacancies, suitableVacanciesObserved } = await readProfileShards(fetcher, base, resumeHashes);
  const resumes = readResumeCards(documentRef, base.url, suitableVacancies, suitableVacanciesObserved);
  const avatar = documentRef.querySelector<HTMLImageElement>(S.candidateCrm.profileAvatar);
  const profileNameNode = documentRef.querySelector(S.candidateCrm.profileName) ?? documentRef.querySelector("main h1, h1");
  const profileName = nullableText(profileNameNode)
    ?? nullableText(documentRef.querySelector("main h1, h1"));
  const responseActivityText = nullableText(documentRef.querySelector(S.candidateCrm.profileResponseActivity));
  const presence = (selector: string) => documentRef.querySelector(selector) !== null;
  const contacts = [...documentRef.querySelectorAll<HTMLElement>(S.candidateCrm.profileContact)].map((node) => ({
    kind: node.getAttribute("data-qa")?.replace("profile-contact-item-", "") || "unknown",
    value: text(node),
    href: safeContactHref(node.closest("a")?.getAttribute("href") ?? node.querySelector("a")?.getAttribute("href")),
  })).filter((contact) => contact.value);
  return {
    ...base,
    status: profileName ? base.status : "parse_failed",
    completeness: base.diagnostics.length || !profileName ? "partial" : "complete",
    surface: "profile",
    profile: {
      fieldPresence: {
        name: Boolean(profileNameNode),
        avatarUrl: Boolean(avatar),
        canChangeAvatar: Boolean(avatar || presence(S.candidateCrm.profileAvatarInput)),
        jobSearchStatus: presence(S.candidateCrm.profileJobSearchStatus),
        responseActivityText: presence(S.candidateCrm.profileResponseActivity),
        responseStreakCount: presence(S.candidateCrm.profileResponseActivity),
        residenceText: presence(S.candidateCrm.profileResidence),
        searchAreaText: presence(S.candidateCrm.profileSearchArea),
        contacts: presence(S.candidateCrm.profileContact),
        experience: presence(S.candidateCrm.profileExperience),
        education: presence(S.candidateCrm.profileEducation),
        languages: presence(S.candidateCrm.profileLanguage),
        vehicle: presence(S.candidateCrm.profileVehicle),
        skillsMethods: presence(S.candidateCrm.profileSkillsMethod),
        artifacts: artifactsObserved,
      },
      name: profileName,
      avatarUrl: safeContactHref(avatar?.getAttribute("src")),
      canChangeAvatar: documentRef.querySelector(S.candidateCrm.profileAvatarInput) !== null,
      jobSearchStatus: nullableText(documentRef.querySelector(S.candidateCrm.profileJobSearchStatus)),
      responseActivityText,
      responseStreakCount: numericTokens(responseActivityText)[0] ?? null,
      residenceText: nullableText(documentRef.querySelector(S.candidateCrm.profileResidence)),
      searchAreaText: nullableText(documentRef.querySelector(S.candidateCrm.profileSearchArea)),
      contacts,
      experience: texts(documentRef, S.candidateCrm.profileExperience),
      education: texts(documentRef, S.candidateCrm.profileEducation),
      languages: texts(documentRef, S.candidateCrm.profileLanguage),
      vehicle: uniqueTexts(documentRef, S.candidateCrm.profileVehicle),
      skillsMethods: uniqueTexts(documentRef, S.candidateCrm.profileSkillsMethod),
      artifacts,
    },
    resumes,
  };
}

function readResumes(documentRef: Document, base: CommonBase): Extract<HhCandidateCrmObservation, { surface: "resumes" }> {
  const cardRoots = [...documentRef.querySelectorAll(S.candidateCrm.profileResume)];
  const resumes = readResumeCards(documentRef, base.url, {}, false);
  const pageRootFound = documentRef.querySelector(S.candidateCrm.resumesPageRoot) !== null
    && documentRef.querySelector(S.candidateCrm.resumesPageTitle) !== null;
  const orphanResumeLink = [...documentRef.querySelectorAll(S.candidateCrm.profileResumeCardLink)]
    .some((link) => !link.closest(S.candidateCrm.profileResume));
  if (!pageRootFound) base.diagnostics.push("resumes_page_root_missing");
  if (orphanResumeLink) base.diagnostics.push("resumes_card_root_unrecognized");
  const partiallyRecognized = resumes.length < cardRoots.length;
  if (partiallyRecognized) base.diagnostics.push("resumes_cards_partially_unrecognized");
  const recognized = pageRootFound && !orphanResumeLink;
  const emptyConfirmed = resumes.length === 0 && Boolean(
    documentRef.querySelector(S.candidateCrm.resumesEmpty)
    || RESUMES_EMPTY_PATTERN.test(nullableText(documentRef.querySelector(S.candidateCrm.resumesPageRoot)) ?? ""),
  );
  if (recognized && resumes.length === 0 && !emptyConfirmed) base.diagnostics.push("resumes_empty_state_unproven");
  return {
    ...base,
    status: recognized ? base.status : "parse_failed",
    surface: "resumes",
    completeness: !recognized || partiallyRecognized || resumes.length === 0 && !emptyConfirmed ? "partial" : resumes.length ? "complete" : "empty_confirmed",
    resumes,
  };
}

function readResumeCards(documentRef: Document, baseUrl: string, suitableVacancies: Record<string, number>, suitableVacanciesObserved = true): HhResumeSummary[] {
  return [...documentRef.querySelectorAll(S.candidateCrm.profileResume)].flatMap((root) => {
    const card = root.querySelector<HTMLAnchorElement>(S.candidateCrm.profileResumeCardLink);
    const href = absoluteHhUrl(card?.getAttribute("href"), baseUrl);
    const resumeHash = card?.getAttribute("data-qa")?.match(/resume-card-link-([A-Za-z0-9_-]+)/u)?.[1]
      ?? href?.match(/\/resume\/([A-Za-z0-9_-]+)/u)?.[1];
    if (!resumeHash || !href) return [];
    const history = root.querySelector<HTMLAnchorElement>(S.candidateCrm.profileResumeHistoryLink);
    const viewsNode = root.querySelector(S.candidateCrm.profileResumeViews);
    const invitationsNode = root.querySelector(S.candidateCrm.profileResumeInvitations);
    const statisticsNode = root.querySelector(S.candidateCrm.profileResumeStatistics);
    const suitableVacanciesNode = root.querySelector(S.candidateCrm.profileResumeSuitableVacancies);
    const viewsText = nullableText(viewsNode);
    const invitationsText = nullableText(invitationsNode);
    const statisticsText = nullableText(statisticsNode);
    const detailParts = [...root.querySelectorAll(S.candidateCrm.profileResumeDetails)].map(text).filter(Boolean);
    const detailsText = resumeDetailsText(root);
    const suitableFromDom = numberFromText(nullableText(suitableVacanciesNode), /(\d[\d\s]*)/u);
    const suitableVacancyCount = suitableVacancies[resumeHash] ?? suitableFromDom;
    const salary = resumeDesiredSalary(detailsText);
    const actionsAvailable = [...root.querySelectorAll(S.candidateCrm.profileResumeAction)].flatMap((node) => {
      const key = node.getAttribute("data-qa");
      return key && key.length <= 160 ? [key] : [];
    });
    const recommendationNode = root.querySelector(S.candidateCrm.profileResumeRecommendation);
    const recommendationAction = root.querySelector(S.candidateCrm.profileResumeRecommendationAction)?.getAttribute("data-qa") ?? null;
    const metrics = resumeMetrics(statisticsText, viewsText, invitationsText, suitableVacancyCount, {
      statistics: statisticsNode !== null,
      views: viewsNode !== null,
      invitations: invitationsNode !== null,
      suitableVacancies: suitableVacanciesObserved || suitableVacanciesNode !== null,
    });
    return [{
      fieldPresence: {
        providerPresence: true,
        numericId: /[?&](?:resumeId|id)=\d+/u.test(href),
        title: root.querySelector(S.candidateCrm.profileResumeTitle) !== null,
        historyUrl: Boolean(history),
        viewsText: viewsNode !== null,
        invitationsText: invitationsNode !== null,
        upkeepText: root.querySelector(S.candidateCrm.profileResumeUpkeep) !== null,
        detailsText: root.querySelector(S.candidateCrm.profileResumeDetails) !== null,
        detailParts: root.querySelector(S.candidateCrm.profileResumeDetails) !== null,
        employmentTypes: root.querySelector(S.candidateCrm.profileResumeDetails) !== null,
        desiredSalaryAmount: root.querySelector(S.candidateCrm.profileResumeDetails) !== null,
        desiredSalaryCurrency: root.querySelector(S.candidateCrm.profileResumeDetails) !== null,
        desiredAreaText: root.querySelector(S.candidateCrm.profileResumeDetails) !== null,
        recommendationText: Boolean(recommendationNode || recommendationAction),
        recommendationKind: Boolean(recommendationNode || recommendationAction),
        suitableVacancyCount: suitableVacanciesObserved || suitableVacanciesNode !== null,
        hasRecommendations: Boolean(recommendationNode || recommendationAction),
        actionsAvailable: root.querySelector(S.candidateCrm.profileResumeAction) !== null,
        metrics: metrics.length > 0,
      },
      providerPresence: "listed",
      resumeHash,
      numericId: href.match(/[?&](?:resumeId|id)=(\d+)/u)?.[1] ?? null,
      title: text(root.querySelector(S.candidateCrm.profileResumeTitle)),
      url: href,
      historyUrl: absoluteHhUrl(history?.getAttribute("href"), baseUrl),
      viewsText,
      invitationsText,
      upkeepText: nullableText(root.querySelector(S.candidateCrm.profileResumeUpkeep)),
      detailsText,
      detailParts,
      employmentTypes: resumeEmploymentTypes(detailsText),
      desiredSalaryAmount: salary.amount,
      desiredSalaryCurrency: salary.currency,
      desiredAreaText: resumeDesiredArea(detailParts),
      recommendationText: nullableText(recommendationNode),
      recommendationKind: recommendationAction?.replace(/^resume-(?:recommendations?__button_|recommendation-)/u, "") ?? null,
      suitableVacancyCount,
      hasRecommendations: Boolean(recommendationAction),
      actionsAvailable: [...new Set(actionsAvailable)],
      metrics,
    }];
  });
}

async function readProfileShards(fetcher: HhCandidateCrmFetch | undefined, base: CommonBase, resumeHashes: readonly string[]): Promise<{
  artifacts: Extract<HhCandidateCrmObservation, { surface: "profile" }>["profile"]["artifacts"];
  suitableVacancies: Record<string, number>;
  artifactsObserved: boolean;
  suitableVacanciesObserved: boolean;
}> {
  const artifacts: Extract<HhCandidateCrmObservation, { surface: "profile" }>["profile"]["artifacts"] = [];
  const suitableVacancies: Record<string, number> = {};
  let artifactsObserved = false;
  let suitableVacanciesObserved = false;
  if (!fetcher) return { artifacts, suitableVacancies, artifactsObserved, suitableVacanciesObserved };
  try {
    const root = record(await fetchJson(fetcher, PROFILE_ARTIFACTS_API));
    const images = array(root.images);
    artifactsObserved = true;
    for (const candidate of images.slice(0, 500)) {
      const artifact = record(candidate, true);
      const artifactId = scalarId(artifact.id);
      if (!artifactId) continue;
      artifacts.push({
        artifactId,
        state: optionalText(artifact.state),
        type: optionalText(artifact.type),
        artifactType: optionalText(artifact.artifactType),
        bigUrl: safeContactHref(optionalText(artifact.big)),
        largeUrl: safeContactHref(optionalText(artifact.large)),
        previewUrl: safeContactHref(optionalText(artifact.preview)),
        avatarUrl: safeContactHref(optionalText(artifact.avatar)),
        createdAt: timestampOrNull(artifact.creationTime),
      });
    }
  } catch {
    base.diagnostics.push("profile_artifacts_shard_unavailable");
  }
  try {
    const target = new URL(PROFILE_SUITABLE_VACANCIES_API);
    for (const resumeHash of resumeHashes.slice(0, 500)) target.searchParams.append("hashes", resumeHash);
    const counters = resumeHashes.length ? record(record(await fetchJson(fetcher, target.toString())).counters) : {};
    suitableVacanciesObserved = resumeHashes.length > 0;
    for (const [resumeHash, value] of Object.entries(counters).slice(0, 500)) {
      if (/^[A-Za-z0-9_-]{1,160}$/u.test(resumeHash) && Number.isSafeInteger(value) && Number(value) >= 0) suitableVacancies[resumeHash] = Number(value);
    }
  } catch {
    base.diagnostics.push("profile_suitable_vacancies_shard_unavailable");
  }
  return { artifacts, suitableVacancies, artifactsObserved, suitableVacanciesObserved };
}

function readNegotiations(documentRef: Document, command: HhCollectCandidateCrmCommand, base: CommonBase): Extract<HhCandidateCrmObservation, { surface: "negotiations" }> {
  const page = command.page ?? pageFromUrl(base.url);
  const route = new URL(base.url);
  const filter = route.searchParams.get("filter");
  const providerStateFilter = route.searchParams.get("state") || null;
  const initialState = readInitialState(documentRef);
  const negotiationsState = record(initialState.applicantNegotiations, true);
  const topics = Array.isArray(negotiationsState.topicList) ? negotiationsState.topicList.slice(0, 1_000).map((topic) => record(topic)) : [];
  const topicsByVacancy = new Map<string, Record<string, unknown>>();
  const ambiguousTopicVacancies = new Set<string>();
  for (const topic of topics) {
    const vacancyId = idOrNull(topic.vacancyId);
    if (!vacancyId || ambiguousTopicVacancies.has(vacancyId)) continue;
    if (topicsByVacancy.has(vacancyId)) {
      topicsByVacancy.delete(vacancyId);
      ambiguousTopicVacancies.add(vacancyId);
    } else topicsByVacancy.set(vacancyId, topic);
  }
  const statePageCount = typeof negotiationsState.pageCount === "string" && /^\d{1,4}$/u.test(negotiationsState.pageCount)
    ? Number(negotiationsState.pageCount)
    : negotiationsState.pageCount;
  const pageCount = boundedInteger(statePageCount, pagerPageCount(documentRef));
  const listRoot = documentRef.querySelector(S.candidateCrm.negotiationsList);
  const roots = listRoot ? [...listRoot.querySelectorAll(S.candidateCrm.negotiationsItem)] : [];
  const tabs = [...documentRef.querySelectorAll(S.candidateCrm.negotiationsTab)].flatMap((node) => {
    const dataQa = node.getAttribute("data-qa") ?? "";
    const key = dataQa.match(/^tab_filter_([A-Za-z0-9_-]+)/u)?.[1];
    if (!key) return [];
    const label = text(node);
    const href = node.closest("a")?.getAttribute("href") ?? node.getAttribute("href");
    return [{
      key,
      label,
      count: numericTokens(label)[0] ?? null,
      selected: node.getAttribute("aria-selected") === "true",
      url: absoluteHhUrl(href, base.url),
    }];
  });
  const items = roots.flatMap((root) => {
    const vacancyNode = root.querySelector(S.candidateCrm.negotiationsVacancy);
    const vacancyLink = vacancyNode?.closest("a");
    const linkedVacancyUrl = absoluteHhUrl(vacancyLink?.getAttribute("href"), base.url);
    const linkedVacancyId = linkedVacancyUrl?.match(/\/vacancy\/(\d+)/u)?.[1] ?? null;
    const topic = (linkedVacancyId ? topicsByVacancy.get(linkedVacancyId) : undefined) ?? {};
    const vacancyId = linkedVacancyId ?? idOrNull(topic.vacancyId);
    const vacancyUrl = linkedVacancyUrl ?? (vacancyId ? `https://hh.ru/vacancy/${vacancyId}` : null);
    if (!vacancyId || !vacancyUrl) return [];
    const companyNode = root.querySelector(S.candidateCrm.negotiationsCompany);
    const companyLink = companyNode?.closest("a");
    const employerUrl = absoluteHhUrl(companyLink?.getAttribute("href"), base.url);
    const activityNode = root.querySelector(S.candidateCrm.negotiationsDate);
    const activityLabel = nullableText(activityNode);
    const stateNode = root.querySelector(S.candidateCrm.negotiationsState);
    const stateQa = stateNode?.getAttribute("data-qa") ?? "";
    const statisticsNode = root.querySelector(S.candidateCrm.negotiationsEmployerStatistics);
    const statistics = nullableText(statisticsNode);
    const activityText = normalizeText(root.textContent).match(/(?:был(?:а)?\s+онлайн|офлайн)[^\n]*?(?=разбирает|оставить|перейти|усилить|отказаться|удалить|$)/iu)?.[0]?.trim() ?? null;
    const applicantStateInfo = record(topic.applicantStateInfo, true);
    const topicHas = (field: string) => Object.hasOwn(topic, field);
    const openChat = root.querySelector(S.candidateCrm.negotiationsOpenChat);
    const responseSummaryNode = root.querySelector(S.candidateCrm.negotiationsResponseSummary);
    const actionNodes = [...root.querySelectorAll(S.candidateCrm.negotiationsAction)];
    const topicChatId = idOrNull(topic.chatId);
    const archived = booleanOrNull(topic.archived) ?? (filter === "archived" || /negotiations-item-archived/u.test(stateQa));
    const deleted = booleanOrNull(topic.deleted) ?? (filter === "deleted" || /negotiations-item-deleted/u.test(stateQa));
    return [{
      fieldPresence: {
        negotiationTopicId: topicHas("id"),
        vacancyId: linkedVacancyId !== null || topicHas("vacancyId"),
        vacancyTitle: vacancyNode !== null,
        vacancyUrl: vacancyLink !== null || vacancyId !== null,
        employerId: employerUrl !== null || topicHas("employerId"),
        employerName: companyNode !== null,
        employerUrl: companyLink !== null,
        chatId: topicHas("chatId"),
        resumeId: topicHas("resumeId"),
        state: stateNode !== null,
        providerState: topicHas("lastState") || stateNode !== null,
        providerSubState: topicHas("applicantSubState") || topicHas("lastSubState"),
        funnelStage: Object.hasOwn(applicantStateInfo, "funnelStageKey"),
        initialTopicType: topicHas("initialTopicType"),
        currentTopicType: topicHas("currentTopicType"),
        topicSource: topicHas("topicSource"),
        availableTransitions: topicHas("availableTransitions"),
        videoInterviewState: topicHas("videoInterviewState"),
        applicantQuestionState: topicHas("applicantQuestionState"),
        createdAt: topicHas("creationTime"),
        activityAt: topicHas("lastModified") || activityNode !== null,
        activityLabel: activityNode !== null,
        employerActivityText: activityText !== null,
        responseRatePercent: statisticsNode !== null,
        hasChat: openChat !== null || topicHas("chatId"),
        hasText: topicHas("hasText"),
        hasNewMessages: topicHas("hasNewMessages"),
        viewedByOpponent: topicHas("viewedByOpponent"),
        hasResponseLetter: topicHas("hasResponseLetter"),
        archived: topicHas("archived") || filter === "archived" || /negotiations-item-archived/u.test(stateQa),
        deleted: topicHas("deleted") || filter === "deleted" || /negotiations-item-deleted/u.test(stateQa),
        responseSummary: responseSummaryNode !== null,
        actionsAvailable: actionNodes.length > 0,
        conversationMessagesCount: topicHas("conversationMessagesCount"),
      },
      negotiationTopicId: idOrNull(topic.id),
      vacancyId,
      vacancyTitle: text(vacancyNode),
      vacancyUrl,
      employerId: employerUrl?.match(/\/employer\/(\d+)/u)?.[1] ?? idOrNull(topic.employerId),
      employerName: nullableText(companyNode),
      employerUrl,
      chatId: idOrNull(topic.chatId),
      resumeId: idOrNull(topic.resumeId),
      state: nullableText(stateNode),
      providerState: optionalText(topic.lastState) ?? stateNode?.getAttribute("data-qa") ?? null,
      providerSubState: optionalText(topic.applicantSubState) ?? optionalText(topic.lastSubState),
      funnelStage: optionalText(applicantStateInfo.funnelStageKey),
      initialTopicType: optionalText(topic.initialTopicType),
      currentTopicType: optionalText(topic.currentTopicType),
      topicSource: optionalText(topic.topicSource),
      availableTransitions: boundedTextArray(topic.availableTransitions),
      videoInterviewState: optionalText(topic.videoInterviewState),
      applicantQuestionState: optionalText(topic.applicantQuestionState),
      createdAt: timestampOrNull(topic.creationTime),
      activityAt: timestampOrNull(topic.lastModified) ?? (activityLabel ? parseHhDateLabel(activityLabel, base.observedAt) : null),
      activityLabel,
      employerActivityText: activityText,
      responseRatePercent: statistics && statistics.match(/(\d{1,3})\s*%/u)?.[1] !== undefined
        ? Math.min(100, Number(statistics.match(/(\d{1,3})\s*%/u)![1]))
        : null,
      hasChat: openChat !== null || topicChatId !== null,
      hasText: booleanOrNull(topic.hasText),
      hasNewMessages: booleanOrNull(topic.hasNewMessages),
      viewedByOpponent: booleanOrNull(topic.viewedByOpponent),
      hasResponseLetter: booleanOrNull(topic.hasResponseLetter),
      archived,
      deleted,
      responseSummary: nullableText(responseSummaryNode),
      actionsAvailable: actionNodes.flatMap((node) => {
        const dataQa = node.getAttribute("data-qa");
        return dataQa && dataQa.length <= 160 ? [dataQa] : [];
      }),
      conversationMessagesCount: nonnegativeIntegerOrNull(topic.conversationMessagesCount),
    }];
  });
  if (!listRoot) base.diagnostics.push("negotiations_list_root_missing");
  if (items.length < roots.length) base.diagnostics.push("negotiations_items_partially_unrecognized");
  if (ambiguousTopicVacancies.size) base.diagnostics.push("negotiations_topic_join_ambiguous");
  const emptyStateText = listRoot && roots.length === 0 ? nullableText(listRoot.querySelector(S.candidateCrm.negotiationsEmpty)) ?? nullableText(listRoot) : null;
  const emptyConfirmed = roots.length === 0 && Boolean(
    listRoot?.matches(S.candidateCrm.negotiationsEmpty)
    || listRoot?.querySelector(S.candidateCrm.negotiationsEmpty)
    || NEGOTIATIONS_EMPTY_PATTERN.test(emptyStateText ?? ""),
  );
  if (listRoot && roots.length === 0 && !emptyConfirmed) base.diagnostics.push("negotiations_empty_state_unproven");
  const partiallyRecognized = items.length < roots.length || ambiguousTopicVacancies.size > 0;
  return {
    ...base,
    status: listRoot ? base.status : "parse_failed",
    completeness: !listRoot || partiallyRecognized || roots.length === 0 && !emptyConfirmed ? "partial" : roots.length ? "complete" : "empty_confirmed",
    surface: "negotiations",
    filter,
    providerStateFilter,
    listRootFound: Boolean(listRoot),
    emptyStateText,
    tabs,
    page,
    pageCount,
    nextPageUrl: nextPageUrl(base.url, page, pageCount),
    items,
  };
}

function readResumeHistory(documentRef: Document, command: HhCollectCandidateCrmCommand, base: CommonBase): Extract<HhCandidateCrmObservation, { surface: "resume_history" }> {
  const resumeHash = command.resumeHash ?? new URL(base.url).searchParams.get("resumeHash") ?? "unknown";
  const page = command.page ?? pageFromUrl(base.url);
  const pageCount = pagerPageCount(documentRef);
  const viewsText = nullableText(documentRef.querySelector(S.candidateCrm.resumeHistoryViewsText));
  const counts = resumeViewCounts(viewsText);
  const emptyStateText = nullableText(documentRef.querySelector(S.candidateCrm.resumeHistoryEmpty));
  const days = outermostNodes([...documentRef.querySelectorAll(S.candidateCrm.resumeHistoryDay)]).map((day) => {
    const dateLabel = normalizeText(day.textContent).match(HH_DATE_LABEL_PATTERN)?.[1] ?? "unknown";
    const views = outermostNodes([...day.querySelectorAll(S.candidateCrm.resumeHistoryCompany)]).map((company) => {
      const link = company.querySelector("a[href*='/employer/']");
      const employerUrl = absoluteHhUrl(link?.getAttribute("href"), base.url);
      const countText = nullableText(company.querySelector(S.candidateCrm.resumeHistoryCompanyCount));
      const timeText = nullableText(company.querySelector(S.candidateCrm.resumeHistoryCompanyTime));
      const count = Math.min(10_000, Math.max(1, Number(countText?.match(/(\d+)/u)?.[1] ?? 1)));
      const times = [...(timeText ?? "").matchAll(/(?:^|\D)(\d{1,2}:\d{2})(?=\D|$)/gu)].map((match) => match[1]!).slice(0, count);
      return {
        employerId: employerUrl?.match(/\/employer\/(\d+)/u)?.[1] ?? null,
        employerName: normalizeText(link?.textContent || company.textContent).replace(/,\s*$/u, ""),
        employerUrl,
        count,
        time: times[0] ?? null,
        times,
        timeRaw: timeText,
      };
    });
    return { date: parseHhDateLabel(dateLabel, base.observedAt), dateLabel, views };
  });
  const hasUnrecognizedDate = days.some((day) => day.date === null);
  if (hasUnrecognizedDate) base.diagnostics.push("resume_history_date_unrecognized");
  return {
    ...base,
    completeness: hasUnrecognizedDate ? "partial" : days.length ? "complete" : emptyStateText || counts.totalViews === 0 ? "empty_confirmed" : "partial",
    surface: "resume_history",
    resumeHash,
    resumeTitle: nullableText(documentRef.querySelector(S.candidateCrm.resumeHistoryTitle)),
    newViews: counts.newViews,
    totalViews: counts.totalViews,
    page,
    pageCount,
    nextPageUrl: nextPageUrl(base.url, page, pageCount),
    days,
  };
}

function outermostNodes(nodes: Element[]): Element[] {
  return nodes.filter((node, index) => !nodes.some((other, otherIndex) => otherIndex !== index && other.contains(node)));
}

async function readChatIndexApi(fetcher: HhCandidateCrmFetch, command: HhCollectCandidateCrmCommand, base: CommonBase): Promise<Extract<HhCandidateCrmObservation, { surface: "chat_index" }>> {
  const page = command.page ?? 0;
  const response = await fetchJson(fetcher, `${CHAT_API}/chats?filterUnread=false&filterHasTextMessage=false&page=${page}&do_not_track_session_events=true`);
  const root = record(response);
  const chats = record(root.chats);
  const display = record(root.chatsDisplayInfo, true);
  let invalidUnreadCounts = 0;
  const items = array(chats.items).map((candidate): HhChatIndexItem => {
    const item = record(candidate);
    const chatId = id(item.id);
    const lastMessage = record(item.lastMessage, true);
    const info = record(display[chatId], true);
    const resources = resourceIds(item.resources);
    const participantDisplay = record(lastMessage.participantDisplay, true);
    const subtitle = optionalText(info.subtitle);
    const unreadCount = nonnegativeIntegerOrNull(item.unreadCount);
    if (unreadCount === null) invalidUnreadCounts += 1;
    return {
      chatId,
      conversationType: optionalText(item.type) ?? "unknown",
      currentParticipantId: id(item.currentParticipantId),
      title: optionalText(info.title),
      subtitle,
      unreadCount: unreadCount ?? 0,
      lastMessageAt: timestampOrNull(lastMessage.creationTime),
      lastMessageText: boundedText(lastMessage.text),
      vacancyId: resources.VACANCY?.[0] ?? null,
      resumeId: resources.RESUME?.[0] ?? null,
      negotiationTopicId: resources.NEGOTIATION_TOPIC?.[0] ?? null,
      hasAutomationSignal: participantDisplay.isBot === true || automationKind(`${subtitle ?? ""} ${optionalText(participantDisplay.name) ?? ""}`) !== null,
    };
  });
  const total = nonnegativeIntegerOrNull(chats.found);
  const hasNextPage = chats.hasNextPage === true;
  const providerPage = boundedInteger(chats.page, page);
  const pageCount = Math.max(1, boundedInteger(chats.pages, 1));
  const pageMismatch = providerPage !== page;
  const paginationIncoherent = hasNextPage !== (providerPage + 1 < pageCount);
  if (pageMismatch) base.diagnostics.push("chat_index_page_mismatch");
  if (paginationIncoherent) base.diagnostics.push("chat_index_pagination_incoherent");
  if (total === null) base.diagnostics.push("chat_index_total_unproven");
  if (invalidUnreadCounts) base.diagnostics.push("chat_index_unread_count_unproven");
  const emptyConfirmed = items.length === 0 && total === 0 && !hasNextPage;
  if (items.length === 0 && !emptyConfirmed) base.diagnostics.push("chat_index_empty_state_unproven");
  return {
    ...base,
    completeness: pageMismatch || paginationIncoherent || total === null || invalidUnreadCounts > 0 ? "partial" : items.length ? "complete" : emptyConfirmed ? "empty_confirmed" : "partial",
    surface: "chat_index",
    page: providerPage,
    pageCount,
    total,
    hasNextPage,
    chats: items,
  };
}

async function readChatApi(fetcher: HhCandidateCrmFetch, command: HhCollectCandidateCrmCommand, base: CommonBase): Promise<HhChatObservation> {
  const chatId = command.chatId!;
  const currentParticipantId = command.applicantId!;
  let cursor: string | null = command.historyBeforeMessageId ?? null;
  let hasMore = true;
  let pages = 0;
  let historyComplete = false;
  let historyStopReason: "page_limit" | "message_limit" | "pagination_stalled" | null = null;
  const rawMessages = new Map<string, Record<string, unknown>>();
  const participants = new Map<string, Record<string, unknown>>();
  const resourceCatalog = new Map<string, Record<string, unknown>>();
  let chatRecord: Record<string, unknown> = {};
  let negotiationTopics: Record<string, unknown> = {};
  let missingResources: Record<string, string[]> = {};
  let chatResourceLinks: Record<string, string[]> = {};
  let chatStates: Record<string, unknown> = {};
  let callAvailable: boolean | null = null;
  let currentParticipantProven = false;
  let chatResourcesPresent = false;
  let missingResourcesPresent = false;
  let resourcesPresent = false;
  let participantsPresent = false;
  let negotiationTopicsPresent = false;
  let resumeHashByIdPresent = false;
  let writeMessageStatePresent = false;
  let responseReminderStatePresent = false;
  let sendFileStatePresent = false;
  let callAvailablePresent = false;

  while (hasMore) {
    if (pages >= MAX_CHAT_MESSAGE_PAGES) {
      historyStopReason = "page_limit";
      break;
    }
    if (rawMessages.size >= MAX_MESSAGES) {
      historyStopReason = "message_limit";
      break;
    }
    const params = new URLSearchParams({ chatId });
    // First page without this opt-out is HH's ordinary "opened chat" read. Older
    // pages are history only and must not emit another open event.
    if (command.markAsRead !== true || cursor) params.set("do_not_track_session_events", "true");
    if (cursor) params.set("lastMessageId", cursor);
    else params.set("applicantId", currentParticipantId);
    const payload = record(await fetchJson(fetcher, `${CHAT_API}/chat_data?${params.toString()}`));
    pages += 1;
    const pageChat = record(payload.chat);
    if (idOrNull(pageChat.id) !== chatId) throw new Error("candidate_crm_chat_identity_mismatch");
    const pageCurrentParticipantId = idOrNull(pageChat.currentParticipantId);
    if (pageCurrentParticipantId !== null && pageCurrentParticipantId !== currentParticipantId) throw new Error("candidate_crm_chat_participant_identity_mismatch");
    if (pageCurrentParticipantId === currentParticipantId) currentParticipantProven = true;
    if (pages === 1) chatRecord = pageChat;
    const resources = record(payload.resources, true);
    chatResourcesPresent ||= Object.hasOwn(pageChat, "resources");
    missingResourcesPresent ||= Object.hasOwn(payload, "missingResources");
    resourcesPresent ||= Object.hasOwn(payload, "resources");
    participantsPresent ||= Object.hasOwn(resources, "participants");
    negotiationTopicsPresent ||= Object.hasOwn(resources, "negotiation_topics");
    resumeHashByIdPresent ||= Object.hasOwn(resources, "resumeHashById");
    missingResources = mergeResourceIdMaps(missingResources, resourceIds(payload.missingResources));
    chatResourceLinks = mergeResourceIdMaps(chatResourceLinks, resourceIds(pageChat.resources));
    const pageChatStates = record(payload.chatStates, true);
    writeMessageStatePresent ||= Object.hasOwn(pageChatStates, "writeMessageState");
    responseReminderStatePresent ||= Object.hasOwn(pageChatStates, "responseReminderState");
    sendFileStatePresent ||= Object.hasOwn(pageChatStates, "sendFileState");
    chatStates = { ...chatStates, ...pageChatStates };
    callAvailablePresent ||= Object.hasOwn(payload, "callAvailable");
    if (typeof payload.callAvailable === "boolean") callAvailable = payload.callAvailable;
    negotiationTopics = { ...negotiationTopics, ...record(resources.negotiation_topics, true) };
    for (const [participantId, value] of Object.entries(record(resources.participants, true))) participants.set(participantId, record(value));
    for (const [kind, value] of Object.entries(resources)) {
      resourceCatalog.set(kind, { ...resourceCatalog.get(kind), ...record(value, true) });
    }
    const messages = record(pageChat.messages);
    const pageItems = array(messages.items).map((item) => record(item));
    if (pageItems.some((item) => idOrNull(item.chatId) !== null && idOrNull(item.chatId) !== chatId)) throw new Error("candidate_crm_chat_message_identity_mismatch");
    hasMore = messages.hasMore === true;
    if (!pageItems.length) {
      historyComplete = !hasMore;
      if (hasMore) historyStopReason = "pagination_stalled";
      break;
    }
    for (const item of pageItems) {
      const messageId = id(item.id);
      if (rawMessages.has(messageId)) continue;
      if (rawMessages.size >= MAX_MESSAGES) {
        historyStopReason = "message_limit";
        break;
      }
      rawMessages.set(messageId, item);
    }
    if (historyStopReason === "message_limit") break;
    const chronological = [...pageItems].sort((left, right) => Date.parse(requiredTimestamp(left.creationTime)) - Date.parse(requiredTimestamp(right.creationTime)));
    const oldest = chronological[0]!;
    const nextCursor = id(oldest.id);
    if (cursor === nextCursor) {
      if (hasMore) historyStopReason = "pagination_stalled";
      else historyComplete = true;
      break;
    }
    cursor = nextCursor;
    if (!hasMore) historyComplete = true;
    if (!command.includeAllHistory && Date.parse(requiredTimestamp(oldest.creationTime)) < Date.parse(command.cutoffAt)) {
      break;
    }
  }
  if (historyStopReason) {
    base.diagnostics.push(
      "chat_message_history_truncated",
      historyStopReason === "page_limit" ? "chat_message_page_limit_reached"
        : historyStopReason === "message_limit" ? "chat_message_limit_reached"
          : "chat_message_pagination_stalled",
    );
  }

  const providerCurrentParticipants = [...participants.entries()]
    .filter(([, participant]) => participant.isCurrentUser === true)
    .map(([participantId]) => participantId);
  if (providerCurrentParticipants.length > 0 && !providerCurrentParticipants.includes(currentParticipantId)) {
    throw new Error("candidate_crm_chat_participant_identity_mismatch");
  }
  if (!currentParticipantProven && !providerCurrentParticipants.includes(currentParticipantId)) {
    throw new Error("candidate_crm_chat_participant_identity_unproven");
  }

  const unique = new Map<string, Record<string, unknown>>();
  for (const message of rawMessages.values()) unique.set(id(message.id), message);
  const cutoffMs = Date.parse(command.cutoffAt);
  const parsedMessages = [...unique.values()].map((message) => parseApiMessage(message, chatId, currentParticipantId, participants, resourceCatalog))
    .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt) || compareHhProviderIds(left.messageId, right.messageId));
  const recentMessages = parsedMessages.filter((message) => Date.parse(message.createdAt) >= cutoffMs);
  const latest = parsedMessages.at(-1);
  const messages = command.includeAllHistory
    ? parsedMessages
    : command.includeLatestBeforeCutoff && latest && !recentMessages.some((message) => message.messageId === latest.messageId)
      ? [...recentMessages, latest].sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt) || compareHhProviderIds(left.messageId, right.messageId))
      : recentMessages;
  const participantList = [...participants.entries()].map(([participantId, participant]) => ({
    participantId,
    name: optionalText(record(participant.display, true).name),
    type: optionalText(participant.type),
    isCurrentUser: participant.isCurrentUser === true,
    isBot: participant.type === "BOT",
    externalId: scalarId(participant.externalId),
    key: optionalText(participant.key),
    employerManagerId: scalarId(participant.employerManagerId),
    entityId: scalarId(participant.entityId),
    roleName: optionalText(record(participant.role, true).name),
    roleDisplay: optionalText(record(participant.role, true).display),
    lastActivityTime: providerTimestamp(participant.lastActivityTime),
    onlineUntilTime: providerTimestamp(participant.onlineUntilTime),
  }));
  const negotiationTopicList = Object.entries(negotiationTopics).flatMap(([topicId, value]) => {
    const candidate = record(value, true);
    const negotiationTopicId = scalarId(candidate.topicId) ?? scalarId(topicId);
    return negotiationTopicId ? [{
      negotiationTopicId,
      vacancyId: idOrNull(candidate.vacancyId),
      resumeId: idOrNull(candidate.resumeId),
      initialTopicType: optionalText(candidate.initialTopicType),
      currentTopicType: optionalText(candidate.currentTopicType),
      initialApplicantState: optionalText(candidate.initialApplicantState),
      currentApplicantState: optionalText(candidate.currentApplicantState),
    }] : [];
  }).slice(0, 1_000);
  const chatResources = chatResourceLinks;
  const negotiationTopicId = chatResources.NEGOTIATION_TOPIC?.[0] ?? Object.keys(negotiationTopics)[0] ?? null;
  const topic = negotiationTopicId ? record(negotiationTopics[negotiationTopicId], true) : {};
  const writePossibility = record(chatRecord.writePossibility, true);
  const operations = record(chatRecord.operations, true);
  const ownerEmployerInfo = record(chatRecord.ownerEmployerInfo, true);
  const writeMessageState = record(chatStates.writeMessageState, true);
  const responseReminderState = record(chatStates.responseReminderState, true);
  const sendFileState = record(chatStates.sendFileState, true);
  const resumeHashById = primitiveStringMap(resourceCatalog.get("resumeHashById") ?? {});
  const normalizedMissingResources = missingResources;
  if (Object.values(normalizedMissingResources).some((ids) => ids.length > 0)) base.diagnostics.push("chat_resources_incomplete");
  const unreadCount = nonnegativeIntegerOrNull(chatRecord.unreadCount);
  if (unreadCount === null) base.diagnostics.push("chat_unread_count_unproven");
  const writeDisabledReasons = [...new Set([
    ...boundedTextArray(writeMessageState.reasons),
    ...(optionalText(writeMessageState.reason) ? [optionalText(writeMessageState.reason)!] : []),
    ...boundedTextArray(writePossibility.writeDisabledReasons),
  ])];
  const resourceSnapshotResult = resourceSnapshots(resourceCatalog);
  const resourcesTruncated = resourceSnapshotResult.resourcesTruncated || messages.some((message) => message.resourcesTruncated);
  if (resourceSnapshotResult.collectionTruncated) base.diagnostics.push("chat_resource_snapshots_truncated");
  if (resourcesTruncated) base.diagnostics.push("chat_resources_truncated");
  const automationMessagePresent = messages.some((message) => message.actorKind === "automation");
  return {
    ...base,
    completeness: Object.keys(normalizedMissingResources).length || unreadCount === null || historyStopReason !== null ? "partial" : messages.length ? "complete" : "empty_confirmed",
    surface: "chat",
    fieldPresence: {
      conversationType: Object.hasOwn(chatRecord, "type"),
      vacancyId: chatResourcesPresent || negotiationTopicsPresent,
      resumeId: chatResourcesPresent || negotiationTopicsPresent,
      negotiationTopicId: chatResourcesPresent || negotiationTopicsPresent,
      applicantState: negotiationTopicsPresent,
      initialTopicType: negotiationTopicsPresent,
      currentTopicType: negotiationTopicsPresent,
      topicSource: negotiationTopicsPresent,
      availableTransitions: negotiationTopicsPresent,
      videoInterviewState: negotiationTopicsPresent,
      applicantQuestionState: negotiationTopicsPresent,
      unreadCount: unreadCount !== null,
      pinned: Object.hasOwn(chatRecord, "pinned"),
      notificationEnabled: Object.hasOwn(chatRecord, "notificationEnabled"),
      writeAllowed: writeMessageStatePresent,
      writeDisabledReasons: writeMessageStatePresent || Object.hasOwn(chatRecord, "writePossibility"),
      enabledOperations: Object.hasOwn(chatRecord, "operations"),
      ownerViolatesRules: Object.hasOwn(chatRecord, "ownerViolatesRules"),
      ownerEmployerId: Object.hasOwn(chatRecord, "ownerEmployerInfo"),
      ownerEmployerState: Object.hasOwn(chatRecord, "ownerEmployerInfo"),
      lastViewedByOpponentMessageId: Object.hasOwn(chatRecord, "lastViewedByOpponentMessageId"),
      lastViewedByCurrentUserMessageId: Object.hasOwn(chatRecord, "lastViewedByCurrentUserMessageId"),
      onlineUntilTime: Object.hasOwn(chatRecord, "onlineUntilTime"),
      lastActivityTime: Object.hasOwn(chatRecord, "lastActivityTime"),
      callAvailable: callAvailablePresent,
      responseReminderAllowed: responseReminderStatePresent,
      sendFileAllowed: sendFileStatePresent,
      missingResources: missingResourcesPresent,
      resumeHashById: resumeHashByIdPresent,
      resourceSnapshots: resourcesPresent && !resourceSnapshotResult.resourcesTruncated,
      resourcesTruncated: true,
      historyComplete: command.includeAllHistory === true || historyComplete,
      hasAutomationParticipant: participantsPresent || automationMessagePresent,
      participants: participantsPresent,
      negotiationTopics: negotiationTopicsPresent,
    },
    chatId,
    conversationType: optionalText(chatRecord.type) ?? "unknown",
    currentParticipantId,
    vacancyId: chatResources.VACANCY?.[0] ?? idOrNull(topic.vacancyId),
    resumeId: chatResources.RESUME?.[0] ?? idOrNull(topic.resumeId),
    negotiationTopicId,
    applicantState: optionalText(topic.currentApplicantState),
    initialTopicType: optionalText(topic.initialTopicType),
    currentTopicType: optionalText(topic.currentTopicType),
    topicSource: optionalText(topic.topicSource),
    availableTransitions: boundedTextArray(topic.availableTransitions),
    videoInterviewState: optionalText(topic.videoInterviewState),
    applicantQuestionState: optionalText(topic.applicantQuestionState),
    unreadCount: command.markAsRead === true ? 0 : unreadCount ?? 0,
    pinned: booleanOrNull(chatRecord.pinned),
    notificationEnabled: booleanOrNull(chatRecord.notificationEnabled),
    writeAllowed: booleanOrNull(writeMessageState.allowed),
    writeDisabledReasons,
    enabledOperations: boundedTextArray(operations.enabled),
    ownerViolatesRules: booleanOrNull(chatRecord.ownerViolatesRules),
    ownerEmployerId: idOrNull(ownerEmployerInfo.id),
    ownerEmployerState: optionalText(ownerEmployerInfo.state),
    lastViewedByOpponentMessageId: scalarId(chatRecord.lastViewedByOpponentMessageId),
    lastViewedByCurrentUserMessageId: scalarId(chatRecord.lastViewedByCurrentUserMessageId),
    onlineUntilTime: timestampOrNull(chatRecord.onlineUntilTime),
    lastActivityTime: timestampOrNull(chatRecord.lastActivityTime),
    callAvailable,
    responseReminderAllowed: booleanOrNull(responseReminderState.allowed),
    sendFileAllowed: booleanOrNull(sendFileState.allowed),
    missingResources: normalizedMissingResources,
    resumeHashById,
    resourceSnapshots: resourceSnapshotResult.snapshots,
    resourcesTruncated,
    historyComplete,
    hasAutomationParticipant: participantList.some((participant) => participant.isBot) || automationMessagePresent,
    participants: participantList,
    negotiationTopics: negotiationTopicList,
    messages,
  };
}

export function compareHhProviderIds(left: string | null, right: string | null): number {
  if (left && right && /^\d+$/u.test(left) && /^\d+$/u.test(right)) {
    const a = BigInt(left);
    const b = BigInt(right);
    return a < b ? -1 : a > b ? 1 : 0;
  }
  return (left ?? "").localeCompare(right ?? "", "en");
}

function parseApiMessage(
  message: Record<string, unknown>,
  chatId: string,
  currentParticipantId: string,
  participants: Map<string, Record<string, unknown>>,
  resourceCatalog: Map<string, Record<string, unknown>>,
): HhConversationMessage {
  const participantId = idOrNull(message.participantId);
  const display = record(message.participantDisplay, true);
  const participant = participantId ? participants.get(participantId) ?? {} : {};
  const actorName = optionalText(display.name) ?? optionalText(record(participant.display, true).name);
  const messageType = optionalText(message.type) ?? "unknown";
  const isSystem = SYSTEM_MESSAGE_TYPES.has(messageType)
    || (!participantId && Object.keys(record(message.workflowTransition, true)).length > 0);
  const isCandidate = participantId === currentParticipantId || participant.isCurrentUser === true;
  const isBot = display.isBot === true || participant.type === "BOT" || automationKind(actorName) !== null;
  const actorKind: HhConversationActorKind = isSystem ? "system" : isCandidate ? "candidate" : isBot ? "automation" : "recruiter";
  const workflowTransition = record(message.workflowTransition, true);
  const flags = record(message.flags, true);
  const richResources = structuredResources(message.resources, resourceCatalog);
  return {
    messageId: id(message.id),
    chatId,
    createdAt: requiredTimestamp(message.creationTime),
    messageType,
    text: boundedText(message.text) ?? "",
    actorKind,
    actorName: actorName ?? null,
    actorId: participantId,
    automationKind: actorKind === "automation" ? automationKind(actorName) ?? "unknown_automation" : null,
    classificationSignal: isSystem ? "provider_system_message_type" : isCandidate ? "provider_current_participant" : display.isBot === true ? "provider_message_is_bot" : participant.type === "BOT" ? "provider_participant_type_bot" : isBot ? "provider_automation_name" : "provider_human_participant",
    workflowState: optionalText(workflowTransition.applicantState),
    workflowTransitionId: scalarId(message.workflowTransitionId) ?? scalarId(workflowTransition.id),
    workflowTopicId: scalarId(workflowTransition.topicId),
    declinedByApplicant: booleanOrNull(workflowTransition.declinedByApplicant),
    canEdit: booleanOrNull(message.canEdit),
    canDelete: booleanOrNull(message.canDelete),
    onlyVisibleForMyType: booleanOrNull(message.onlyVisibleForMyType),
    hasContent: booleanOrNull(message.hasContent),
    hidden: booleanOrNull(message.hidden),
    shouldCheckLinks: booleanOrNull(flags.shouldCheckLinks),
    resourceIds: resourceIds(message.resources),
    structuredResources: richResources.resources,
    resourcesTruncated: richResources.truncated,
  };
}

function readChatIndexDom(
  _documentRef: Document,
  command: HhCollectCandidateCrmCommand,
  base: CommonBase,
  hydrated: { chats: ChatIndexDomSnapshot[]; complete: boolean },
): Extract<HhCandidateCrmObservation, { surface: "chat_index" }> {
  const chats = hydrated.chats.map((chat): HhChatIndexItem => ({
      chatId: chat.chatId,
      conversationType: "unknown",
      currentParticipantId: "unknown",
      title: chat.title,
      subtitle: chat.subtitle,
      unreadCount: 0,
      lastMessageAt: chat.lastMessageAt,
      lastMessageText: chat.lastMessageText,
      vacancyId: null,
      resumeId: null,
      negotiationTopicId: null,
      hasAutomationSignal: automationKind(chat.subtitle) !== null,
  }));
  base.diagnostics.push(chats.length
    ? hydrated.complete ? "chat_index_dom_fallback_complete" : "chat_index_dom_fallback_partial"
    : "chat_index_dom_empty_unproven");
  return {
    ...base,
    status: chats.length ? base.status : "parse_failed",
    completeness: chats.length && hydrated.complete ? "complete" : "partial",
    surface: "chat_index",
    page: command.page ?? 0,
    pageCount: 1,
    total: hydrated.complete ? chats.length : null,
    hasNextPage: false,
    chats,
  };
}

function readChatDom(documentRef: Document, command: HhCollectCandidateCrmCommand, base: CommonBase, historyComplete: boolean): HhChatObservation {
  const chatId = command.chatId ?? base.url.match(/\/chat\/(\d+)/u)?.[1] ?? "unknown";
  const automationHeader = texts(documentRef, S.candidateCrm.chatHeaderAvatar).some((value) => automationKind(value) !== null);
  const messages = [...documentRef.querySelectorAll(S.candidateCrm.chatMessage)].flatMap((root): HhConversationMessage[] => {
    const messageId = root.getAttribute("data-qa")?.match(/(\d+)$/u)?.[1];
    if (!messageId) return [];
    const actorName = nullableText(root.querySelector(S.candidateCrm.chatMessageAuthor));
    const system = root.querySelector('[data-qa^="participant-action-message-"]') !== null;
    const candidate = root.querySelector(S.candidateCrm.chatMessageOwn) !== null;
    const automated = automationKind(actorName) !== null || (!candidate && automationHeader);
    const actorKind: HhConversationActorKind = system ? "system" : candidate ? "candidate" : automated ? "automation" : "recruiter";
    return [{
      messageId,
      chatId,
      createdAt: machineTimestamp(root.querySelector<HTMLElement>(S.candidateCrm.chatMessageTime))
        ?? machineTimestamp(root)
        ?? base.observedAt,
      messageType: system ? "SYSTEM_DOM" : "SIMPLE_DOM",
      text: nullableText(root.querySelector(S.candidateCrm.chatMessageText)) ?? "",
      actorKind,
      actorName,
      actorId: null,
      automationKind: actorKind === "automation" ? automationKind(actorName) ?? "unknown_automation" : null,
      classificationSignal: system ? "dom_system_event" : candidate ? "dom_delivery_indicator" : automated ? "dom_automation_signature" : "dom_incoming_human",
      workflowState: null,
      workflowTransitionId: null,
      workflowTopicId: null,
      declinedByApplicant: null,
      canEdit: null,
      canDelete: null,
      onlyVisibleForMyType: null,
      hasContent: null,
      hidden: null,
      shouldCheckLinks: null,
      resourceIds: {},
      structuredResources: [],
      resourcesTruncated: false,
    }];
  });
  if (messages.some((message) => message.createdAt === base.observedAt)) base.diagnostics.push("chat_dom_fallback_timestamps_are_observation_time");
  if (!historyComplete) base.diagnostics.push("chat_message_history_unproven");
  return {
    ...base,
    completeness: "partial",
    surface: "chat",
    chatId,
    conversationType: "unknown",
    currentParticipantId: command.applicantId ?? "unknown",
    vacancyId: documentRef.querySelector<HTMLAnchorElement>('a[data-qa="chatik-header-vacancy-link"][href*="/vacancy/"]')?.href.match(/\/vacancy\/(\d+)/u)?.[1] ?? null,
    resumeId: null,
    negotiationTopicId: null,
    applicantState: null,
    initialTopicType: null,
    currentTopicType: null,
    topicSource: null,
    availableTransitions: [],
    videoInterviewState: null,
    applicantQuestionState: null,
    unreadCount: 0,
    pinned: null,
    notificationEnabled: null,
    writeAllowed: null,
    writeDisabledReasons: [],
    enabledOperations: [],
    ownerViolatesRules: null,
    ownerEmployerId: null,
    ownerEmployerState: null,
    lastViewedByOpponentMessageId: null,
    lastViewedByCurrentUserMessageId: null,
    onlineUntilTime: null,
    lastActivityTime: null,
    callAvailable: null,
    responseReminderAllowed: null,
    sendFileAllowed: null,
    missingResources: {},
    resumeHashById: {},
    resourceSnapshots: [],
    resourcesTruncated: false,
    historyComplete,
    hasAutomationParticipant: messages.some((message) => message.actorKind === "automation"),
    participants: [],
    negotiationTopics: [],
    messages,
  };
}

type CommonBase = {
  schemaVersion: 2;
  observationName: "candidate_crm_observed";
  surface: HhCandidateCrmObservation["surface"];
  status: HhCandidateCrmObservation["status"];
  completeness: HhCandidateCrmObservation["completeness"];
  observedAt: string;
  url: string;
  diagnostics: string[];
};

function emptyObservation(base: CommonBase, command: HhCollectCandidateCrmCommand): HhCandidateCrmObservation {
  if (command.surface === "profile") return { ...base, surface: "profile", profile: { name: null, avatarUrl: null, canChangeAvatar: false, jobSearchStatus: null, responseActivityText: null, responseStreakCount: null, residenceText: null, searchAreaText: null, contacts: [], experience: [], education: [], languages: [], vehicle: [], skillsMethods: [], artifacts: [] }, resumes: [] };
  if (command.surface === "resumes") return { ...base, surface: "resumes", resumes: [] };
  if (command.surface === "negotiations") return { ...base, surface: "negotiations", filter: null, providerStateFilter: null, listRootFound: false, emptyStateText: null, tabs: [], page: command.page ?? 0, pageCount: 0, nextPageUrl: null, items: [] };
  if (command.surface === "resume_history") return { ...base, surface: "resume_history", resumeHash: command.resumeHash ?? "unknown", resumeTitle: null, newViews: null, totalViews: null, page: command.page ?? 0, pageCount: 0, nextPageUrl: null, days: [] };
  if (command.surface === "employer") return { ...base, surface: "employer", employerId: command.employerId ?? "unknown", name: null, descriptionText: "", detailsText: "", siteUrl: null, logoUrl: null, address: null, industries: null, category: null, rating: null, reviewCount: null, recommendation: null, vacancyCount: null, badges: [] };
  if (command.surface === "employer_vacancies") return { ...base, surface: "employer_vacancies", employerId: command.employerId ?? "unknown", availabilityState: "unknown", page: command.page ?? 0, pageCount: 0, hasNextPage: false, vacancies: [] };
  if (command.surface === "chat_index") return { ...base, surface: "chat_index", page: command.page ?? 0, pageCount: 0, total: null, hasNextPage: false, chats: [] };
  return { ...base, surface: "chat", chatId: command.chatId ?? "unknown", conversationType: "unknown", currentParticipantId: command.applicantId ?? "unknown", vacancyId: null, resumeId: null, negotiationTopicId: null, applicantState: null, initialTopicType: null, currentTopicType: null, topicSource: null, availableTransitions: [], videoInterviewState: null, applicantQuestionState: null, unreadCount: 0, pinned: null, notificationEnabled: null, writeAllowed: null, writeDisabledReasons: [], enabledOperations: [], ownerViolatesRules: null, ownerEmployerId: null, ownerEmployerState: null, lastViewedByOpponentMessageId: null, lastViewedByCurrentUserMessageId: null, onlineUntilTime: null, lastActivityTime: null, callAvailable: null, responseReminderAllowed: null, sendFileAllowed: null, missingResources: {}, resumeHashById: {}, resourceSnapshots: [], resourcesTruncated: false, historyComplete: false, hasAutomationParticipant: false, participants: [], negotiationTopics: [], messages: [] };
}

function pageStatus(documentRef: Document): HhCandidateCrmObservation["status"] {
  const pathname = documentRef.location?.pathname ?? "";
  if (documentRef.querySelector(S.blocker.captchaPicture) || documentRef.querySelector(S.blocker.captchaInput)) return "captcha";
  if (/\/(?:captcha|account\/captcha)(?:\/|$)/u.test(pathname)) return "captcha";
  if (/\/account\/(?:login|signup)(?:\/|$)/u.test(pathname) || documentRef.querySelector(S.blocker.loginForm)) return "login_required";
  return documentRef.body ? "ready" : "unavailable";
}

function browserFetch(documentRef: Document): HhCandidateCrmFetch | undefined {
  const fetcher = documentRef.defaultView?.fetch;
  return fetcher ? fetcher.bind(documentRef.defaultView) as HhCandidateCrmFetch : undefined;
}

export function parseHhChatActivityDateLabel(label: string | null | undefined, observedAt: string): string | null {
  const normalized = normalizeText(label ?? "");
  const full = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})$/u.exec(normalized);
  const short = /^(\d{1,2})[./-](\d{1,2})$/u.exec(normalized);
  if (!full && !short) return null;
  const day = Number((full ?? short)![1]);
  const month = Number((full ?? short)![2]);
  const observed = new Date(observedAt);
  if (!Number.isFinite(observed.getTime())) return null;
  let year = full
    ? Number(full[3]) + (full[3]!.length === 2 ? 2_000 : 0)
    : observed.getUTCFullYear();
  let candidate = validUtcDate(year, month, day);
  if (!candidate) return null;
  if (!full && candidate.getTime() > observed.getTime() + 86_400_000) {
    year -= 1;
    candidate = validUtcDate(year, month, day);
  }
  return candidate?.toISOString() ?? null;
}

function machineTimestamp(node: Element | null): string | null {
  if (!node) return null;
  for (const attribute of ["datetime", "data-datetime", "data-timestamp", "title"]) {
    const value = node.getAttribute(attribute);
    if (!value) continue;
    const milliseconds = /^\d{10,13}$/u.test(value)
      ? Number(value) * (value.length === 10 ? 1_000 : 1)
      : Date.parse(value);
    if (Number.isFinite(milliseconds)) return new Date(milliseconds).toISOString();
  }
  return null;
}

function validUtcDate(year: number, month: number, day: number): Date | null {
  const candidate = new Date(Date.UTC(year, month - 1, day));
  return candidate.getUTCFullYear() === year && candidate.getUTCMonth() === month - 1 && candidate.getUTCDate() === day ? candidate : null;
}

async function fetchJson(fetcher: HhCandidateCrmFetch, url: string): Promise<unknown> {
  const response = await fetcher(url, { credentials: "include" });
  if (!response.ok) throw new Error(`candidate_crm_http_${response.status}`);
  return response.json();
}

function automationKind(name: string | null | undefined): HhAutomationKind | null {
  if (!name) return null;
  if (/ии-помощник/iu.test(name)) return "hh_ai_assistant";
  if (/бот-помощник|бот\s+hh\.ru/iu.test(name)) return "hh_platform_bot";
  if (/робот-рекрутер/iu.test(name)) return "employer_robot";
  return /\b(?:бот|робот|ai|ии)\b/iu.test(name) ? "unknown_automation" : null;
}

function parseHhDateLabel(label: string, observedAt: string): string | null {
  const normalized = normalizeText(label).toLowerCase();
  const base = new Date(observedAt);
  const relativeDays = RELATIVE_DAYS.get(normalized);
  if (relativeDays !== undefined) {
    base.setDate(base.getDate() + relativeDays);
    return localDayIso(base);
  }
  const match = normalized.match(HH_DAY_MONTH_PATTERN);
  const month = match ? MONTHS.get(match[2]!) : undefined;
  if (!match || month === undefined) return null;
  const candidate = new Date(base.getFullYear(), month, Number(match[1]), 12, 0, 0, 0);
  if (candidate.getTime() > base.getTime() + 86_400_000) candidate.setFullYear(candidate.getFullYear() - 1);
  return localDayIso(candidate);
}

function monthAliases(month: number, ...labels: string[]): [string, number][] {
  return labels.map((label) => [label, month]);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function numericTokens(value: string | null): number[] {
  return [...(value ?? "").matchAll(/\d(?:[\d\s.,]*\d)?/gu)]
    .map((match) => Number(match[0].replace(/\D/gu, "")))
    .filter(Number.isSafeInteger);
}

function resumeViewCounts(value: string | null): { newViews: number | null; totalViews: number | null } {
  const numbers = numericTokens(value);
  if (numbers.length >= 2) return { newViews: numbers[0]!, totalViews: numbers[1]! };
  const normalized = normalizeText(value).toLowerCase();
  if (NO_NEW_VIEWS_PATTERN.test(normalized)) return { newViews: 0, totalViews: numbers[0] ?? null };
  if (TOTAL_VIEWS_PATTERN.test(normalized)) return { newViews: null, totalViews: numbers[0] ?? null };
  return { newViews: numbers[0] ?? null, totalViews: null };
}

function resumeMetrics(
  statisticsText: string | null,
  viewsText: string | null,
  invitationsText: string | null,
  suitableVacancies: number | null,
  sources: { statistics: boolean; views: boolean; invitations: boolean; suitableVacancies: boolean },
) {
  const rawDisplay = [statisticsText, viewsText, invitationsText].filter(Boolean).join(" · ") || null;
  const statistics = normalizeText(statisticsText).toLowerCase();
  const viewDisplay = normalizeText(viewsText).toLowerCase();
  const invitationNumbers = numericTokens(invitationsText);
  const impressionsPattern = /(?:показ|impression|көрсет|ko['’ʻʼ‘]?rsat|көрсөт)/iu;
  const viewsPattern = /(?:просмотр|view|қарал|ko['’ʻʼ‘]?ril|көрүл)/iu;
  const impressions = labeledNumber(statistics, impressionsPattern);
  const views = labeledNumber(statistics, viewsPattern) ?? numericTokens(viewDisplay)[0] ?? null;
  const fieldPresence = {
    impressions: sources.statistics && impressionsPattern.test(statistics),
    views: sources.views || sources.statistics && viewsPattern.test(statistics),
    invitationsPrimary: sources.invitations,
    invitationsSecondary: sources.invitations && invitationNumbers.length > 1,
    suitableVacancies: sources.suitableVacancies,
    rawDisplay: sources.statistics || sources.views || sources.invitations,
  };
  if (!Object.values(fieldPresence).some(Boolean)) return [];
  return [{
    fieldPresence,
    metricWindow: /(?:за\s+недел|week|апта|hafta|жума)/iu.test(rawDisplay ?? "") ? "week" as const : "current" as const,
    impressions,
    views,
    invitationsPrimary: invitationNumbers[0] ?? null,
    invitationsSecondary: invitationNumbers[1] ?? null,
    suitableVacancies,
    rawDisplay,
  }];
}

function labeledNumber(value: string, labelPattern: RegExp): number | null {
  const chunks = value.split(/[,;·]/u);
  for (const chunk of chunks) if (labelPattern.test(chunk)) return numericTokens(chunk)[0] ?? null;
  return null;
}

function resumeDesiredSalary(value: string | null): { amount: number | null; currency: string | null } {
  const match = value?.match(/(\d(?:[\d\s.,]*\d)?)\s*(₽|руб(?:\.?|лей)?|RUB|₸|KZT|\$|USD|€|EUR|BYN|UZS|сом)/iu);
  if (!match) return { amount: null, currency: null };
  const amount = Number(match[1]!.replace(/\D/gu, ""));
  const token = match[2]!.toUpperCase();
  const currency = /₽|РУБ|RUB/u.test(token) ? "RUB"
    : /₸|KZT/u.test(token) ? "KZT"
      : /\$|USD/u.test(token) ? "USD"
        : /€|EUR/u.test(token) ? "EUR"
          : /BYN/u.test(token) ? "BYN"
            : /UZS/u.test(token) ? "UZS"
              : /СОМ/u.test(token) ? "KGS" : token;
  return { amount: Number.isSafeInteger(amount) ? amount : null, currency };
}

function resumeEmploymentTypes(value: string | null): string[] {
  if (!value) return [];
  const patterns = [
    /полная\s+занятость/iu, /частичная\s+занятость/iu, /проектная\s+работа/iu, /стажировка/iu,
    /full[- ]time/iu, /part[- ]time/iu, /contract/iu, /internship/iu,
  ];
  return [...new Set(patterns.flatMap((pattern) => value.match(pattern)?.[0] ?? []))];
}

function resumeDesiredArea(parts: readonly string[]): string | null {
  return parts.find((part) => /(?:москв|санкт-петербург|область|край|республик|район|город|удал[её]н|remote|қала|shahar|шаар)/iu.test(part)) ?? null;
}

function resumeDetailsText(root: Element): string | null {
  const clone = root.cloneNode(true) as Element;
  clone.querySelectorAll("button, script, style, noscript").forEach((node) => node.remove());
  return nullableText(clone);
}

function localDayIso(date: Date): string {
  const local = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0, 0);
  return local.toISOString();
}

function pagerPageCount(documentRef: Document): number {
  const values = [...documentRef.querySelectorAll(S.candidateCrm.pager)].map((node) => Number(normalizeText(node.textContent))).filter(Number.isSafeInteger);
  return Math.max(1, ...values);
}

function pageFromUrl(url: string): number {
  try { return Math.max(0, Number(new URL(url).searchParams.get("page") ?? 0) || 0); } catch { return 0; }
}

function nextPageUrl(url: string, page: number, pageCount: number): string | null {
  if (page + 1 >= pageCount) return null;
  const next = new URL(url);
  next.searchParams.set("page", String(page + 1));
  return next.toString();
}

function resourceIds(value: unknown): Record<string, string[]> {
  const source = record(value, true);
  return Object.fromEntries(Object.entries(source).flatMap(([key, candidate]) => {
    if (!Array.isArray(candidate)) return [];
    const values = candidate.slice(0, 100).flatMap((item) => {
      if ((typeof item !== "string" && typeof item !== "number") || !/^[^\u0000-\u001f\u007f]{1,128}$/u.test(String(item))) return [];
      return [String(item)];
    });
    return values.length ? [[key.slice(0, 80), values]] : [];
  }));
}

function mergeResourceIdMaps(left: Record<string, string[]>, right: Record<string, string[]>): Record<string, string[]> {
  const merged = { ...left };
  for (const [kind, ids] of Object.entries(right)) merged[kind] = [...new Set([...(merged[kind] ?? []), ...ids])].slice(0, 100);
  return merged;
}

function structuredResources(value: unknown, catalog: Map<string, Record<string, unknown>>): { resources: HhConversationMessage["structuredResources"]; truncated: boolean } {
  const source = record(value, true);
  let truncated = Object.entries(source).some(([kind, candidates]) => kind.length > 80 || !Array.isArray(candidates) || candidates.length > 100);
  const resources: HhConversationMessage["structuredResources"] = [];
  outer: for (const [kind, ids] of Object.entries(resourceIds(source))) {
    for (const resourceId of ids) {
      const candidate = resourceCatalogGroup(catalog, kind)?.[resourceId];
      if (!candidate) continue;
      if (resources.length >= 100) {
        truncated = true;
        break outer;
      }
      const flattened = flattenedPrimitiveAttributes(candidate);
      truncated ||= flattened.truncated;
      if (Object.keys(flattened.attributes).length || flattened.truncated) resources.push({ kind, resourceId, ...flattened });
    }
  }
  return { resources, truncated };
}

function resourceCatalogGroup(catalog: Map<string, Record<string, unknown>>, kind: string): Record<string, unknown> | undefined {
  const aliases: Record<string, string[]> = {
    VACANCY: ["vacancies"], EMPLOYER: ["employers"], RESUME: ["resumes"],
    NEGOTIATION_TOPIC: ["negotiation_topics"], ADDRESS: ["addresses"],
    TEST_SOLUTION: ["test_solutions"], FILE: ["file_info_by_upload_ids"],
  };
  for (const key of [kind, kind.toLowerCase(), ...(aliases[kind] ?? [])]) {
    const group = catalog.get(key);
    if (group) return group;
  }
  return undefined;
}

function resourceSnapshots(catalog: Map<string, Record<string, unknown>>): {
  snapshots: HhChatObservation["resourceSnapshots"];
  collectionTruncated: boolean;
  resourcesTruncated: boolean;
} {
  const snapshots: HhChatObservation["resourceSnapshots"] = [];
  const encoder = new TextEncoder();
  let bytes = 2;
  let collectionTruncated = false;
  let resourcesTruncated = false;
  outer: for (const [kind, group] of catalog) {
    for (const [resourceId, candidate] of Object.entries(group)) {
      const flattened = flattenedPrimitiveAttributes(candidate);
      resourcesTruncated ||= flattened.truncated;
      if (!Object.keys(flattened.attributes).length && !flattened.truncated) continue;
      const snapshot = { kind, resourceId: resourceId.slice(0, 160), ...flattened };
      const snapshotBytes = encoder.encode(JSON.stringify(snapshot)).byteLength + (snapshots.length ? 1 : 0);
      if (snapshots.length >= 5_000 || bytes + snapshotBytes > MAX_RESOURCE_SNAPSHOT_BYTES) {
        collectionTruncated = true;
        resourcesTruncated = true;
        break outer;
      }
      snapshots.push(snapshot);
      bytes += snapshotBytes;
    }
  }
  return { snapshots, collectionTruncated, resourcesTruncated };
}

function primitiveStringMap(value: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(Object.entries(value).slice(0, 1_000).flatMap(([key, candidate]) => {
    if (!/^[^\u0000-\u001f\u007f]{1,160}$/u.test(key) || (typeof candidate !== "string" && typeof candidate !== "number")) return [];
    const scalar = String(candidate);
    return /^[^\u0000-\u001f\u007f]{1,200}$/u.test(scalar) ? [[key, scalar]] : [];
  }));
}

function flattenedPrimitiveAttributes(value: unknown): { attributes: Record<string, string | number | boolean | null>; truncated: boolean } {
  const attributes: Record<string, string | number | boolean | null> = {};
  let truncated = false;
  const visit = (candidate: unknown, path: string, depth: number) => {
    if (Object.keys(attributes).length >= 32 || depth > 3) {
      truncated = true;
      return;
    }
    if (candidate === null || typeof candidate === "boolean" || (typeof candidate === "number" && Number.isFinite(candidate))) {
      if (path) attributes[path] = candidate;
      return;
    }
    if (typeof candidate === "string") {
      if (path && candidate.length <= 2_000 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(candidate)) attributes[path] = candidate;
      else truncated = true;
      return;
    }
    if (Array.isArray(candidate)) {
      if (candidate.length > 16) truncated = true;
      for (const [index, nested] of candidate.slice(0, 16).entries()) visit(nested, path ? `${path}.${index}` : String(index), depth + 1);
      return;
    }
    if (!candidate || typeof candidate !== "object") {
      if (candidate !== undefined) truncated = true;
      return;
    }
    const entries = Object.entries(candidate as Record<string, unknown>);
    if (entries.length > 32) truncated = true;
    for (const [key, nested] of entries.slice(0, 32)) {
      if (!/^[A-Za-z0-9_.-]{1,80}$/u.test(key)) {
        truncated = true;
        continue;
      }
      visit(nested, path ? `${path}.${key}` : key, depth + 1);
    }
  };
  visit(value, "", 0);
  return { attributes, truncated };
}

function record(value: unknown, optional = false): Record<string, unknown> {
  if (value === undefined || value === null) {
    if (optional) return {};
    throw new Error("candidate_crm_invalid_record");
  }
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("candidate_crm_invalid_record");
  return value as Record<string, unknown>;
}

function array(value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length > 10_000) throw new Error("candidate_crm_invalid_array");
  return value;
}

function id(value: unknown): string {
  if ((typeof value !== "string" && typeof value !== "number") || !/^\d{1,24}$/u.test(String(value))) throw new Error("candidate_crm_invalid_id");
  return String(value);
}

function idOrNull(value: unknown): string | null {
  try { return id(value); } catch { return null; }
}

function scalarId(value: unknown): string | null {
  if ((typeof value !== "string" && typeof value !== "number") || !/^[^\u0000-\u001f\u007f]{1,160}$/u.test(String(value))) return null;
  return String(value);
}

function requiredTimestamp(value: unknown): string {
  const parsed = timestampOrNull(value);
  if (!parsed) throw new Error("candidate_crm_invalid_timestamp");
  return parsed;
}

function timestampOrNull(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 80) return null;
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) ? new Date(milliseconds).toISOString() : null;
}

function providerTimestamp(value: unknown): string | null {
  if (typeof value === "string") return timestampOrNull(value);
  return timestampOrNull(record(value, true).dt);
}

function boundedText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new Error("candidate_crm_invalid_text");
  return value.replace(/\r\n?/gu, "\n").slice(0, MAX_TEXT).trim();
}

function optionalText(value: unknown): string | null {
  return typeof value === "string" ? value.slice(0, MAX_TEXT).trim() || null : null;
}

function boundedTextArray(value: unknown): string[] {
  return Array.isArray(value) ? value.slice(0, 100).flatMap((item) => typeof item === "string" && item.length <= 256 ? [item] : []) : [];
}

function boundedInteger(value: unknown, fallback: number): number {
  return Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : fallback;
}

function booleanOrNull(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function nonnegativeIntegerOrNull(value: unknown): number | null {
  return Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : null;
}

function readInitialState(documentRef: Document): Record<string, unknown> {
  const template = documentRef.querySelector<HTMLTemplateElement>(S.candidateCrm.initialState);
  const textContent = template?.content?.textContent ?? template?.textContent ?? "";
  if (!textContent || textContent.length > 5_000_000) return {};
  try {
    return record(JSON.parse(textContent) as unknown);
  } catch {
    return {};
  }
}

function text(node: Element | null | undefined): string { return normalizeText(node?.textContent); }
function nullableText(node: Element | null | undefined): string | null { return text(node) || null; }
function percentageText(value: string | null): string | null {
  const match = value?.match(/(\d{1,3})\s*%/u);
  return match ? `${match[1]}%` : value;
}
function employerInfoText(node: Element | null | undefined): string | null {
  return nullableText(node?.querySelector(S.candidateCrm.employerInfoValue)) ?? nullableText(node);
}
function contentText(node: Element | null | undefined): string {
  if (!node) return "";
  const clone = node.cloneNode(true) as Element;
  clone.querySelectorAll("script, style, noscript").forEach((candidate) => candidate.remove());
  return text(clone);
}
function normalizeText(value: string | null | undefined): string { return (value ?? "").replace(/\s+/gu, " ").trim(); }
function texts(documentRef: Document, selector: string): string[] { return [...documentRef.querySelectorAll(selector)].map(text).filter(Boolean); }
function uniqueTexts(documentRef: Document, selector: string): string[] { return [...new Set(texts(documentRef, selector))]; }
function numberFromText(value: string | null, pattern: RegExp): number | null {
  const match = value?.match(pattern);
  if (!match) return null;
  const number = Number(match[1]!.replace(/\D/gu, ""));
  return Number.isSafeInteger(number) ? number : null;
}

function absoluteHhUrl(value: string | null | undefined, base: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value, base);
    return /(^|\.)hh\.ru$/iu.test(url.hostname) && url.protocol === "https:" ? url.toString() : null;
  } catch { return null; }
}

function safeContactHref(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value, "https://hh.ru/");
    return ["https:", "mailto:", "tel:"].includes(url.protocol) ? url.toString() : null;
  } catch { return null; }
}
