import { describe, expect, it } from "vitest";
import { changedFitContractChecks } from "../../../interface/external-surfaces/start-modal-shared/FitContractStep";

describe("fit-contract editor replacement warning", () => {
  it("lists changed checks and parameters before recompilation replaces edits", () => {
    const before = {
      checks: [{ slug: "work_format_fit" as const, kind: "HARD" as const, label: "Формат", criterion: "Только удалённо" }],
      params: { floor: "200000" },
      notes: [],
    };
    const after = {
      checks: [{ ...before.checks[0], criterion: "Удалённо или гибрид" }],
      params: { floor: "250000" },
      notes: [],
    };
    expect(changedFitContractChecks(before, after)).toEqual(["work_format_fit", "пороговые значения"]);
  });
});
