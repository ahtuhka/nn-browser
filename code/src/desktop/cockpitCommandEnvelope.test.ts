import { describe, expect, it } from "vitest";
import { mapCockpitUiCommandToRuntimeCommandEnvelope } from "../../../interface/src/adapters/runtime-connected/mapCockpitUiCommandToRuntimeCommandEnvelope";

const context = { correlationId: "ui-test", now: "2026-07-31T09:00:00.000Z", sessionId: null as string | null };

describe("cockpit delete-local-data envelope", () => {
  it("keeps the local reset local while no session has ever existed", () => {
    const envelope = mapCockpitUiCommandToRuntimeCommandEnvelope(
      { type: "delete_local_product_data", scope: "settings" },
      { ...context, sessionId: null },
    );

    expect(envelope).toBeNull();
  });

  it("addresses the reset to the known session when one exists", () => {
    const envelope = mapCockpitUiCommandToRuntimeCommandEnvelope(
      { type: "delete_local_product_data", scope: "session_artifacts" },
      { ...context, sessionId: "session_1" },
    );

    expect(envelope).toMatchObject({
      commandId: "delete_local_product_data",
      sessionId: "session_1",
      payload: { scope: "session_artifacts" },
    });
  });
});
