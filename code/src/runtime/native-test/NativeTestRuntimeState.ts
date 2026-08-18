import type { HhResolvedNativeTestAnswer } from "../../adapters/hh/contracts/HhCommandPayload";
import type { HhNativeTestFillObservation } from "../../adapters/hh/page-recognition/response-fill/fillHhNativeTestAnswers";
import type { HhNativeTestObservation } from "../../adapters/hh/page-recognition/response-fill/readHhNativeTest";

export type NativeTestAnswerPlan = {
  acceptedAnswerSetId: string;
  answers: HhResolvedNativeTestAnswer[];
  answeredQuestionKeys: string[];
  optionalSkippedQuestionKeys: string[];
};

export type CurrentNativeTestRuntimeState = {
  vacancyId: string;
  responseUrl: string;
  status: "absent" | "observed" | "answer_accepted" | "filled" | "manual_required";
  attemptCount: number;
  retryContext?: string;
  manualReasonCode?: string;
  manualReason?: string;
  observation?: HhNativeTestObservation;
  answerPlan?: NativeTestAnswerPlan;
  fillObservation?: HhNativeTestFillObservation;
};
