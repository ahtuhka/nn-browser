import { describe, expect, it } from "vitest";
import { isProductOnboardingMode } from "./onboardingMode";

describe("product onboarding mode", () => {
  it("only enables onboarding for an inspected, completely empty product", () => {
    const empty = { crm: { freshness: "empty" as const, totals: { companies: 0, conversations: 0, evaluatedVacancies: 0, opportunities: 0 } } };

    expect(isProductOnboardingMode(null)).toBe(false);
    expect(isProductOnboardingMode(empty)).toBe(true);
    expect(isProductOnboardingMode({ ...empty, crm: { ...empty.crm, totals: { ...empty.crm.totals, evaluatedVacancies: 1 } } })).toBe(false);
    expect(isProductOnboardingMode({ ...empty, crm: { ...empty.crm, freshness: "fresh" } })).toBe(false);
  });
});
