import type { HhApplyResumeSelectionCommand } from "../../contracts/hhCommands";
import { HH_COMMAND_IDS } from "../../contracts/hhCommandIds";
import type { HhDiagnosticCode } from "../../contracts/HhDiagnosticCode";
import { HH_CURRENT_DOM_SIGNATURES as S } from "../../dom-signatures/hhCurrentDomSignatures";
import { emit, mutationSurfaceAvailable, responseForm, setChecked } from "./responseFillDom";

export type HhVisibleResumeOption = {
  resumeId: string | null;
  title: string | null;
  selected: boolean;
  disabled: boolean;
  evidenceRefs: string[];
};

export type HhResumeSelectionObservation = {
  status: "verified" | "manual_required" | "blocked";
  intendedResumeId: string;
  actualResumeId: string | null;
  selectionBasis: HhApplyResumeSelectionCommand["selectionBasis"];
  exactSelectionVerified: boolean;
  visibleOptions: HhVisibleResumeOption[];
  submitAttempted: false;
  diagnostics: HhDiagnosticCode[];
  evidenceRefs: string[];
};

export async function applyHhResumeSelection(document: Document, command: HhApplyResumeSelectionCommand): Promise<HhResumeSelectionObservation> {
  const blocked = (code: HhDiagnosticCode, status: "manual_required" | "blocked" = "manual_required"): HhResumeSelectionObservation => ({
    status, intendedResumeId: command.intendedResumeId, actualResumeId: null, selectionBasis: command.selectionBasis,
    exactSelectionVerified: false, visibleOptions: [], submitAttempted: false, diagnostics: [code], evidenceRefs: [`runtime_instruction:${command.operationId}`],
  });
  const basisValid = command.selectionBasis === "intended" ? command.selectedResumeId === command.intendedResumeId : command.selectedResumeId !== command.intendedResumeId;
  if (command.commandId !== HH_COMMAND_IDS.applyResumeSelection || !basisValid || !command.allowedResumeIds.includes(command.selectedResumeId)) return blocked("resume_selection_not_runtime_allowed", "blocked");
  const form = responseForm(document);
  if (!form || !mutationSurfaceAvailable(form)) return blocked("response_form_snapshot_scope_required", "blocked");
  const options = [...document.querySelectorAll(S.response.resumeSelectorOption)].filter((item) => item.querySelector(S.response.resumeTitle)) as HTMLElement[];
  const option = options.find((item) => optionId(item) === command.selectedResumeId);
  const input = option?.querySelector(S.response.resumeRadio) as HTMLInputElement | null;
  if (!option || option.getAttribute(S.response.resumeSelectorDisabledAttribute) === "true" || input?.disabled) return blocked("resume_mismatch");
  if (!selected(option, input)) {
    option.click();
    if (input && !input.checked) {
      for (const other of options) {
        const otherInput = other.querySelector(S.response.resumeRadio) as HTMLInputElement | null;
        if (otherInput) setChecked(otherInput, optionId(other) === command.selectedResumeId);
        other.setAttribute(S.response.resumeSelectorSelectedAttribute, optionId(other) === command.selectedResumeId ? "true" : "false");
      }
      emit(option, "change");
    }
  }
  const verified = selected(option, input) && options.every((item) => optionId(item) === command.selectedResumeId || !selected(item, item.querySelector(S.response.resumeRadio) as HTMLInputElement | null));
  return {
    status: verified ? "verified" : "manual_required", intendedResumeId: command.intendedResumeId,
    actualResumeId: verified ? command.selectedResumeId : null, selectionBasis: command.selectionBasis,
    exactSelectionVerified: verified, visibleOptions: options.map(readVisibleOption), submitAttempted: false,
    diagnostics: verified ? [] : ["resume_selection_verification_failed"],
    evidenceRefs: [`runtime_instruction:${command.operationId}`, `virtual_mutation_plan:${command.virtualMutationPlanId}`, `response_form:${command.responseFormSnapshotId}`, `resume:${command.selectedResumeId}`],
  };
}

function readVisibleOption(option: Element): HhVisibleResumeOption {
  const input = option.querySelector(S.response.resumeRadio) as HTMLInputElement | null;
  const resumeId = optionId(option);
  return {
    resumeId,
    title: option.querySelector(S.response.resumeTitle)?.textContent?.replace(/\s+/g, " ").trim() || null,
    selected: selected(option, input),
    disabled: option.getAttribute(S.response.resumeSelectorDisabledAttribute) === "true" || Boolean(input?.disabled),
    evidenceRefs: [resumeId ? `resume:${resumeId}` : "resume:unresolved", S.response.resumeSelectorOption],
  };
}

function optionId(option: Element): string | null {
  return option.getAttribute(S.response.resumeSelectorOptionIdAttribute) ?? (option.querySelector(S.response.resumeRadio) as HTMLInputElement | null)?.value ?? null;
}

function selected(option: Element, input: HTMLInputElement | null): boolean {
  return input ? input.checked : option.getAttribute(S.response.resumeSelectorSelectedAttribute) === "true";
}
