import type { HhFillOrAttachCoverLetterCommand } from "../../contracts/hhCommands";
import type { HhDiagnosticCode } from "../../contracts/HhDiagnosticCode";
import { HH_COMMAND_IDS } from "../../contracts/hhCommandIds";
import { HH_CURRENT_DOM_SIGNATURES as S } from "../../dom-signatures/hhCurrentDomSignatures";
import { mutationSurfaceAvailable, responseForm, setValue, waitFor } from "./responseFillDom";
import { verifyHhCoverLetter, type HhCoverLetterVerification } from "./verifyHhCoverLetter";

export type HhCoverLetterFillObservation = HhCoverLetterVerification & {
  status: "verified" | "manual_required" | "blocked";
  generatedFinalLetterId: string;
  submitAttempted: false;
  diagnostics: HhDiagnosticCode[];
  evidenceRefs: string[];
};

export async function fillHhCoverLetter(document: Document, command: HhFillOrAttachCoverLetterCommand): Promise<HhCoverLetterFillObservation> {
  const text = command.finalCoverLetterText;
  if (command.commandId !== HH_COMMAND_IDS.fillOrAttachCoverLetter || !text.trim()) return result(command, verifyHhCoverLetter(null, text, "missing"), "blocked", ["cover_letter_verification_failed"]);
  const form = responseForm(document);
  const followup = document.querySelector(S.response.followupForm);
  const followupField = followup?.querySelector(S.response.followupLetterTextarea) as HTMLTextAreaElement | null;
  if (followup) {
    if (!mutationSurfaceAvailable(followup)) return result(command, verifyHhCoverLetter(null, text, "missing"), "blocked", ["response_form_snapshot_scope_required"]);
    if (!followupField) return result(command, verifyHhCoverLetter(null, text, "missing"), "manual_required", ["cover_letter_surface_missing"]);
    setValue(followupField, text);
    const verification = verifyHhCoverLetter(followupField, text, "followup");
    return result(command, verification, verification.exactMatch ? "verified" : "manual_required", verification.exactMatch ? [] : ["cover_letter_verification_failed"]);
  }
  if (form && !mutationSurfaceAvailable(form)) return result(command, verifyHhCoverLetter(null, text, "missing"), "blocked", ["response_form_snapshot_scope_required"]);
  let field = form?.querySelector(S.response.requiredLetterTextarea) as HTMLTextAreaElement | null;
  if (!field && form) {
    (form.querySelector(S.response.addCoverLetter) as HTMLElement | null)?.click();
    field = await waitFor(() => form.querySelector(S.response.requiredLetterTextarea) as HTMLTextAreaElement | null);
  }
  if (!field) return result(command, verifyHhCoverLetter(null, text, "missing"), "manual_required", ["cover_letter_surface_missing"]);
  setValue(field, text);
  const verification = verifyHhCoverLetter(field, text, "pre_submit");
  return result(command, verification, verification.exactMatch ? "verified" : "manual_required", verification.exactMatch ? [] : ["cover_letter_verification_failed"]);
}

function result(command: HhFillOrAttachCoverLetterCommand, verification: HhCoverLetterVerification, status: HhCoverLetterFillObservation["status"], diagnostics: HhDiagnosticCode[]): HhCoverLetterFillObservation {
  return {
    ...verification, status, generatedFinalLetterId: command.generatedFinalLetterId, submitAttempted: false, diagnostics,
    evidenceRefs: [`runtime_instruction:${command.operationId}`, `virtual_mutation_plan:${command.virtualMutationPlanId}`, `response_form:${command.responseFormSnapshotId}`, `letter:${command.generatedFinalLetterId}`],
  };
}
