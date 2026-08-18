export const HH_TAB_OWNERSHIP_VALUES = [
  "user_owned_current_tab",
  "runtime_owned_ephemeral_tab",
  "runtime_owned_reused_source_tab",
] as const;

export type HhTabOwnership = (typeof HH_TAB_OWNERSHIP_VALUES)[number];
