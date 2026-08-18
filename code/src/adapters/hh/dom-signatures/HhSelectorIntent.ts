export type HhSelectorConfidence = "high" | "medium" | "low";

export type HhSelectorIntent = {
  selectorKey: string;
  selectors: readonly string[];
  purpose: string;
  scopeRoot: string;
  confidence: HhSelectorConfidence;
  fixtureCoverage: readonly string[];
  negativeContexts: readonly string[];
  patchability: "current_hh_dom_signature";
};
