export type PolicyGuardDecisionKind = "allow" | "deny" | "park" | "manual_attention" | "retry";

export type PolicyGuardDecision = {
  guardName: string;
  decision: PolicyGuardDecisionKind;
  reasonCode: string;
  evidenceRefs: string[];
  createdAt: string;
  details?: Record<string, unknown>;
};

export function denyGuard(guardName: string, reasonCode: string, createdAt: string, evidenceRefs: string[] = []): PolicyGuardDecision {
  return { guardName, decision: "deny", reasonCode, evidenceRefs, createdAt };
}

export function allowGuard(guardName: string, createdAt: string, evidenceRefs: string[] = []): PolicyGuardDecision {
  return { guardName, decision: "allow", reasonCode: "allowed", evidenceRefs, createdAt };
}

export function parkGuard(guardName: string, reasonCode: string, createdAt: string, evidenceRefs: string[] = []): PolicyGuardDecision {
  return { guardName, decision: "park", reasonCode, evidenceRefs, createdAt };
}

export function manualAttentionGuard(guardName: string, reasonCode: string, createdAt: string, evidenceRefs: string[] = []): PolicyGuardDecision {
  return { guardName, decision: "manual_attention", reasonCode, evidenceRefs, createdAt };
}

export function retryGuard(guardName: string, reasonCode: string, createdAt: string, evidenceRefs: string[] = []): PolicyGuardDecision {
  return { guardName, decision: "retry", reasonCode, evidenceRefs, createdAt };
}
