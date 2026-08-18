import { describe, expect, it } from "vitest";
import { createFakeHhPort } from "../../testing/fakes/fakeHhPort";
import { createInitialRuntimeState } from "../state/RuntimeState";
import { buildCollectOnlyAcceptanceEvidenceRecords } from "./collectOnlyAcceptanceEvidence";
import { runCollectOnlyReadiness } from "./runCollectOnlyReadiness";

describe("collect-only acceptance evidence", () => {
  it("emits only the proof surfaces the caller actually verified", () => {
    const records = buildCollectOnlyAcceptanceEvidenceRecords("2026-01-01T00:00:00.000Z", {
      productContract: { passed: true, validationRuleId: "product_check" },
      adapterContract: { passed: true, validationRuleId: "adapter_check" },
    });

    expect(records.map((record) => record.proofSurface)).toEqual([
      "product_contract_unit_evidence",
      "adapter_contract_evidence",
    ]);
  });

  it("does not let the runtime certify its own acceptance surfaces", async () => {
    const checkedAt = "2026-01-01T00:00:00.000Z";
    const report = await runCollectOnlyReadiness(
      createInitialRuntimeState("collect_readiness_test", checkedAt),
      createFakeHhPort(),
      checkedAt,
    );

    expect(report.blockingReasons).toEqual([]);
    expect(report.queueFreezeVerified).toBe(true);
    expect(report.acceptanceEvidenceRecords).toEqual([]);
  });
});
