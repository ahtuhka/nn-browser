import {
  GOOGLE_FORMS_COMMAND_IDS,
  fillGoogleFormsCurrentPage,
  readGoogleFormsPage,
  scheduleGoogleFormsAdvance,
  type GoogleFormsCommand,
  type GoogleFormsFillCurrentPageCommand,
  type GoogleFormsAdvanceCommand,
} from "../../adapters/google-forms/googleFormsPage";
import type { BridgeJobEnvelope } from "../../runtime/contracts/BridgeJobEnvelope";
import type { BridgeJobResultRecord } from "../../runtime/contracts/BridgeJobResultRecord";

export async function runGoogleFormsContentBridgeJob(
  envelope: BridgeJobEnvelope<GoogleFormsCommand>,
  documentRef: Document = globalThis.document,
): Promise<BridgeJobResultRecord> {
  const startedAt = new Date().toISOString();
  const assertNotCancelled = () => {
    if (envelope.cancellation.cancelledAt) throw new Error("user_control_cancelled_bridge_job");
  };
  try {
    assertNotCancelled();
    const command = envelope.payload;
    const observation = command.commandId === GOOGLE_FORMS_COMMAND_IDS.inspect
      ? await readGoogleFormsPage(documentRef, command.formId)
      : command.commandId === GOOGLE_FORMS_COMMAND_IDS.fillCurrentPage
        ? await fillGoogleFormsCurrentPage(documentRef, command as GoogleFormsFillCurrentPageCommand, assertNotCancelled)
        : await scheduleGoogleFormsAdvance(documentRef, command as GoogleFormsAdvanceCommand, assertNotCancelled);
    const evidenceRefs = "evidenceRefs" in observation ? observation.evidenceRefs : [`google_form_observed:${command.formId}`];
    return {
      bridgeJobId: envelope.bridgeJobId,
      sessionId: envelope.sessionId,
      correlationId: envelope.correlationId,
      commandId: envelope.commandId,
      target: "google_forms",
      status: "succeeded",
      startedAt,
      finishedAt: new Date().toISOString(),
      timeoutMs: envelope.timeoutMs,
      attempt: envelope.attempt,
      frameMetadata: envelope.frameMetadata,
      evidenceRefs,
      adapterCommandResult: {
        kind: "success",
        observation,
        diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high", evidenceRefs },
      },
      diagnostics: { contentScript: "googleFormsContentScript" },
    };
  } catch (error) {
    return {
      bridgeJobId: envelope.bridgeJobId,
      sessionId: envelope.sessionId,
      correlationId: envelope.correlationId,
      commandId: envelope.commandId,
      target: "google_forms",
      status: envelope.cancellation.cancelledAt ? "cancelled" : "failed",
      startedAt,
      finishedAt: new Date().toISOString(),
      timeoutMs: envelope.timeoutMs,
      attempt: envelope.attempt,
      frameMetadata: envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: { contentScript: "googleFormsContentScript", failureReason: error instanceof Error ? error.message : String(error) },
    };
  }
}
