import type { RuntimeState } from "../state/RuntimeState";

export type RuntimeStage2ResumeChoiceOption = {
  key: string;
  resumeId: string;
  title: string;
};

export type RuntimeStage2ResumeChoiceConfig =
  | { mode: "resume_choice_inactive"; allowedOptions: readonly RuntimeStage2ResumeChoiceOption[]; disabledReason?: undefined }
  | { mode: "resume_choice_active"; allowedOptions: readonly RuntimeStage2ResumeChoiceOption[]; instruction: string; disabledReason?: undefined }
  | { mode: "resume_choice_active"; allowedOptions: readonly RuntimeStage2ResumeChoiceOption[]; instruction: string; disabledReason: string };

export function buildRuntimeStage2ResumeChoiceConfig(state: RuntimeState): RuntimeStage2ResumeChoiceConfig {
  const policy = state.sessionSnapshot?.resumePolicySnapshot;
  if (policy?.resumeUsageMode !== "semantic_best_fit") return { mode: "resume_choice_inactive", allowedOptions: [] };
  const allowedOptions = buildRuntimeStage2ResumeChoiceOptions(state);
  const instruction = policy.instructionForSemanticResumeChoice.trim();
  if (allowedOptions.length < 2) return { mode: "resume_choice_active", allowedOptions, instruction, disabledReason: "semantic_resume_options_missing" };
  if (instruction.length < 20) return { mode: "resume_choice_active", allowedOptions, instruction, disabledReason: "semantic_resume_instruction_missing" };
  if (!policy.semanticDefaultResumeId || !policy.selectedResumeIds.includes(policy.semanticDefaultResumeId)) return { mode: "resume_choice_active", allowedOptions, instruction, disabledReason: "semantic_default_resume_missing" };
  return { mode: "resume_choice_active", allowedOptions, instruction };
}

export function buildRuntimeStage2ResumeChoiceOptions(state: RuntimeState): RuntimeStage2ResumeChoiceOption[] {
  const policy = state.sessionSnapshot?.resumePolicySnapshot;
  if (!policy) return [];
  const selectedResumeById = new Map((policy.selectedResumes ?? []).map((resume) => [resume.id, resume]));
  return policy.selectedResumeIds
    .map((resumeId, index) => {
      const resume = selectedResumeById.get(resumeId);
      return resume?.title.trim() ? { key: `R${index + 1}`, resumeId, title: resume.title.trim() } : null;
    })
    .filter((option): option is RuntimeStage2ResumeChoiceOption => Boolean(option));
}

export function formatRuntimeStage2ResumeChoiceOptions(options: readonly RuntimeStage2ResumeChoiceOption[]): string {
  return options.map((option) => [`KEY: ${option.key}`, `TITLE: ${option.title}`].join("\n")).join("\n\n");
}
