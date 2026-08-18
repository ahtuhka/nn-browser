import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { diagnosticOutputRoot, writeDiagnosticManifest } from "./diagnosticPrivacy.mjs";

const port = Number(process.env.NN_CDP_PORT ?? 9222);
const requestedTarget = process.argv[2] ?? "";
const employers = ["3776", "1296244", "12178967", "5580048"];
const outputRoot = join(diagnosticOutputRoot(), `NN_HH_company_catalog_${new Date().toISOString().replace(/[:.]/g, "-")}`);
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.nextId = 0;
    this.pending = new Map();
  }

  async open() {
    await new Promise((resolveOpen, reject) => {
      this.ws.onopen = resolveOpen;
      this.ws.onerror = reject;
      this.ws.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (!message.id || !this.pending.has(message.id)) return;
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(`${message.error.code}:${message.error.message}`));
        else pending.resolve(message.result ?? {});
      };
    });
  }

  send(method, params = {}) {
    return new Promise((resolveSend, reject) => {
      const id = ++this.nextId;
      this.pending.set(id, { resolve: resolveSend, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    this.ws.close();
  }
}

const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
const target = targets.find((item) => item.type === "page" && requestedTarget && (item.id === requestedTarget || item.id.startsWith(requestedTarget)))
  ?? targets.find((item) => item.type === "page" && /^https:\/\/[^/]*hh\.ru\//u.test(item.url));
if (!target) throw new Error("hh_page_target_not_found");

const cdp = new Cdp(target.webSocketDebuggerUrl);
await cdp.open();
await Promise.all([cdp.send("Runtime.enable"), cdp.send("Page.enable")]);

async function evaluate(expression) {
  const result = await cdp.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? "evaluate_failed");
  }
  return result.result?.value;
}

async function waitReady(timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let previous = "";
  let stableSince = 0;
  while (Date.now() < deadline) {
    const state = await evaluate(`JSON.stringify({
      readyState: document.readyState,
      url: location.href,
      textLength: (document.body?.innerText || "").length,
      cards: document.querySelectorAll('[data-qa="vacancy-serp__vacancy"]').length
    })`);
    if (state === previous) stableSince ||= Date.now();
    else {
      previous = state;
      stableSince = 0;
    }
    const parsed = JSON.parse(state);
    if (parsed.readyState === "complete" && stableSince && Date.now() - stableSince >= 800) return parsed;
    await sleep(200);
  }
  return JSON.parse(previous || "{}");
}

async function navigate(url) {
  await cdp.send("Page.navigate", { url });
  return waitReady();
}

async function inspectEmployer(employerId) {
  return evaluate(`(() => {
    const clean = (value) => (value || "").replace(/\\s+/gu, " ").trim() || null;
    const text = (selector) => clean(document.querySelector(selector)?.textContent);
    const infoText = (selector) => clean(document.querySelector(selector + ' [data-qa="cell-text-content"]')?.textContent) || text(selector);
    const attr = (selector, name) => document.querySelector(selector)?.getAttribute(name) || null;
    const absolute = (value) => value ? new URL(value, location.href).href : null;
    const regularDescription = text('[data-qa="employer-view-widget-description"]');
    const constructorDescription = text('[data-qa="employer-constructor-widgets-container"]');
    const brandedNode = document.querySelector('.branded-employer-page-rendered');
    const brandedClone = brandedNode?.cloneNode(true) || null;
    brandedClone?.querySelectorAll('script, style, noscript').forEach((node) => node.remove());
    const brandedDescription = clean(brandedClone?.textContent);
    const vacancyTabText = text('[data-qa="employer-page-tabs-desktop-go-VACANCIES"]');
    const reviewCards = [...document.querySelectorAll('[data-qa^="employer-review-big-widget-review-card-"]')]
      .slice(0, 8)
      .map((node) => clean(node.textContent))
      .filter(Boolean);
    const badgeSelectors = [
      "advantage-accredited-it-employer",
      "advantage-hr-brand",
      "advantage-open-employer",
      "advantage-hh-rating",
      "trusted-employer-link",
      "accredited-it-employer-icon"
    ];
    return {
      employerId: ${JSON.stringify(employerId)},
      capturedAt: new Date().toISOString(),
      sourceUrl: location.href,
      name: text('[data-qa="company-header-title-name"]'),
      logoUrl: absolute(attr('[data-qa="company-logo-image"]', "src")),
      address: infoText('[data-qa="company-info-address"]'),
      industries: infoText('[data-qa="company-info-industries"]'),
      category: infoText('[data-qa="company-info-category"]'),
      siteUrl: absolute(attr('[data-qa="sidebar-company-site"]', "href")),
      description: regularDescription || constructorDescription || brandedDescription,
      descriptionTemplate: regularDescription ? "standard" : constructorDescription ? "constructor" : brandedDescription ? "branded" : "missing",
      vacancyTabText,
      vacancyTabCount: Number(vacancyTabText?.match(/\\d[\\d\\s]*/u)?.[0]?.replace(/\\s/gu, "")) || null,
      rating: text('[data-qa="employer-review-small-widget-total-rating"]')
        || text('[data-qa="employer-review-big-widget-dream-job-rating"]'),
      reviewCount: text('[data-qa="employer-review-small-widget-review-count-action"]'),
      recommendation: text('[data-qa="employer-review-big-widget-recommendation"]')?.match(/\d{1,3}\s*%/u)?.[0]?.replace(/\s/gu, "") || null,
      reviewSamples: reviewCards,
      badges: badgeSelectors.filter((dataQa) => document.querySelector('[data-qa="' + dataQa + '"]')),
      observedDataQa: [...new Set([...document.querySelectorAll('[data-qa]')]
        .map((node) => node.getAttribute("data-qa"))
        .filter((value) => value && /company|employer|advantage|trusted/iu.test(value)))]
        .sort()
    };
  })()`);
}

async function hydrateEmployerProfile() {
  await evaluate(`(async () => {
    const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
    const scrollingElement = document.scrollingElement || document.documentElement || document.body;
    const viewportHeight = Math.max(1, window.innerHeight || 800);
    const stepPx = Math.max(650, Math.floor(viewportHeight * 0.85));
    let stableRounds = 0;
    let lastHeight = scrollingElement.scrollHeight;
    window.scrollTo(0, 0);
    for (let index = 0; index < 40 && stableRounds < 4; index += 1) {
      window.scrollBy(0, stepPx);
      await sleep(300);
      const reachedBottom = scrollingElement.scrollHeight - scrollingElement.scrollTop - viewportHeight <= Math.max(24, viewportHeight * 0.08);
      const height = scrollingElement.scrollHeight;
      stableRounds = reachedBottom && height === lastHeight ? stableRounds + 1 : 0;
      lastHeight = height;
    }
    await sleep(500);
  })()`);
}

async function hydrateVacancyList() {
  return evaluate(`(async () => {
    const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
    const scrollingElement = document.scrollingElement || document.documentElement || document.body;
    const viewportHeight = Math.max(1, Math.floor(window.innerHeight || 800));
    const stepPx = Math.max(650, Math.floor(viewportHeight * 0.85));
    const delayMs = 450;
    const stableRoundsTarget = 4;
    const timeoutMs = 35000;
    const startedAt = Date.now();
    const count = () => document.querySelectorAll('[data-qa="vacancy-serp__vacancy"] a[data-qa="serp-item__title"]').length;
    const bottomDistance = () => Math.max(0, scrollingElement.scrollHeight - scrollingElement.scrollTop - viewportHeight);
    window.scrollTo(0, 0);
    let lastCount = count();
    let maxCount = lastCount;
    let stableRounds = 0;
    let iterations = 0;
    let reachedBottom = false;
    while (Date.now() - startedAt < timeoutMs) {
      iterations += 1;
      window.scrollBy(0, stepPx);
      await sleep(delayMs);
      const currentCount = count();
      maxCount = Math.max(maxCount, currentCount);
      reachedBottom = bottomDistance() <= Math.max(24, Math.floor(viewportHeight * 0.08));
      if (currentCount > lastCount) {
        lastCount = currentCount;
        stableRounds = 0;
        continue;
      }
      stableRounds += 1;
      if (reachedBottom && stableRounds >= stableRoundsTarget) break;
    }
    await sleep(250);
    return { finalCount: count(), maxCount, iterations, reachedBottom, stableRounds, elapsedMs: Date.now() - startedAt };
  })()`);
}

async function readVacancyPage(employerId) {
  return evaluate(`(() => {
    const clean = (value) => (value || "").replace(/\\s+/gu, " ").trim() || null;
    const text = (root, selector) => clean(root.querySelector(selector)?.textContent);
    const href = (root, selector) => {
      const value = root.querySelector(selector)?.getAttribute("href");
      return value ? new URL(value, location.href).href : null;
    };
    const idFrom = (value) => value?.match(/\\/vacancy\\/(\\d+)/u)?.[1]
      || new URL(value || location.href, location.href).searchParams.get("vacancyId")
      || null;
    const selected = [...document.querySelectorAll('[data-qa*="number-pages-selected"]')]
      .map((node) => Number(clean(node.textContent)))
      .find(Number.isFinite) || 1;
    const vacancies = [...document.querySelectorAll('[data-qa="vacancy-serp__vacancy"]')].map((root, position) => {
      const titleHref = href(root, 'a[data-qa="serp-item__title"]') || href(root, 'a[href*="/vacancy/"]');
      const responseHref = href(root, 'a[data-qa="vacancy-serp__vacancy_response"]');
      const vacancyId = idFrom(titleHref) || idFrom(responseHref)
        || ["data-vacancy-id", "data-id", "id"].map((name) => root.getAttribute(name)?.match(/\\d+/u)?.[0]).find(Boolean)
        || null;
      const states = [];
      if (root.querySelector('[data-qa="vacancy-serp__vacancy_responded"], [data-qa*="vacancy_responded"]')) states.push("responded");
      if (root.querySelector('[data-qa="vacancy-serp__vacancy_invited"], [data-qa*="vacancy_invited"]')) states.push("invited");
      if (root.querySelector('[data-qa="vacancy-serp__vacancy_discard"], [data-qa*="vacancy_discard"]')) states.push("discarded");
      if (responseHref) states.push("response_available");
      return {
        employerId: ${JSON.stringify(employerId)},
        vacancyId,
        page: selected,
        position,
        title: text(root, '[data-qa="serp-item__title-text"]') || text(root, 'a[data-qa="serp-item__title"]'),
        company: text(root, '[data-qa="vacancy-serp__vacancy-employer-text"]') || text(root, 'a[data-qa="vacancy-serp__vacancy-employer"]'),
        employerUrl: href(root, 'a[data-qa="vacancy-serp__vacancy-employer"]'),
        address: text(root, '[data-qa="vacancy-serp__vacancy-address"]'),
        responsibilitySnippet: text(root, '[data-qa="vacancy-serp__vacancy_snippet_responsibility"]'),
        requirementSnippet: text(root, '[data-qa="vacancy-serp__vacancy_snippet_requirement"]'),
        vacancyUrl: vacancyId ? 'https://hh.ru/vacancy/' + vacancyId : titleHref,
        actionState: states.length ? states.join("+") : "unknown"
      };
    });
    const firstVacancyId = vacancies.find((item) => item.vacancyId)?.vacancyId || null;
    const next = document.querySelector('[data-qa="number-pages-next"]');
    const numericPages = [...document.querySelectorAll('[data-qa^="number-pages-"]')]
      .map((node) => ({ node, page: Number(clean(node.textContent)) }))
      .filter((item) => Number.isFinite(item.page));
    const nextNumericPage = numericPages.map((item) => item.page).filter((page) => page > selected).sort((left, right) => left - right)[0] || null;
    return {
      sourceUrl: location.href,
      page: selected,
      firstVacancyId,
      vacancies,
      hasNext: Boolean((next && !next.disabled && next.getAttribute("aria-disabled") !== "true") || nextNumericPage),
      nextNumericPage,
      pageLabels: [...document.querySelectorAll('[data-qa^="number-pages-"]')].map((node) => clean(node.textContent)).filter(Boolean)
    };
  })()`);
}

async function advanceVacancyPage(before) {
  const clicked = await evaluate(`(() => {
    const clean = (value) => (value || "").replace(/\\s+/gu, " ").trim();
    const next = document.querySelector('[data-qa="number-pages-next"]');
    const numeric = [...document.querySelectorAll('[data-qa^="number-pages-"]')]
      .map((node) => ({ node, page: Number(clean(node.textContent)) }))
      .filter((item) => Number.isFinite(item.page) && item.page > ${Number(before.page)})
      .sort((left, right) => left.page - right.page)[0]?.node;
    const target = next && !next.disabled && next.getAttribute("aria-disabled") !== "true" ? next : numeric;
    if (!target) return false;
    target.scrollIntoView({ block: "center", inline: "center" });
    target.click();
    return true;
  })()`);
  if (!clicked) return false;
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const current = await readVacancyPage(before.employerId);
    if (current.page !== before.page || current.firstVacancyId !== before.firstVacancyId) {
      await waitReady(8_000);
      return true;
    }
    await sleep(250);
  }
  throw new Error(`pagination_stalled:${before.employerId}:${before.page}`);
}

function csvCell(value) {
  const text = value == null ? "" : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

const companyRecords = [];
const vacancyRecords = [];
for (const employerId of employers) {
  process.stdout.write(`profile ${employerId}\n`);
  await navigate(`https://hh.ru/employer/${employerId}`);
  await hydrateEmployerProfile();
  const profile = await inspectEmployer(employerId);
  companyRecords.push(profile);

  process.stdout.write(`vacancies ${employerId}\n`);
  await navigate(`https://hh.ru/employer/${employerId}?hhtmFrom=vacancy_search_list&tab=VACANCIES`);
  const byVacancyId = new Map();
  const visitedPages = new Set();
  let pageCount = 0;
  while (pageCount < 50) {
    const hydration = await hydrateVacancyList();
    const page = await readVacancyPage(employerId);
    if (visitedPages.has(page.page)) throw new Error(`pagination_repeated:${employerId}:${page.page}`);
    visitedPages.add(page.page);
    pageCount += 1;
    for (const vacancy of page.vacancies) {
      if (!vacancy.vacancyId) continue;
      if (!byVacancyId.has(vacancy.vacancyId)) byVacancyId.set(vacancy.vacancyId, vacancy);
    }
    process.stdout.write(`  page ${page.page}: ${page.vacancies.length} cards, ${byVacancyId.size} unique, ${hydration.elapsedMs} ms\n`);
    if (!page.hasNext) break;
    await advanceVacancyPage({ ...page, employerId });
  }
  const companyVacancies = [...byVacancyId.values()];
  vacancyRecords.push(...companyVacancies);
  profile.collectedVacancyCount = companyVacancies.length;
  profile.collectedPageCount = pageCount;
}

const domSignatures = {
  profile: {
    name: '[data-qa="company-header-title-name"]',
    logo: '[data-qa="company-logo-image"]',
    address: '[data-qa="company-info-address"]',
    industries: '[data-qa="company-info-industries"]',
    category: '[data-qa="company-info-category"]',
    site: '[data-qa="sidebar-company-site"]',
    standardDescription: '[data-qa="employer-view-widget-description"]',
    constructorDescription: '[data-qa="employer-constructor-widgets-container"]',
    brandedDescription: '.branded-employer-page-rendered',
    vacancyTab: '[data-qa="employer-page-tabs-desktop-go-VACANCIES"]',
    rating: '[data-qa="employer-review-small-widget-total-rating"], [data-qa="employer-review-big-widget-dream-job-rating"]',
    reviewCount: '[data-qa="employer-review-small-widget-review-count-action"]',
    recommendation: '[data-qa="employer-review-big-widget-recommendation"]'
  },
  vacancies: {
    root: '[data-qa="vacancy-serp__vacancy"]',
    title: 'a[data-qa="serp-item__title"]',
    employer: 'a[data-qa="vacancy-serp__vacancy-employer"]',
    address: '[data-qa="vacancy-serp__vacancy-address"]',
    responsibility: '[data-qa="vacancy-serp__vacancy_snippet_responsibility"]',
    requirement: '[data-qa="vacancy-serp__vacancy_snippet_requirement"]',
    selectedPage: '[data-qa*="number-pages-selected"]',
    nextPage: '[data-qa="number-pages-next"]'
  }
};

mkdirSync(outputRoot, { recursive: true });
writeDiagnosticManifest(outputRoot, { kind: "hh_company_catalog", sensitive: false });
const capturedAt = new Date().toISOString();
const catalog = {
  schemaVersion: 1,
  capturedAt,
  source: "signed_in_nn_browser_cdp",
  targetId: target.id,
  companies: companyRecords,
  vacancies: vacancyRecords,
  domSignatures
};
writeFileSync(resolve(outputRoot, "hh-company-catalog.json"), JSON.stringify(catalog, null, 2));
writeFileSync(resolve(outputRoot, "hh-company-dom-signatures.json"), JSON.stringify({ capturedAt, domSignatures }, null, 2));
const columns = [
  "employerId", "vacancyId", "page", "position", "title", "company", "employerUrl", "address",
  "responsibilitySnippet", "requirementSnippet", "vacancyUrl", "actionState"
];
const csv = [columns, ...vacancyRecords.map((record) => columns.map((column) => record[column]))]
  .map((row) => row.map(csvCell).join(","))
  .join("\r\n");
writeFileSync(resolve(outputRoot, "hh-company-vacancies.csv"), `\uFEFF${csv}`);

process.stdout.write(JSON.stringify({
  outputRoot,
  companyCount: companyRecords.length,
  vacancyCount: vacancyRecords.length,
  companies: companyRecords.map(({ employerId, name, descriptionTemplate, collectedPageCount, collectedVacancyCount }) => ({
    employerId, name, descriptionTemplate, collectedPageCount, collectedVacancyCount
  }))
}, null, 2));

cdp.close();
setTimeout(() => process.exit(0), 50);
