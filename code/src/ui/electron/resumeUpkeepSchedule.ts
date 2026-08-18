import type { AccountSpace, AccountSpaceHealth } from "../../desktop/contracts";
import { isResumeUpkeepDue, RESUME_UPKEEP_INTERVAL_MS } from "../../desktop/userSettings";
import { hhResumeAutoRaiseEnabled, type AccountAutomationPreferences } from "./accountAutomationPreferences";

export { isResumeUpkeepDue, RESUME_UPKEEP_INTERVAL_MS };

export function resumeUpkeepTargetSpaceIds(
  spaces: readonly Pick<AccountSpace, "id" | "kind">[],
  health: readonly Pick<AccountSpaceHealth, "spaceId" | "status">[],
  preferences: AccountAutomationPreferences,
): string[] {
  const ready = new Set(health.filter((entry) => entry.status === "ready").map((entry) => entry.spaceId));
  return spaces
    .filter((space) => space.kind === "hh" && ready.has(space.id) && hhResumeAutoRaiseEnabled(preferences, space.id))
    .map((space) => space.id)
    .sort();
}
