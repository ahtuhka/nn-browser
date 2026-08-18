type OnboardingCrmSnapshot = {
  crm: {
    freshness: "empty" | "fresh" | "stale";
    totals: {
      companies: number;
      conversations: number;
      evaluatedVacancies: number;
      opportunities: number;
    };
  };
};

export function isProductOnboardingMode(snapshot: OnboardingCrmSnapshot | null): boolean {
  if (!snapshot || snapshot.crm.freshness !== "empty") return false;
  const totals = snapshot.crm.totals;
  return totals.evaluatedVacancies === 0
    && totals.opportunities === 0
    && totals.companies === 0
    && totals.conversations === 0;
}
