import type { SourceInput } from "../source/SourceInput";

export type SessionPlanLaunchKind =
  | "planned_sources"
  | "current_context"
  | "uploaded_vacancy_table"
  | "uploaded_search_table";

export type SessionPlan = {
  planId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  launchKind: SessionPlanLaunchKind;
  sources: SourceInput[];
  draftSettingsRef?: string;
  validationSummary: Record<string, unknown>;
  sourceStats: Record<string, number>;
};
