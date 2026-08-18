import { HH_CURRENT_DOM_SIGNATURES } from "../../dom-signatures/hhCurrentDomSignatures";
import type { HhRaiseResumeCommand } from "../../contracts/hhCommands";
import type { HhResumeUpkeepAction, HhResumeUpkeepObservation } from "../../resume/HhResumeUpkeepObservation";
import { classifyHhPageSurface } from "../live-dom/classifyHhPageSurface";

const EXACT_RAISE_TEXT = "поднять в поиске";
const DEFAULT_MAX_CLICKS_PER_RUN = 20;
const DEFAULT_SETTLE_AFTER_CLICK_MS = 1200;
const SERVICE_CONTROL_TEXT_PATTERN = /поднять\s+автоматически|продвинуть|реклама|услуг/i;

export async function raiseHhResumes(documentRef: Document, command: HhRaiseResumeCommand, throwIfCancelled: () => void = () => undefined): Promise<HhResumeUpkeepObservation> {
  const surface = classifyHhPageSurface(documentRef);
  if (surface.pageKind === "captcha" || surface.pageKind === "global_login") return blocked(surface.pageKind);

  const s = HH_CURRENT_DOM_SIGNATURES.resume;
  const cards = Array.from(documentRef.querySelectorAll<HTMLElement>(s.card));
  if (surface.pageKind !== "resume_inventory" && cards.length === 0) return blocked(surface.pageKind);
  const explicitIds = new Set([command.resumeId, command.resumeHash, ...(command.explicitResumeIds ?? [])].filter(Boolean) as string[]);
  const scoped = command.scope === "explicit_resume_ids" || explicitIds.size > 0;
  const maxClicks = Math.max(0, command.maxClicksPerRun ?? DEFAULT_MAX_CLICKS_PER_RUN);
  const settleAfterClickMs = Math.max(0, command.settleAfterClickMs ?? DEFAULT_SETTLE_AFTER_CLICK_MS);
  const actions: HhResumeUpkeepAction[] = [];
  let clicks = 0;

  for (const [index, card] of cards.entries()) {
    throwIfCancelled();
    const identity = resumeIdentity(card, index);
    if (scoped && identity.resumeId && !explicitIds.has(identity.resumeId)) continue;
    if (scoped && !identity.resumeId) continue;

    const body = visibleText(card);
    const raiseControl = findActiveRaiseControl(card);
    const serviceControl = findServiceControl(card);
    const evidenceRefs = [`resume_upkeep:${identity.resumeId ?? index}`];

    if (raiseControl && clicks < maxClicks) {
      if (!command.dryRun) {
        raiseControl.click();
        clicks += 1;
        await sleep(settleAfterClickMs);
        throwIfCancelled();
      }
      actions.push({ ...identity, outcome: "raised", observedControlText: visibleText(raiseControl), evidenceRefs });
      continue;
    }

    if (s.cooldownAnyTextPattern.test(body)) {
      actions.push({ ...identity, outcome: "cooldown", observedControlText: cooldownText(body), evidenceRefs });
      continue;
    }

    if (serviceControl) {
      actions.push({ ...identity, outcome: "service_control_ignored", observedControlText: visibleText(serviceControl), evidenceRefs });
      continue;
    }

    actions.push({ ...identity, outcome: "not_available", evidenceRefs });
  }

  if (scoped) {
    for (const resumeId of explicitIds) {
      if (!actions.some((action) => action.resumeId === resumeId)) {
        actions.push({ resumeId, outcome: "not_found", evidenceRefs: [`resume_upkeep:${resumeId}`] });
      }
    }
  }

  const raisedCount = actions.filter((action) => action.outcome === "raised").length;
  const cooldownSkippedCount = actions.filter((action) => action.outcome === "cooldown").length;
  const diagnosticCount = actions.filter((action) => action.outcome !== "raised" && action.outcome !== "cooldown").length;
  return {
    observationName: "resume_upkeep_completed",
    pageKind: "resume_inventory",
    resumesSeen: cards.length,
    raisedCount,
    cooldownSkippedCount,
    diagnosticCount,
    actions,
    diagnostics: diagnosticCount ? actions.filter((action) => action.outcome !== "raised" && action.outcome !== "cooldown").map((action) => action.outcome) : [],
    evidenceRefs: actions.flatMap((action) => action.evidenceRefs),
  };
}

function blocked(pageKind: string): HhResumeUpkeepObservation {
  return {
    observationName: "resume_upkeep_blocked",
    pageKind: "auth_or_captcha",
    resumesSeen: 0,
    raisedCount: 0,
    cooldownSkippedCount: 0,
    diagnosticCount: 1,
    actions: [{ outcome: "blocked", evidenceRefs: [pageKind] }],
    diagnostics: [`resume_upkeep_${pageKind}`],
    evidenceRefs: [pageKind],
  };
}

function resumeIdentity(card: HTMLElement, index: number): { resumeId?: string; title?: string } {
  const s = HH_CURRENT_DOM_SIGNATURES.resume;
  const link = card.querySelector<HTMLAnchorElement>(s.cardLink);
  const url = link?.href ?? null;
  const resumeId = idFromDataQa(link?.getAttribute("data-qa") ?? null)
    ?? idFromUrl(url)
    ?? card.getAttribute(s.dataResumeIdAttribute)
    ?? undefined;
  const title = visibleText(card.querySelector(s.title)) || visibleText(link) || `resume_${index + 1}`;
  return { resumeId, title };
}

function findActiveRaiseControl(card: HTMLElement): HTMLElement | null {
  const s = HH_CURRENT_DOM_SIGNATURES.resume;
  return Array.from(card.querySelectorAll<HTMLElement>(s.updateButton))
    .find((control) => normalize(visibleText(control)) === EXACT_RAISE_TEXT) ?? null;
}

function findServiceControl(card: HTMLElement): HTMLElement | null {
  return Array.from(card.querySelectorAll<HTMLElement>("button, a"))
    .find((control) => SERVICE_CONTROL_TEXT_PATTERN.test(visibleText(control))) ?? null;
}

function idFromUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const hash = parsed.searchParams.get(HH_CURRENT_DOM_SIGNATURES.resume.resumeHashQueryParam);
    if (hash) return hash;
  } catch {
    // Saved fixtures may contain relative or non-browser-normalized links.
  }
  return url.match(HH_CURRENT_DOM_SIGNATURES.resume.resumePathIdPattern)?.[1] ?? null;
}

function idFromDataQa(dataQa: string | null): string | null {
  return dataQa?.match(HH_CURRENT_DOM_SIGNATURES.resume.cardLinkDataQaIdPattern)?.[1] ?? null;
}

function cooldownText(text: string): string | undefined {
  return text.match(HH_CURRENT_DOM_SIGNATURES.resume.cooldownAnyTextPattern)?.[0]?.trim();
}

function visibleText(node: Element | null): string {
  return node?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function normalize(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
