import type { RuntimeState } from "../state/RuntimeState";
import { buildHhResponseSubmissionHistory, type HhResponseSubmissionHistory } from "../hh-response-pacing/HhResponseSubmissionHistory";

export interface RuntimeSessionStore {
  readActiveSessionId(): Promise<string | undefined>;
  readSession(sessionId: string): Promise<RuntimeState | undefined>;
  readSessions?(): Promise<RuntimeState[]>;
  readResponseSubmissionHistory(): Promise<HhResponseSubmissionHistory>;
  writeActiveSessionId(sessionId: string): Promise<void>;
  writeSession(state: RuntimeState): Promise<void>;
  writeSessionPreservingActiveId(state: RuntimeState): Promise<void>;
  pruneInactiveSessions?(activeSessionId: string): Promise<void>;
}

export const STALE_RUNTIME_CONTROL_EPOCH_ERROR = "runtime_session_stale_control_epoch";

export function assertRuntimeControlEpochCurrent(
  persisted: Pick<RuntimeState, "controlEpoch"> | undefined,
  incoming: Pick<RuntimeState, "controlEpoch">,
): void {
  if (persisted && persisted.controlEpoch > incoming.controlEpoch) {
    throw new Error(STALE_RUNTIME_CONTROL_EPOCH_ERROR);
  }
}

export function createMemoryRuntimeSessionStore(): RuntimeSessionStore {
  const sessions = new Map<string, RuntimeState>();
  let responseSubmissionHistory: HhResponseSubmissionHistory = { source: "response_ledger", records: [] };
  let activeSessionId: string | undefined;

  function persistState(state: RuntimeState): void {
    assertRuntimeControlEpochCurrent(sessions.get(state.sessionId), state);
    responseSubmissionHistory = buildHhResponseSubmissionHistory({ ...state, responseSubmissionHistory });
    sessions.set(state.sessionId, { ...state, responseSubmissionHistory });
  }

  return {
    async readActiveSessionId() {
      return activeSessionId;
    },
    async readSession(sessionId) {
      const state = sessions.get(sessionId);
      return state ? { ...state, responseSubmissionHistory } : undefined;
    },
    async readSessions() {
      return [...sessions.values()].map((state) => ({ ...state, responseSubmissionHistory }));
    },
    async readResponseSubmissionHistory() {
      return responseSubmissionHistory;
    },
    async writeActiveSessionId(sessionId) {
      activeSessionId = sessionId;
    },
    async writeSession(state) {
      persistState(state);
      activeSessionId = state.sessionId;
    },
    async writeSessionPreservingActiveId(state) {
      persistState(state);
    },
    async pruneInactiveSessions(activeId) {
      if (activeSessionId !== activeId) return;
      for (const sessionId of sessions.keys()) {
        if (sessionId === activeId) continue;
        sessions.delete(sessionId);
      }
    },
  };
}
