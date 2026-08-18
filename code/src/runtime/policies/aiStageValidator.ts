import { parseStage0PromptInjectionSanitize } from "../../prompts/parsers/stage0PromptInjectionSanitizeParser";
import { parseStage1RouteFitCapsule } from "../../prompts/parsers/stage1RouteFitCapsuleParser";
import { parseStage2ResponsePlan } from "../../prompts/parsers/stage2ResponsePlanParser";
import { parseStage3CoverLetter } from "../../prompts/parsers/stage3CoverLetterParser";
import type { SessionFitContract } from "../../domain/fit-contract/FitContract";

export const aiStageValidator = {
  stage0: parseStage0PromptInjectionSanitize,
  stage1: (text: string, fitContract?: SessionFitContract) => parseStage1RouteFitCapsule(text, fitContract),
  stage2FixedResume: (text: string) => parseStage2ResponsePlan(text, "resume_choice_inactive"),
  stage3: parseStage3CoverLetter,
};
