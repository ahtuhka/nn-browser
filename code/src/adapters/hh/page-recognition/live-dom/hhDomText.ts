export function normalizeHhText(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

export function firstHhText(root: ParentNode, selectors: readonly string[]): string | null {
  for (const selector of selectors) {
    const value = normalizeHhText(root.querySelector(selector)?.textContent);
    if (value) return value;
  }
  return null;
}

export function firstHhHref(root: ParentNode, selectors: readonly string[]): string | null {
  for (const selector of selectors) {
    const node = root.querySelector(selector);
    const href = node?.getAttribute("href") || (node && "href" in node ? String(node.href) : "");
    if (href) return href;
  }
  return null;
}

export function hasHhNode(root: ParentNode, selectors: readonly string[]): boolean {
  return selectors.some((selector) => root.querySelector(selector) !== null);
}

export function collectUniqueHhValues(values: Iterable<string | null | undefined>, limit = 80): string[] {
  const out: string[] = [];
  for (const value of values) {
    const normalized = normalizeHhText(value);
    if (normalized && !out.includes(normalized)) out.push(normalized);
    if (out.length >= limit) break;
  }
  return out;
}

export function extractHhVacancyId(value: string | null | undefined): string | null {
  const match = (value ?? "").match(/\/vacancy\/(\d+)/);
  return match?.[1] ?? null;
}

export { canonicalHhVacancyUrl } from "../../contracts/hhUrl";
