import { HH_COMMAND_IDS, type HhCommandId } from "./hhCommandIds";
import type { HhCommandPayloadByCommandId } from "./HhCommandPayload";

export type HhCommandBase = {
  commandId: HhCommandId;
  operationId: string;
  sessionId: string;
  correlationId: string;
  controlEpoch?: number;
};

export type HhCommandEnvelope<TCommandId extends HhCommandId> = HhCommandBase &
  HhCommandPayloadByCommandId[TCommandId] & {
    commandId: TCommandId;
  };

export type HhInspectCurrentContextCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.inspectCurrentContext>;
export type HhCollectSearchPageCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.collectSearchPage>;
export type HhCollectSearchPaginationCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.collectSearchPagination>;
export type HhScrapeVacancyCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.scrapeVacancy>;
export type HhInspectResponsePathCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.inspectResponsePath>;
export type HhOpenResponsePathCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.openResponsePath>;
export type HhReadResponseMatrixCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.readResponseMatrix>;
export type HhApplyResumeSelectionCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.applyResumeSelection>;
export type HhFillOrAttachCoverLetterCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.fillOrAttachCoverLetter>;
export type HhReadNativeTestCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.readNativeTest>;
export type HhFillNativeTestAnswersCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.fillNativeTestAnswers>;
export type HhExecuteResponseFlowCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.executeResponseFlow>;
export type HhSubmitResponseAttemptCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.submitResponseAttempt>;
export type HhConfirmPostClickEvidenceCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.confirmPostClickEvidence>;
export type HhScanResumesCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.scanResumes>;
export type HhRaiseResumeCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.raiseResume>;
export type HhCollectCandidateCrmCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.collectCandidateCrm>;
export type HhSendCandidateCrmReplyCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.sendCandidateCrmReply>;
export type HhObserveBlockerStateCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.observeBlockerState>;
export type HhProbeGlobalBlockerStateCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.probeGlobalBlockerState>;
export type HhProbeSourceStateCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.probeSourceState>;
export type HhProbeResumeUpkeepStateCommand = HhCommandEnvelope<typeof HH_COMMAND_IDS.probeResumeUpkeepState>;

export type HhCommand =
  | HhInspectCurrentContextCommand
  | HhCollectSearchPageCommand
  | HhCollectSearchPaginationCommand
  | HhScrapeVacancyCommand
  | HhInspectResponsePathCommand
  | HhOpenResponsePathCommand
  | HhReadResponseMatrixCommand
  | HhApplyResumeSelectionCommand
  | HhFillOrAttachCoverLetterCommand
  | HhReadNativeTestCommand
  | HhFillNativeTestAnswersCommand
  | HhExecuteResponseFlowCommand
  | HhSubmitResponseAttemptCommand
  | HhConfirmPostClickEvidenceCommand
  | HhScanResumesCommand
  | HhRaiseResumeCommand
  | HhCollectCandidateCrmCommand
  | HhSendCandidateCrmReplyCommand
  | HhObserveBlockerStateCommand
  | HhProbeGlobalBlockerStateCommand
  | HhProbeSourceStateCommand
  | HhProbeResumeUpkeepStateCommand;
