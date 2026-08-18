import { describe, expect, it } from "vitest";
import { createInitialRuntimeState } from "../state/RuntimeState";
import { buildDeepSeekProviderHealthObservation, countDistinctProviderHealthUnits } from "../provider-health/providerHealthEscalation";

describe("DeepSeek provider health escalation", () => {
  it("counts repeated provider-health observations by distinct AI processing unit", () => {
    const at = "2026-01-01T00:00:00.000Z";
    const first = observationForVacancy("1001", at);
    const repeatFirst = observationForVacancy("1001", "2026-01-01T00:01:00.000Z");
    const second = observationForVacancy("1002", "2026-01-01T00:02:00.000Z");
    const third = observationForVacancy("1003", "2026-01-01T00:03:00.000Z");

    expect(countDistinctProviderHealthUnits([first, repeatFirst], "provider_blocked")).toBe(1);
    expect(countDistinctProviderHealthUnits([first, repeatFirst, second], "provider_blocked")).toBe(2);
    expect(countDistinctProviderHealthUnits([first, repeatFirst, second, third], "provider_blocked")).toBe(3);
    expect(countDistinctProviderHealthUnits([first, second, third], "provider_unavailable")).toBe(0);
  });
});

function observationForVacancy(vacancyId: string, observedAt: string) {
  return buildDeepSeekProviderHealthObservation({
    state: { ...createInitialRuntimeState("provider_health"), currentVacancy: { vacancyId, sourceId: "s", url: `https://hh.ru/vacancy/${vacancyId}`, title: "Vacancy", descriptionText: "text", observedAt } },
    status: "provider_blocked",
    reason: "login_gate",
    evidenceRefs: ["deepseek_page"],
    observedAt,
  });
}
