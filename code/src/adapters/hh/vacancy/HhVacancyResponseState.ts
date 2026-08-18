export type HhVacancyResponseState =
  | "ordinary_response_path_present"
  | "ordinary_response_path_absent"
  | "already_applied"
  | "discard_or_rejected"
  | "invited"
  | "archived"
  | "deleted"
  | "unavailable"
  | "global_blocker"
  | "vacancy_specific_permission_or_login"
  | "unknown_response_surface";
