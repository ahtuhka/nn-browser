import { describe, expect, it } from "vitest";
import type { HhVacancyObservation } from "../../adapters/hh/contracts/hhObservations";
import { hhOrdinaryResponsePath } from "../../testing/providerDomTestFixtures";
import { acceptHhVacancyObservation } from "../hh-vacancy-processing/acceptHhVacancyObservation";

describe("acceptHhVacancyObservation", () => {
  it("keeps an ordinary response vacancy eligible for AI even when native-test evidence is present", () => {
    const observation: HhVacancyObservation = {
      observationName: "ordinary_response_path_present",
      vacancy: {
        vacancyId: "123",
        sourceId: "source",
        url: "https://hh.ru/vacancy/123",
        title: "Role",
        company: "Company",
        descriptionText: "Vacancy text",
        observedAt: "2026-01-01T00:00:00.000Z",
      },
      responseAvailable: true,
      ordinaryResponsePath: hhOrdinaryResponsePath("123"),
      hasNativeTest: true,
      pageSurface: "ordinary_vacancy",
      responseState: "ordinary_response_path_present",
      queueAdmission: "ai_route_eligible",
      terminalReason: null,
      diagnostics: [],
    };

    expect(acceptHhVacancyObservation(observation)).toMatchObject({
      kind: "ai_ready",
      vacancyId: "123",
      unitState: "queued_for_ai",
    });
  });
});
