import type { HhBlockerClass, HhBlockerObservation } from "./HhBlockerObservation";

export type HhGlobalBlockerConfirmation = {
  confirmed: boolean;
  blockerClass: HhBlockerClass | null;
  checksSeen: number;
  diagnostics: string[];
  evidenceRefs: string[];
};

export function confirmHhGlobalBlocker(observations: readonly HhBlockerObservation[], requiredChecks = 3): HhGlobalBlockerConfirmation {
  const distinct = new Map<string, HhBlockerObservation>();
  observations
    .filter((item) => item.scope === "global" && (item.blockerClass === "hh_captcha" || item.blockerClass === "hh_global_login"))
    .forEach((item) => distinct.set(`${item.blockerClass}:${item.checkId ?? item.observedAt}`, item));
  const global = [...distinct.values()];
  const [blockerClass, checksSeen] = mostFrequent(global.map((item) => item.blockerClass));
  const confirmed = Boolean(blockerClass && checksSeen >= requiredChecks);
  return { confirmed, blockerClass: confirmed ? blockerClass : null, checksSeen, diagnostics: [confirmed ? "global_blocker_confirmed" : "global_blocker_not_confirmed"], evidenceRefs: global.flatMap((item) => item.evidenceRefs) };
}

function mostFrequent(values: readonly HhBlockerClass[]): [HhBlockerClass | null, number] {
  return values.reduce<[HhBlockerClass | null, number]>((best, value) => {
    const count = values.filter((current) => current === value).length;
    return count > best[1] ? [value, count] : best;
  }, [null, 0]);
}
