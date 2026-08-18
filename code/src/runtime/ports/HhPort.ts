import type { AdapterCommandResult } from "../contracts/AdapterCommandResult";
import type { HhCollectCandidateCrmCommand, HhCollectSearchPageCommand, HhCollectSearchPaginationCommand, HhExecuteResponseFlowCommand, HhFillNativeTestAnswersCommand, HhInspectCurrentContextCommand, HhRaiseResumeCommand, HhReadNativeTestCommand, HhScanResumesCommand, HhScrapeVacancyCommand, HhSubmitResponseAttemptCommand } from "../../adapters/hh/contracts/hhCommands";
import type { HhCurrentContextObservation, HhResumeInventoryObservation, HhResumeUpkeepObservation, HhSearchPageObservation, HhVacancyObservation } from "../../adapters/hh/contracts/hhObservations";
import type { HhEmployerObservation } from "../../adapters/hh/candidate-crm/HhCandidateCrmObservation";
import type { HhResponseFlowObservation } from "../../adapters/hh/response/HhResponseFlowObservation";
import type { HhSubmitAttemptObservation } from "../../adapters/hh/submit/HhSubmitAttemptObservation";
import type { HhNativeTestObservation } from "../../adapters/hh/page-recognition/response-fill/readHhNativeTest";
import type { HhNativeTestFillObservation } from "../../adapters/hh/page-recognition/response-fill/fillHhNativeTestAnswers";

export type HhCollectCompanyCommand = Omit<HhCollectCandidateCrmCommand, "surface" | "employerId"> & {
  surface: "employer";
  employerId: string;
};

export interface HhPort {
  inspectCurrentContext(command: HhInspectCurrentContextCommand): Promise<AdapterCommandResult<HhCurrentContextObservation>>;
  collectSearchPage(command: HhCollectSearchPageCommand): Promise<AdapterCommandResult<HhSearchPageObservation>>;
  collectSearchPagination(command: HhCollectSearchPaginationCommand): Promise<AdapterCommandResult<HhSearchPageObservation>>;
  scanResumes?(command: HhScanResumesCommand): Promise<AdapterCommandResult<HhResumeInventoryObservation>>;
  raiseResume?(command: HhRaiseResumeCommand): Promise<AdapterCommandResult<HhResumeUpkeepObservation>>;
  scrapeVacancy(command: HhScrapeVacancyCommand): Promise<AdapterCommandResult<HhVacancyObservation>>;
  collectCompany?(command: HhCollectCompanyCommand): Promise<AdapterCommandResult<HhEmployerObservation>>;
  readNativeTest?(command: HhReadNativeTestCommand): Promise<AdapterCommandResult<HhNativeTestObservation>>;
  fillNativeTestAnswers?(command: HhFillNativeTestAnswersCommand): Promise<AdapterCommandResult<HhNativeTestFillObservation>>;
  executeResponseFlow?(command: HhExecuteResponseFlowCommand): Promise<AdapterCommandResult<HhResponseFlowObservation>>;
  submitResponseAttempt?(command: HhSubmitResponseAttemptCommand): Promise<AdapterCommandResult<HhSubmitAttemptObservation>>;
}
