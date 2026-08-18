export const ACCEPTANCE_STATES = [
  "missing",
  "implemented_unverified",
  "fixture_verified",
  "browser_verified",
  "harness_observed",
  "live_verified",
  "manual_account_verified",
  "blocked",
  "limited",
  "accepted",
] as const;

export type AcceptanceState = (typeof ACCEPTANCE_STATES)[number];
