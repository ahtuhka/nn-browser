export const HH_SOURCE_ACQUISITION_MODES = [
  "current_open_hh_context",
  "provided_source_urls",
  "uploaded_source_list",
  "runtime_recovery_reopen",
] as const;

export type HhSourceAcquisitionMode = (typeof HH_SOURCE_ACQUISITION_MODES)[number];
