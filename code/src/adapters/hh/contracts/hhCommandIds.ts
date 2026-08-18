export const HH_COMMAND_IDS = {
  inspectCurrentContext: "hh.inspect_current_context",
  collectSearchPage: "hh.collect_search_page",
  collectSearchPagination: "hh.collect_search_pagination",
  scrapeVacancy: "hh.scrape_vacancy",
  inspectResponsePath: "hh.inspect_response_path",
  openResponsePath: "hh.open_response_path",
  readResponseMatrix: "hh.read_response_matrix",
  applyResumeSelection: "hh.apply_resume_selection",
  fillOrAttachCoverLetter: "hh.fill_or_attach_cover_letter",
  readNativeTest: "hh.read_native_test",
  fillNativeTestAnswers: "hh.fill_native_test_answers",
  executeResponseFlow: "hh.execute_response_flow",
  submitResponseAttempt: "hh.submit_response_attempt",
  confirmPostClickEvidence: "hh.confirm_post_click_evidence",
  scanResumes: "hh.scan_resumes",
  raiseResume: "hh.raise_resume",
  collectCandidateCrm: "hh.collect_candidate_crm",
  sendCandidateCrmReply: "hh.send_candidate_crm_reply",
  observeBlockerState: "hh.observe_blocker_state",
  probeGlobalBlockerState: "hh.probe_global_blocker_state",
  probeSourceState: "hh.probe_source_state",
  probeResumeUpkeepState: "hh.probe_resume_upkeep_state",
} as const;

export const HH_COMMAND_ID_VALUES = Object.values(HH_COMMAND_IDS);

export type HhCommandId = (typeof HH_COMMAND_IDS)[keyof typeof HH_COMMAND_IDS];
