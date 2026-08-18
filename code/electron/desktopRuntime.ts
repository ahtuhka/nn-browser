import { setImmediate as yieldToEventLoop } from "node:timers/promises";
import { HH_COMMAND_IDS } from "../src/adapters/hh/contracts/hhCommandIds";
import type { HhInspectCurrentContextBridgeRequest, HhRaiseResumeBridgeRequest, HhScanResumesBridgeRequest, RuntimeBridgeRequest } from "../src/desktop/runtimeBridgeMessages";
import { createDesktopRuntimeKernel, shouldRunDurableWorkflow } from "../src/desktop/runtimeKernel";
import { RUNTIME_BRIDGE_KINDS } from "../src/runtime/contracts/runtimeBridgeKinds";
import { WAKE_REASON_ID_MAP, type WakeReasonId } from "../src/runtime/contracts/wakeReasons";
import { RUNTIME_COMMAND_ID_MAP, RUNTIME_COMMAND_IDS } from "../src/runtime/commands/runtimeCommandIds";
import { pauseSession } from "../src/runtime/commands/pauseSession";
import { acceptCurrentBrowserContextObservation } from "../src/runtime/integration-readiness/CurrentBrowserContextResolution";
import { createRuntimeOrchestrator } from "../src/runtime/orchestrator";
import { runParkingResumeCheck } from "../src/runtime/orchestrator/parkingResumeRunner";
import type { RuntimeSessionStore } from "../src/runtime/storage/RuntimeSessionStore";
import type { RuntimeState } from "../src/runtime/state/RuntimeState";
import type { RuntimePorts, RuntimeTraceSink } from "../src/runtime/workflow/executeEffect";
import { createElectronRuntimePorts, type ElectronRuntimeBrowserPort } from "./electronRuntimePorts";
import { parseSpaceId, type AccountSpaceHealth, type DeepSeekSpaceInspection } from "../src/desktop/contracts";
import type { CandidateCrmStore } from "./candidateCrmStore";
import type { CandidateProfile } from "../src/domain/profile/CandidateProfile";
import { candidateContextRevision, readConfirmedCandidateFacts, readPriorVacancyWorkForCandidates, syncRuntimeVacancyEvaluations } from "./candidateCrmRuntimeIntegration";
import { eligibleDeepSeekSpaceIds, reconcileDeepSeekSpaceStatuses, type DeepSeekSpaceRuntimeStatus } from "../src/runtime/deepseek-space-pool/DeepSeekSpacePool";
import { findOpenParkingResumeRecord, markParkingConditionVerifiedClear } from "../src/runtime/parking/ParkingResumeLedger";
import { DEFAULT_DEEPSEEK_SETTINGS, resolveDeepSeekSettingsForSpace } from "../src/domain/settings/DeepSeekSettings";
import { DEEPSEEK_COMMAND_IDS } from "../src/adapters/deepseek/contracts/deepseekCommandIds";
import type { VacancyRef } from "../src/domain/vacancy/VacancyRef";
import type { ElectronRuntimePorts } from "./electronRuntimePorts";
import { buildRuntimeHotProjection } from "../src/runtime/truth/buildRuntimeTruthProjection";
import { MAX_RUNTIME_REQUEST_BYTES } from "../src/desktop/runtimeRequestLimits";

type DesktopRuntimeRequest = RuntimeBridgeRequest | HhInspectCurrentContextBridgeRequest | HhScanResumesBridgeRequest | HhRaiseResumeBridgeRequest;

const FOREGROUND_WAKE_MAX_SLICES = 120;
const FOREGROUND_WAKE_DRAIN_BUDGET_MS = 25_000;
const FOREGROUND_WAKE_LONG_SLICE_MS = 10_000;
const IDLE_WAKE_RECHECK_MS = 250;
const PARKED_WAKE_RECHECK_MS = 30_000;
const CRM_SYNC_COALESCE_MS = 500;
const CRM_SYNC_MAX_RETRIES = 2;
const runtimeCommandIds = new Set<string>(RUNTIME_COMMAND_IDS);
export type DesktopRuntimeCandidateCrmIntegration = {
  store: CandidateCrmStore;
  archiveRuntimeState?(state: RuntimeState, boundary?: { endedAt: string; endReason: "browser_closed" | "browser_reopened" | "restarted_by_user" }): Promise<void> | void;
  currentHhSpaceId(): string | null;
  currentHhSubjectKey(spaceId: string): Promise<string | null>;
  readCandidateProfile?(): Promise<CandidateProfile | null>;
  beforeAutoApplyStart?(): Promise<void>;
  onError(error: unknown): void;
};
export type DesktopRuntimeSettingsIntegration = {
  claimResumeUpkeepAttempt(spaceId: string): Promise<{ allowed: true } | { allowed: false; reason: "disabled" | "not_due" | "settings_unreadable" }>;
};

export class DesktopRuntime {
  readonly #browser: ElectronRuntimeBrowserPort;
  readonly #store: RuntimeSessionStore;
  readonly #onBindingLockChange: () => void;
  readonly #ports: RuntimePorts;
  readonly #electronPorts: ElectronRuntimePorts;
  readonly #orchestrator: ReturnType<typeof createRuntimeOrchestrator>;
  readonly #kernel: ReturnType<typeof createDesktopRuntimeKernel>;
  readonly #candidateCrm?: DesktopRuntimeCandidateCrmIntegration;
  readonly #onUnexpectedPumpError: (error: unknown) => void;
  readonly #settings?: DesktopRuntimeSettingsIntegration;
  #pumpInFlight: Promise<void> | null = null;
  #pumpRequested = false;
  #wakeTimer: ReturnType<typeof setTimeout> | null = null;
  #wakeDueAt: number | null = null;
  #crmSyncTimer: ReturnType<typeof setTimeout> | null = null;
  #pendingCrmSync: { state: RuntimeState; retryAttempt: number } | null = null;
  #crmSyncTail: Promise<void> = Promise.resolve();
  #shutdownInFlight: Promise<void> | null = null;
  #suspendInFlight: Promise<void> | null = null;
  readonly #syncedTerminalSignatures = new Map<string, string>();
  readonly #releasedTerminalSessionIds = new Set<string>();
  #disposed = false;
  #systemSuspended = false;
  #runtimeBindingLocked = true;

  constructor(
    browser: ElectronRuntimeBrowserPort,
    store: RuntimeSessionStore,
    onBindingLockChange: () => void = () => undefined,
    candidateCrm?: DesktopRuntimeCandidateCrmIntegration,
    onUnexpectedPumpError: (error: unknown) => void = (error) => candidateCrm?.onError(error),
    runtimeTrace?: RuntimeTraceSink,
    settings?: DesktopRuntimeSettingsIntegration,
  ) {
    this.#browser = browser;
    this.#store = store;
    this.#onBindingLockChange = onBindingLockChange;
    this.#candidateCrm = candidateCrm;
    this.#onUnexpectedPumpError = onUnexpectedPumpError;
    this.#settings = settings;
    const baseBrowserPorts = createElectronRuntimePorts(browser, (sessionId) => this.#assertHhSubjectLeaseForSession(sessionId));
    this.#electronPorts = baseBrowserPorts;
    const browserPorts = runtimeTrace ? { ...baseBrowserPorts, runtimeTrace } : baseBrowserPorts;
    this.#ports = candidateCrm ? {
      ...browserPorts,
      candidatePriorWork: {
        readForCandidates: async (input) => readPriorVacancyWorkForCandidates(
          candidateCrm.store,
          input.hhSpaceId,
          input.hhSubjectKey,
          input.vacancyIds,
          input.vacancyFingerprints,
          input.routeResponsePolicy,
          {
            candidateProfileId: input.candidateProfileId,
            candidateKnowledgeUpdatedAt: input.confirmedCandidateFacts[0]?.updatedAt ?? null,
            candidateContextRevision: candidateContextRevision(input.candidateProfileId, input.confirmedCandidateFacts),
            contractRev: input.contractRev,
          },
        ),
      },
    } : browserPorts;
    this.#orchestrator = createRuntimeOrchestrator(this.#ports, store, {
      onTerminalParentCommit: (state) => this.#queueVacancyEvaluationSync(state),
    });
    this.#kernel = createDesktopRuntimeKernel("desktop_session", store, this.#orchestrator, 1, { deferDurableWorkflow: true });
  }

  async initialize(): Promise<void> {
    const activeSessionId = await this.#store.readActiveSessionId();
    const persistedState = activeSessionId ? await this.#store.readSession(activeSessionId) : undefined;
    if (persistedState) await this.#syncVacancyEvaluations(persistedState);
    await this.#terminateActiveRun("browser_reopened");
    await this.#refreshRuntimeBindingLock();
  }

  runtimeBindingLocked(): boolean {
    return this.#runtimeBindingLocked;
  }

  runtimeWorkActive(): boolean {
    return this.#pumpInFlight !== null;
  }

  async reconcileDeepSeekAccountHealth(health: readonly AccountSpaceHealth[]): Promise<void> {
    if (this.#disposed) return;
    if (this.#pumpInFlight) await this.#pumpInFlight;
    const activeSessionId = await this.#store.readActiveSessionId();
    const state = activeSessionId ? await this.#store.readSession(activeSessionId) : undefined;
    if (!state?.deepSeekSpacePool.spaceIds.length) return;
    const checkedAt = new Date().toISOString();
    const byId = new Map(health.filter((entry) => entry.kind === "deepseek").map((entry) => [entry.spaceId, entry]));
    const observed = Object.fromEntries(state.deepSeekSpacePool.spaceIds.flatMap((spaceId) => {
      const entry = byId.get(spaceId);
      if (!entry || entry.status === "busy" || entry.status === "checking" || entry.status === "unknown" || entry.status === "stale") return [];
      return [[spaceId, runtimeDeepSeekStatus(entry, checkedAt)]];
    }));
    if (!Object.keys(observed).length) return;
    const deepSeekSpacePool = reconcileDeepSeekSpaceStatuses(state.deepSeekSpacePool, observed);
    const readinessChanged = eligibleDeepSeekSpaceIds(deepSeekSpacePool).join("\0") !== eligibleDeepSeekSpaceIds(state.deepSeekSpacePool).join("\0");
    let next = { ...state, deepSeekSpacePool };
    const parking = findOpenParkingResumeRecord(next.parkingResumeLedger);
    if (eligibleDeepSeekSpaceIds(deepSeekSpacePool).length && (parking?.kind === "provider_blocked" || parking?.kind === "provider_unavailable_wait")) {
      next = { ...next, parkingResumeLedger: markParkingConditionVerifiedClear(next.parkingResumeLedger, parking.parkingResumeRecordId, checkedAt) };
      next = runParkingResumeCheck(next, parking.wakeReasonId, checkedAt);
    }
    await this.#store.writeSession(next);
    if (readinessChanged || next.parkingResumeLedger !== state.parkingResumeLedger) this.#schedulePump(0, true);
  }

  async readRuntimeBindingLocked(): Promise<boolean> {
    await this.#refreshRuntimeBindingLock();
    return this.#runtimeBindingLocked;
  }

  async assertRuntimeBindingMutable(): Promise<void> {
    if (await this.readRuntimeBindingLocked()) throw new Error("runtime_binding_locked");
  }

  async handle(value: unknown): Promise<unknown> {
    if (this.#disposed) return failure("desktop_runtime_disposed", "Рабочая среда NN закрывается.");
    if (this.#systemSuspended) return failure("desktop_runtime_suspended", "NN остановил работу, потому что компьютер спал или был заблокирован.");
    let request: DesktopRuntimeRequest;
    let freshStartSessionId: string | null = null;
    try {
      request = parseDesktopRuntimeRequest(value);
    } catch {
      return failure("runtime_request_invalid", "NN получил некорректную команду интерфейса.");
    }

    try {
      if (request.kind === HH_COMMAND_IDS.inspectCurrentContext) return this.#inspectCurrentContext(request);
      if (request.kind === HH_COMMAND_IDS.scanResumes) return this.#scanResumes(request);
      if (request.kind === HH_COMMAND_IDS.raiseResume) return this.#raiseResume(request);
      if (request.kind === RUNTIME_BRIDGE_KINDS.runtimeCommand && request.command.commandId === RUNTIME_COMMAND_ID_MAP.openDeepSeekSurface) {
        const response = await this.#kernel.handle(request);
        await this.#browser.showBoundSpace("deepseek");
        return response;
      }
      if (request.kind === RUNTIME_BRIDGE_KINDS.runtimeCommand && request.command.commandId === RUNTIME_COMMAND_ID_MAP.startOrResume) {
        const existing = await this.#store.readSession(request.command.sessionId);
        const mode = requestedRunMode(request.command.payload) ?? existing?.mode;
        const resumingExistingSession = Boolean(existing && requestedRunMode(request.command.payload) === undefined);
        if (!resumingExistingSession) freshStartSessionId = request.command.sessionId;
        try {
          await this.#browser.getBoundPage("hh");
        } catch {
          return failure("runtime_space_not_bound", "Выберите аккаунт HH перед запуском.");
        }
        if (resumingExistingSession && existing) {
          try {
            await this.#assertHhSubjectLease(existing);
          } catch {
            return failure("hh_identity_changed", "Аккаунт HH изменился после запуска сессии. Верните исходный аккаунт или сбросьте сессию и запустите новую.");
          }
          try {
            await this.#assertCandidateContextLease(existing);
          } catch {
            return failure("candidate_context_changed_restart_required", "Профиль или подтверждённые знания кандидата изменились. Сбросьте текущую сессию и запустите новую с обновлённым контекстом.");
          }
        } else request = await this.#prepareFreshStart(request, existing);
        let freshRequestedSpaceIds: string[] = [];
        if (mode !== "collect" && !resumingExistingSession) {
          try {
            freshRequestedSpaceIds = requestedDeepSeekSpaceIds(request.command.payload);
          } catch {
            return failure("deepseek_accounts_invalid", "Список аккаунтов DeepSeek повреждён. Вернитесь на шаг аккаунтов и выберите их заново.");
          }
          if (!freshRequestedSpaceIds.length) return failure("deepseek_accounts_missing", "Выберите хотя бы один готовый аккаунт DeepSeek на шаге запуска.");
        }
        if (mode !== "collect" && resumingExistingSession && existing) {
          let inspections: DeepSeekSpaceInspection[];
          try {
            inspections = await this.#browser.inspectDeepSeekSpaces();
          } catch {
            return failure("deepseek_accounts_check_failed", "Не удалось заново проверить аккаунты DeepSeek перед продолжением.");
          }
          const byId = new Map(inspections.map((inspection) => [inspection.spaceId, inspection]));
          const checkedAt = new Date().toISOString();
          const observed = Object.fromEntries(existing.deepSeekSpacePool.spaceIds.map((spaceId) => [
            spaceId,
            runtimeDeepSeekStatus(byId.get(spaceId), checkedAt),
          ]));
          const deepSeekSpacePool = reconcileDeepSeekSpaceStatuses(existing.deepSeekSpacePool, observed);
          await this.#store.writeSession({ ...existing, deepSeekSpacePool });
          if (!eligibleDeepSeekSpaceIds(deepSeekSpacePool).length) {
            return failure("deepseek_accounts_not_ready", "Ни один аккаунт DeepSeek из этой сессии сейчас не готов. Восстановите вход или дождитесь окончания охлаждения и нажмите «Продолжить».");
          }
        }
        if (mode !== "collect" && !resumingExistingSession) {
          let inspections: DeepSeekSpaceInspection[];
          try {
            inspections = await this.#browser.inspectDeepSeekSpaces();
          } catch {
            return failure("deepseek_accounts_check_failed", "Не удалось проверить аккаунты DeepSeek. Откройте шаг аккаунтов и нажмите «Проверить» ещё раз.");
          }
          const byId = new Map(inspections.map((inspection) => [inspection.spaceId, inspection]));
          const checkedAt = new Date().toISOString();
          const observed: Record<string, DeepSeekSpaceRuntimeStatus> = Object.fromEntries(freshRequestedSpaceIds.map((spaceId) => [spaceId, runtimeDeepSeekStatus(byId.get(spaceId), checkedAt)]));
          const usableSpaceIds: string[] = [];
          for (const spaceId of freshRequestedSpaceIds) {
            if (observed[spaceId]?.state !== "ready") continue;
            try {
              await this.#browser.getBoundPage("deepseek", spaceId);
              usableSpaceIds.push(spaceId);
            } catch {
              observed[spaceId] = { state: "unavailable", reason: "page_unavailable", changedAt: checkedAt };
            }
          }
          if (!usableSpaceIds.length) return failure("deepseek_accounts_not_ready", "Ни один выбранный аккаунт DeepSeek сейчас не готов. Восстановите вход или дождитесь окончания охлаждения и повторите запуск.");
          request = withDeepSeekSpaceStatuses(request, observed);
        }
        await this.#candidateCrm?.beforeAutoApplyStart?.();
      }

      if (request.kind === RUNTIME_BRIDGE_KINDS.runtimeCommand && request.command.commandId === RUNTIME_COMMAND_ID_MAP.verifyBlockerResolution) {
        const state = await this.#store.readSession(request.command.sessionId);
        if (state && !await this.#verifyGlobalWebBlockerInFreshTab(state)) {
          return failure("blocker_still_present", "Проблема ещё видна в новой вкладке. Исправьте её там и нажмите «Проверить снова».");
        }
      }

      const preDurableWakeState = request.kind === RUNTIME_BRIDGE_KINDS.runtimeCommand && shouldRunDurableWorkflow(request.command.commandId)
        ? await this.#store.readSession(request.command.sessionId)
        : undefined;
      const preControlState = request.kind === RUNTIME_BRIDGE_KINDS.runtimeCommand && isUserControlCommand(request.command.commandId)
        ? preDurableWakeState ?? await this.#store.readSession(request.command.sessionId)
        : undefined;
      if (preControlState && request.kind === RUNTIME_BRIDGE_KINDS.runtimeCommand && request.command.commandId === RUNTIME_COMMAND_ID_MAP.restartSession) {
        const fenced = await this.#fenceActiveRun(preControlState, "user_restart");
        await this.#syncVacancyEvaluations(fenced, true, { endedAt: request.command.issuedAt, endReason: "restarted_by_user" });
      }
      let response = await this.#kernel.handle(request);
      if (request.kind === RUNTIME_BRIDGE_KINDS.runtimeCommand && request.command.commandId === RUNTIME_COMMAND_ID_MAP.verifyBlockerResolution) {
        const verified = await this.#store.readSession(request.command.sessionId);
        if (verified) {
          // A newly created page is the recovery proof. Once it succeeds, remove
          // the parking brake immediately; otherwise the normal pump refuses to
          // run while the durable session still says hh_blocked.
          const resumed = runParkingResumeCheck(verified, WAKE_REASON_ID_MAP.adapterRetryDelay, request.command.issuedAt);
          if (resumed !== verified) await this.#store.writeSession(resumed);
          response = { ok: true, projection: buildRuntimeHotProjection(resumed, request.command.issuedAt) };
        }
      }
      if (request.kind === RUNTIME_BRIDGE_KINDS.runtimeCommand && preControlState && isUserControlCommand(request.command.commandId)) {
        const postControlState = await this.#store.readSession(preControlState.sessionId);
        if (postControlState && postControlState.controlEpoch > preControlState.controlEpoch) {
          await this.#browser.cancelPageAgentJobs({
            sessionId: preControlState.sessionId,
            controlEpoch: postControlState.controlEpoch,
            cancellationKeys: openBridgeCancellationKeys(preControlState),
            reason: request.command.commandId,
          }).catch(() => undefined);
        }
      }
      if (request.kind === RUNTIME_BRIDGE_KINDS.runtimeCommand) {
        const committed = await this.#store.readSession(request.command.sessionId);
        if (committed) {
          if (shouldRunDurableWorkflow(request.command.commandId) && desktopWakeStateChanged(preDurableWakeState, committed)) this.#schedulePump(0, true);
          await this.#syncVacancyEvaluations(committed);
          if (freshStartSessionId === committed.sessionId) await this.#store.pruneInactiveSessions?.(committed.sessionId);
        }
      }
      return response;
    } catch (error) {
      const errorCode = error instanceof Error && error.message === "runtime_projection_stale"
        ? "runtime_projection_stale"
        : "desktop_runtime_error";
      return failure(errorCode, userFacingRuntimeError(error));
    } finally {
      await this.#refreshRuntimeBindingLock().catch(() => {
        this.#setRuntimeBindingLocked(true);
      });
    }
  }

  dispose(): void {
    this.#disposed = true;
    this.#systemSuspended = true;
    if (this.#wakeTimer) clearTimeout(this.#wakeTimer);
    this.#wakeTimer = null;
    this.#wakeDueAt = null;
    if (this.#crmSyncTimer) clearTimeout(this.#crmSyncTimer);
    this.#crmSyncTimer = null;
    this.#pendingCrmSync = null;
  }

  async #verifyGlobalWebBlockerInFreshTab(state: RuntimeState): Promise<boolean> {
    const parking = findOpenParkingResumeRecord(state.parkingResumeLedger);
    if (!parking) return true;
    if (parking.kind === "hh_blocked") {
      const vacancy = blockerProbeVacancy(state, parking.parkingResumeRecordId);
      if (!vacancy) return false;
      const result = await this.#electronPorts.probeFreshHhVacancy({
        commandId: HH_COMMAND_IDS.scrapeVacancy,
        operationId: `op_blocker_probe_hh_${Date.now()}`,
        sessionId: state.sessionId,
        correlationId: state.correlationId,
        controlEpoch: state.controlEpoch,
        vacancy,
      }, state.sessionSnapshot?.hhSpaceId);
      return result.result.kind === "success"
        && result.result.observation.observationName !== "global_captcha_candidate"
        && result.result.observation.observationName !== "global_login_candidate";
    }
    if (parking.kind !== "provider_blocked" && parking.kind !== "provider_unavailable_wait") return true;
    const deepSeekSpaceIds = blockerDeepSeekSpaceIds(state, parking.parkingResumeRecordId);
    if (!deepSeekSpaceIds.length) return false;
    const checkedAt = new Date().toISOString();
    const statuses = { ...state.deepSeekSpacePool.statuses };
    let readyCount = 0;
    for (const deepSeekSpaceId of deepSeekSpaceIds) {
      const settings = resolveDeepSeekSettingsForSpace(
        state.sessionSnapshot?.deepSeekSettingsBySpaceId,
        deepSeekSpaceId,
        state.sessionSnapshot?.deepSeekSettings ?? DEFAULT_DEEPSEEK_SETTINGS,
      );
      const result = await this.#electronPorts.probeFreshDeepSeek({
        commandId: DEEPSEEK_COMMAND_IDS.resetWithFreshChat,
        operationId: `op_blocker_probe_deepseek_${Date.now()}_${deepSeekSpaceId}`,
        sessionId: state.sessionId,
        correlationId: state.correlationId,
        controlEpoch: state.controlEpoch,
        aiTaskId: `ai_blocker_probe_${state.sessionId}_${deepSeekSpaceId}`,
        deepSeekSpaceId,
        settings,
        timeoutMs: 30_000,
      });
      if (result.result.kind !== "success") continue;
      statuses[deepSeekSpaceId] = { state: "ready", changedAt: checkedAt };
      readyCount += 1;
    }
    if (!readyCount) return false;
    await this.#store.writeSessionPreservingActiveId({
      ...state,
      deepSeekSpacePool: { ...state.deepSeekSpacePool, statuses },
    });
    return true;
  }

  shutdown(): Promise<void> {
    if (this.#shutdownInFlight) return this.#shutdownInFlight;
    this.#shutdownInFlight = this.#terminateActiveRun("browser_closed")
      .then(() => this.dispose())
      .catch((error: unknown) => {
        this.#shutdownInFlight = null;
        throw error;
      });
    return this.#shutdownInFlight;
  }

  suspend(): Promise<void> {
    this.#systemSuspended = true;
    this.#pumpRequested = false;
    if (this.#wakeTimer) clearTimeout(this.#wakeTimer);
    this.#wakeTimer = null;
    this.#wakeDueAt = null;
    if (this.#suspendInFlight) return this.#suspendInFlight;
    const suspend = (async () => {
      const activeSessionId = await this.#store.readActiveSessionId();
      if (!activeSessionId) return;
      const state = await this.#store.readSession(activeSessionId);
      if (!state || !isRuntimeBindingLocked(state)) return;
      const fenced = await this.#fenceActiveRun(state, "system_suspend", true, "pause_session");
      await this.#pumpInFlight?.catch(() => undefined);
      await this.#syncVacancyEvaluations(fenced);
      await this.#refreshRuntimeBindingLock();
    })().finally(() => {
      if (this.#suspendInFlight === suspend) this.#suspendInFlight = null;
    });
    this.#suspendInFlight = suspend;
    return suspend;
  }

  resumeAfterSystemSuspend(): void {
    if (!this.#disposed) this.#systemSuspended = false;
  }

  async #inspectCurrentContext(request: HhInspectCurrentContextBridgeRequest): Promise<unknown> {
    const result = await this.#ports.hh.inspectCurrentContext({
      commandId: HH_COMMAND_IDS.inspectCurrentContext,
      operationId: `op_desktop_context_${Date.now()}`,
      sessionId: request.sessionId ?? "desktop_current_context_session",
      correlationId: request.correlationId ?? `desktop_context_${Date.now()}`,
    });
    if (result.kind !== "success") return adapterFailure(result, "Не удалось проверить открытую страницу HH.");
    const accepted = acceptCurrentBrowserContextObservation(result.observation);
    if (!accepted.sourceBatch || accepted.resolution === "no_source_available") {
      return failure("no_source_available", "Откройте в выбранном HH-аккаунте поиск вакансий или конкретную вакансию.");
    }
    return { ok: true, sourceBatch: accepted.sourceBatch, sourceResolutionBranch: accepted.resolution, diagnostics: accepted.diagnostics };
  }

  async #scanResumes(request: HhScanResumesBridgeRequest): Promise<unknown> {
    if (!this.#ports.hh.scanResumes) return failure("hh_scan_resumes_port_missing", "Чтение резюме сейчас недоступно.");
    const result = await this.#ports.hh.scanResumes({
      commandId: HH_COMMAND_IDS.scanResumes,
      operationId: `op_desktop_resume_scan_${Date.now()}`,
      sessionId: request.sessionId ?? "desktop_resume_scan_session",
      correlationId: request.correlationId ?? `desktop_resume_scan_${Date.now()}`,
    });
    return result.kind === "success"
      ? { ok: true, resumeInventory: result.observation }
      : adapterFailure(result, "Не удалось прочитать список резюме HH.");
  }

  async #raiseResume(request: HhRaiseResumeBridgeRequest): Promise<unknown> {
    const activeSessionId = await this.#store.readActiveSessionId();
    if (activeSessionId && request.sessionId && request.sessionId !== activeSessionId) return failure("resume_upkeep_session_mismatch", "Запрос поднятия резюме не совпадает с активной сессией.");
    if (!request.hhSpaceId) return failure("resume_upkeep_hh_account_required", "Не выбран HH-аккаунт для поднятия резюме.");
    if (!this.#ports.hh.raiseResume) return failure("hh_raise_resume_port_missing", "Поднятие резюме сейчас недоступно.");
    if (!this.#settings) return failure("resume_upkeep_settings_unavailable", "Настройки автоподнятия недоступны.");
    const claim = await this.#settings.claimResumeUpkeepAttempt(request.hhSpaceId);
    if (!claim.allowed) {
      if (claim.reason === "disabled") return failure("resume_upkeep_disabled_in_settings", "Поднятие резюме выключено в настройках.");
      if (claim.reason === "not_due") return failure("resume_upkeep_not_due", "Следующая проверка поднятия резюме ещё не наступила.");
      return failure("resume_upkeep_settings_unreadable", "Настройки автоподнятия повреждены; действие безопасно остановлено.");
    }
    // Поднятие резюме не входит в сессию откликов: у него своя работа и свой
    // идентификатор. Раньше оно занимало идентификатор активной сессии и упиралось
    // в её проверку замороженного субъекта — а у давно брошенной сессии субъекта
    // нет, и фоновое поднятие не начиналось никогда. Личность аккаунта при этом
    // всё равно подтверждена: планировщик берёт только готовые аккаунты.
    const sessionId = request.sessionId ?? `desktop_resume_upkeep_${request.hhSpaceId}`;
    const correlationId = request.correlationId ?? `desktop_resume_raise_${Date.now()}`;
    const result = await this.#ports.hh.raiseResume({
      commandId: HH_COMMAND_IDS.raiseResume,
      operationId: `op_desktop_resume_raise_${Date.now()}`,
      sessionId,
      correlationId,
      hhSpaceId: request.hhSpaceId,
      scope: "all",
      maxClicksPerRun: 20,
    });
    // Поднятие идёт фоном, и его результат раньше нигде не оставался: если сайт
    // менял разметку, автоподнятие тихо переставало работать и узнать об этом
    // было неоткуда. Теперь каждый заход виден в журнале приложения.
    this.#ports.runtimeTrace?.(result.kind === "success"
      ? {
        event: "resume_upkeep_finished",
        occurredAt: new Date().toISOString(),
        sessionId,
        correlationId,
        outcome: "fulfilled",
        pageKind: result.observation.pageKind,
        resumesSeen: result.observation.resumesSeen,
        raisedCount: result.observation.raisedCount,
        cooldownSkippedCount: result.observation.cooldownSkippedCount,
        diagnosticCount: result.observation.diagnosticCount,
        diagnostics: result.observation.diagnostics,
      }
      : {
        event: "resume_upkeep_finished",
        occurredAt: new Date().toISOString(),
        sessionId,
        correlationId,
        outcome: "rejected",
        reasonCode: `${result.kind}:${"reason" in result && typeof result.reason === "string" ? result.reason : "unknown"}`,
      });
    return result.kind === "success"
      ? { ok: true, resumeUpkeep: result.observation }
      : adapterFailure(result, "HH не подтвердил поднятие резюме.");
  }

  async #refreshRuntimeBindingLock(): Promise<void> {
    try {
      const activeSessionId = await this.#store.readActiveSessionId();
      if (!activeSessionId) {
        this.#setRuntimeBindingLocked(false);
        return;
      }
      const state = await this.#store.readSession(activeSessionId);
      this.#setRuntimeBindingLocked(state ? isRuntimeBindingLocked(state) : true);
    } catch (error) {
      this.#setRuntimeBindingLocked(true);
      throw error;
    }
  }

  async #terminateActiveRun(reason: "browser_closed" | "browser_reopened"): Promise<void> {
    const activeSessionId = await this.#store.readActiveSessionId();
    if (!activeSessionId) return;
    const state = await this.#store.readSession(activeSessionId);
    if (!state) return;
    if (!isRuntimeBindingLocked(state)) {
      await this.#syncVacancyEvaluations(state, true);
      return;
    }
    /*
      Закрытие и открытие браузера больше не стирают недоделанную сессию. Здесь
      стоял полный сброс — и на выходе, и на входе, — поэтому каждый запуск
      начинался с нуля: очередь, курсор и уже обработанные вакансии терялись,
      хотя все это лежит в хранилище сессий.

      Теперь сессия просто встает на паузу. Страничные задания старого окна
      отменяются — их вкладок больше нет, — а очередь остается замороженной на
      том же месте, и человек продолжает работу кнопкой. Сброс — его отдельное
      решение, а не побочный эффект закрытия окна.
    */
    const fenced = await this.#fenceActiveRun(state, reason, false, "pause_session");
    await this.#syncVacancyEvaluations(fenced, true);
  }

  async #fenceActiveRun(
    state: RuntimeState,
    reason: string,
    forceEpoch = false,
    cancellationReason: "pause_session" | "restart_session" = "restart_session",
  ): Promise<RuntimeState> {
    const paused = pauseSession(state, {
      commandId: RUNTIME_COMMAND_ID_MAP.pauseSession,
      commandInstanceId: `desktop_fence_${reason}_${Date.now()}`,
      sessionId: state.sessionId,
      issuedAt: new Date().toISOString(),
      payload: { reason },
    });
    const fenced = state.sessionState === "paused_by_user" && !forceEpoch
      ? state
      : paused.controlEpoch > state.controlEpoch
      ? paused
      : { ...state, controlEpoch: Math.min(Number.MAX_SAFE_INTEGER, state.controlEpoch + 1) };
    const cancellation = this.#browser.cancelPageAgentJobs({
      sessionId: state.sessionId,
      controlEpoch: fenced.controlEpoch,
      cancellationKeys: openBridgeCancellationKeys(state),
      reason: cancellationReason,
    }).catch(() => undefined);
    if (fenced !== state) await this.#store.writeSession(fenced);
    await cancellation;
    return fenced;
  }

  #setRuntimeBindingLocked(locked: boolean): void {
    if (locked === this.#runtimeBindingLocked) return;
    this.#runtimeBindingLocked = locked;
    this.#onBindingLockChange();
  }

  #schedulePump(delayMs = 0, supersedeScheduledWake = false): void {
    if (this.#disposed || this.#systemSuspended) return;
    if (delayMs > 0) {
      const dueAt = Date.now() + delayMs;
      if (this.#wakeTimer && this.#wakeDueAt !== null && this.#wakeDueAt <= dueAt) return;
      if (this.#wakeTimer) clearTimeout(this.#wakeTimer);
      this.#wakeDueAt = dueAt;
      this.#wakeTimer = setTimeout(() => {
        this.#wakeTimer = null;
        this.#wakeDueAt = null;
        this.#schedulePump();
      }, delayMs);
      this.#wakeTimer.unref?.();
      return;
    }
    if (this.#wakeTimer && !supersedeScheduledWake) return;
    if (this.#wakeTimer) clearTimeout(this.#wakeTimer);
    this.#wakeTimer = null;
    this.#wakeDueAt = null;
    if (this.#pumpInFlight) {
      this.#pumpRequested = true;
      return;
    }
    this.#pumpInFlight = this.#pump().catch((error) => {
      try {
        this.#onUnexpectedPumpError(error);
      } catch {
        // A broken diagnostic sink must not leave the runtime marked as busy forever.
      }
    }).finally(() => {
      this.#pumpInFlight = null;
      this.#onBindingLockChange();
      if (!this.#pumpRequested) return;
      this.#pumpRequested = false;
      this.#schedulePump();
    });
    this.#onBindingLockChange();
  }

  async #pump(): Promise<void> {
    let drainStartedAt = Date.now();
    let lastState: RuntimeState | undefined;
    for (let slice = 0; slice < FOREGROUND_WAKE_MAX_SLICES; slice += 1) {
      if (this.#disposed || this.#systemSuspended) return;
      if (slice > 0 && Date.now() - drainStartedAt >= FOREGROUND_WAKE_DRAIN_BUDGET_MS) break;
      const activeSessionId = await this.#store.readActiveSessionId();
      if (!activeSessionId) return;
      const state = await this.#store.readSession(activeSessionId);
      if (!state || !shouldScheduleDesktopWake(state)) return;
      try {
        await this.#assertHhSubjectLease(state);
      } catch (error) {
        await this.#pauseForHhIdentityChange(state, error);
        return;
      }
      const sliceStartedAt = Date.now();
      const nextState = await this.#orchestrator.wake(state, wakeReasonForDesktopState(state, WAKE_REASON_ID_MAP.adapterRetryDelay));
      try {
        await this.#assertHhSubjectLease(nextState);
      } catch (error) {
        await this.#pauseForHhIdentityChange(nextState, error);
        return;
      }
      await this.#syncVacancyEvaluations(nextState);
      await this.#releaseTerminalSessionPageAgents(nextState);
      this.#setRuntimeBindingLocked(isRuntimeBindingLocked(nextState));
      lastState = nextState;
      if (!shouldScheduleDesktopWake(nextState)) return;
      if (!shouldContinueDesktopWake(state.events.length, nextState)) {
        this.#schedulePump(desktopIdleWakeDelayMs(nextState));
        return;
      }
      if (Date.now() - sliceStartedAt >= FOREGROUND_WAKE_LONG_SLICE_MS) drainStartedAt = Date.now();
      await yieldToEventLoop();
    }
    if (lastState && shouldScheduleDesktopWake(lastState)) this.#schedulePump(desktopIdleWakeDelayMs(lastState));
  }

  async #prepareFreshStart(request: Extract<DesktopRuntimeRequest, { kind: typeof RUNTIME_BRIDGE_KINDS.runtimeCommand }>, existing: RuntimeState | undefined): Promise<typeof request> {
    if (!this.#candidateCrm) return request;
    const activeSessionId = await this.#store.readActiveSessionId();
    if (activeSessionId && activeSessionId !== existing?.sessionId) {
      const activeState = await this.#store.readSession(activeSessionId);
      if (activeState) await this.#syncVacancyEvaluations(activeState, true);
    }
    if (existing) await this.#syncVacancyEvaluations(existing, true);
    const hhSpaceId = this.#candidateCrm.currentHhSpaceId();
    if (!hhSpaceId) return request;
    const hhSubjectKey = await this.#candidateCrm.currentHhSubjectKey(hhSpaceId).catch((error: unknown) => {
      this.#candidateCrm?.onError(error);
      return null;
    });
    if (!hhSubjectKey) throw new Error("candidate_crm_hh_subject_unavailable");
    await this.#candidateCrm.store.bindHhSubject(hhSpaceId, hhSubjectKey);
    const payload = isRecord(request.command.payload) ? request.command.payload : {};
    // Vacancy ids do not exist until HH collection finishes. Loading a subject's
    // entire lifetime here made every start O(total history); the queue-freeze port
    // now fetches only ids and similarity fingerprints present in this collection.
    const previouslyProcessedVacancyIds: string[] = [];
    const priorVacancyWork: Awaited<ReturnType<typeof readPriorVacancyWorkForCandidates>> = [];
    let confirmedCandidateFacts: Awaited<ReturnType<typeof readConfirmedCandidateFacts>>;
    try {
      confirmedCandidateFacts = await readConfirmedCandidateFacts(this.#candidateCrm.store);
    } catch (error) {
      this.#candidateCrm.onError(error);
      throw new Error("candidate_crm_start_context_unavailable");
    }
    const sessionSnapshot = isRecord(payload.sessionSnapshot) ? { ...payload.sessionSnapshot, hhSpaceId, hhSubjectKey: hhSubjectKey ?? undefined, previouslyProcessedVacancyIds, priorVacancyWork, confirmedCandidateFacts } : undefined;
    const snapshot = isRecord(payload.snapshot) ? { ...payload.snapshot, hhSpaceId, hhSubjectKey: hhSubjectKey ?? undefined, previouslyProcessedVacancyIds, priorVacancyWork, confirmedCandidateFacts } : payload.snapshot;
    return { ...request, command: { ...request.command, payload: { ...payload, sessionSnapshot, snapshot } } };
  }

  #queueVacancyEvaluationSync(state: RuntimeState, retryAttempt = 0): void {
    if (!this.#candidateCrm || this.#disposed) return;
    const pending = this.#pendingCrmSync;
    if (!pending
      || state.controlEpoch > pending.state.controlEpoch
      || (state.controlEpoch === pending.state.controlEpoch && state.events.length >= pending.state.events.length)) {
      this.#pendingCrmSync = { state, retryAttempt };
    }
    if (this.#crmSyncTimer) return;
    const delayMs = retryAttempt > 0 ? CRM_SYNC_COALESCE_MS * (2 ** (retryAttempt - 1)) : CRM_SYNC_COALESCE_MS;
    this.#crmSyncTimer = setTimeout(() => {
      this.#crmSyncTimer = null;
      const queued = this.#pendingCrmSync;
      this.#pendingCrmSync = null;
      if (queued) void this.#store.readSession(queued.state.sessionId)
        .then((latest) => this.#syncVacancyEvaluations(latest ?? queued.state, false, undefined, queued.retryAttempt))
        .catch(() => this.#syncVacancyEvaluations(queued.state, false, undefined, queued.retryAttempt))
        .catch(() => undefined);
    }, delayMs);
    this.#crmSyncTimer.unref?.();
  }

  async #releaseTerminalSessionPageAgents(state: RuntimeState): Promise<void> {
    if (!isNaturalRuntimeTerminal(state) || this.#releasedTerminalSessionIds.has(state.sessionId)) return;
    try {
      await this.#browser.cancelPageAgentJobs({
        sessionId: state.sessionId,
        controlEpoch: Number.MAX_SAFE_INTEGER,
        reason: RUNTIME_COMMAND_ID_MAP.pauseSession,
      });
      this.#releasedTerminalSessionIds.add(state.sessionId);
    } catch {
      // A later terminal projection or shutdown can retry the idempotent release.
    }
  }

  #syncVacancyEvaluations(
    requestedState: RuntimeState,
    required = false,
    archiveBoundary?: { endedAt: string; endReason: "browser_closed" | "browser_reopened" | "restarted_by_user" },
    retryAttempt = 0,
  ): Promise<void> {
    if (!this.#candidateCrm) return Promise.resolve();
    let state = requestedState;
    const pending = this.#pendingCrmSync;
    if (pending?.state.sessionId === state.sessionId) {
      if (pending.state.controlEpoch > state.controlEpoch
        || (pending.state.controlEpoch === state.controlEpoch && pending.state.events.length >= state.events.length)) {
        state = pending.state;
        retryAttempt = pending.retryAttempt;
      }
      this.#pendingCrmSync = null;
      if (this.#crmSyncTimer) clearTimeout(this.#crmSyncTimer);
      this.#crmSyncTimer = null;
    }
    const operation = async () => {
      const signature = terminalSignature(state);
      try {
        const changed = required || this.#syncedTerminalSignatures.get(state.sessionId) !== signature;
        if (changed) {
          await syncRuntimeVacancyEvaluations(this.#candidateCrm!.store, state, state.sessionSnapshot?.hhSpaceId ?? this.#candidateCrm!.currentHhSpaceId());
          this.#syncedTerminalSignatures.set(state.sessionId, signature);
          if (!archiveBoundary && !isRuntimeArchiveTerminal(state)) await this.#candidateCrm!.archiveRuntimeState?.(state);
        }
        if (archiveBoundary || isRuntimeArchiveTerminal(state)) await this.#candidateCrm!.archiveRuntimeState?.(state, archiveBoundary);
      } catch (error) {
        this.#candidateCrm!.onError(error);
        if (required) throw error;
        if (retryAttempt < CRM_SYNC_MAX_RETRIES) this.#queueVacancyEvaluationSync(state, retryAttempt + 1);
      }
    };
    const result = this.#crmSyncTail.then(operation, operation);
    this.#crmSyncTail = result.catch(() => undefined);
    return result;
  }

  async #assertHhSubjectLeaseForSession(sessionId: string): Promise<void> {
    const state = await this.#store.readSession(sessionId);
    if (state) await this.#assertHhSubjectLease(state);
  }

  async #assertCandidateContextLease(state: RuntimeState): Promise<void> {
    if (!this.#candidateCrm?.readCandidateProfile) return;
    const [profile, facts] = await Promise.all([
      this.#candidateCrm.readCandidateProfile(),
      readConfirmedCandidateFacts(this.#candidateCrm.store),
    ]);
    const expected = candidateContextRevision(state.sessionSnapshot?.candidateProfile?.candidateProfileId, state.sessionSnapshot?.confirmedCandidateFacts ?? []);
    const actual = candidateContextRevision(profile?.candidateProfileId, facts);
    if (actual !== expected) throw new Error("candidate_context_changed_restart_required");
  }

  async #assertHhSubjectLease(state: RuntimeState): Promise<void> {
    if (!this.#candidateCrm) return;
    const hhSpaceId = state.sessionSnapshot?.hhSpaceId;
    const expected = state.sessionSnapshot?.hhSubjectKey;
    if (!hhSpaceId || !expected) throw new Error("candidate_crm_hh_subject_unavailable");
    const live = await this.#candidateCrm.currentHhSubjectKey(hhSpaceId).catch((error: unknown) => {
      this.#candidateCrm?.onError(error);
      return null;
    });
    if (!live) throw new Error("candidate_crm_hh_subject_unavailable");
    if (live !== expected) throw new Error("candidate_crm_hh_identity_changed");
  }

  async #pauseForHhIdentityChange(state: RuntimeState, error: unknown): Promise<void> {
    this.#candidateCrm?.onError(error);
    const paused = pauseSession(state, {
      commandId: RUNTIME_COMMAND_ID_MAP.pauseSession,
      commandInstanceId: `desktop_hh_identity_changed_${Date.now()}`,
      sessionId: state.sessionId,
      issuedAt: new Date().toISOString(),
      payload: { reason: "hh_identity_changed" },
    });
    await this.#store.writeSession(paused);
    if (paused.controlEpoch > state.controlEpoch) {
      await this.#browser.cancelPageAgentJobs({
        sessionId: state.sessionId,
        controlEpoch: paused.controlEpoch,
        cancellationKeys: openBridgeCancellationKeys(state),
        reason: RUNTIME_COMMAND_ID_MAP.pauseSession,
      }).catch(() => undefined);
    }
    this.#setRuntimeBindingLocked(true);
  }
}

function runtimeDeepSeekStatus(
  inspection: Pick<DeepSeekSpaceInspection, "status" | "reason" | "retryAt"> | AccountSpaceHealth | undefined,
  changedAt: string,
): DeepSeekSpaceRuntimeStatus {
  if (inspection?.status === "ready") return { state: "ready", changedAt };
  if (inspection?.status === "login_required") return { state: "login_required", reason: inspection.reason ?? "login_required", changedAt };
  if (inspection?.status === "cooldown") return { state: "cooldown", reason: inspection.reason ?? "cooldown", changedAt, ...(inspection.retryAt ? { retryAt: inspection.retryAt } : {}) };
  return { state: "unavailable", reason: inspection?.reason ?? inspection?.status ?? "space_missing", changedAt };
}

function terminalSignature(state: Pick<RuntimeState, "hhVacancyTerminals" | "currentVacancy" | "stage1" | "stage2PlanningText" | "stage2SelectedResumeId" | "coverLetterText" | "sessionSnapshot">): string {
  const terminals = state.hhVacancyTerminals.map((terminal) => `${terminal.terminalRecordId}:${terminal.recordedAt}:${terminal.terminalKind}:${terminal.route ?? ""}`).join("|");
  return `${terminals}|stages:${state.currentVacancy?.vacancyId ?? ""}:${state.stage1?.route ?? ""}:${state.stage2PlanningText ?? ""}:${state.stage2SelectedResumeId ?? ""}:${state.coverLetterText ?? ""}:${state.sessionSnapshot?.candidateProfile?.candidateProfileId ?? ""}:${state.sessionSnapshot?.confirmedCandidateFacts?.[0]?.updatedAt ?? ""}`;
}

function isRuntimeArchiveTerminal(state: Pick<RuntimeState, "sessionState">): boolean {
  return isNaturalRuntimeTerminal(state)
    || state.sessionState === "restarted_by_user";
}

function isNaturalRuntimeTerminal(state: Pick<RuntimeState, "sessionState">): boolean {
  return state.sessionState === "done"
    || state.sessionState === "done_with_unresolved_items"
    || state.sessionState === "failed_with_unresolved_action";
}

export function isRuntimeBindingLocked(state: Pick<RuntimeState, "sessionState"> | undefined): boolean {
  if (!state) return false;
  return state.sessionState !== "planned"
    && state.sessionState !== "start_blocked"
    && state.sessionState !== "restarted_by_user"
    && state.sessionState !== "done"
    && state.sessionState !== "done_with_unresolved_items";
}

export function shouldScheduleDesktopWake(state: Pick<RuntimeState, "sessionState"> | undefined): boolean {
  if (!state) return false;
  return state.sessionState === "checking_resumes"
    || state.sessionState === "collecting"
    || state.sessionState === "processing"
    || state.sessionState === "scheduled_wait"
    || state.sessionState === "limit_wait"
    || state.sessionState === "provider_unavailable_wait"
    || state.sessionState === "provider_blocked"
    || state.sessionState === "network_wait";
}

export function shouldContinueDesktopWake(
  previousEventCount: number,
  state: Pick<RuntimeState, "events" | "parkingResumeLedger" | "sessionState">,
): boolean {
  return shouldScheduleDesktopWake(state)
    && state.events.length > previousEventCount
    && !state.parkingResumeLedger.records.some((record) => !record.resumedAt);
}

function desktopWakeStateChanged(before: RuntimeState | undefined, after: RuntimeState): boolean {
  if (!before || before.sessionId !== after.sessionId) return true;
  const beforeParking = findOpenParkingResumeRecord(before.parkingResumeLedger);
  const afterParking = findOpenParkingResumeRecord(after.parkingResumeLedger);
  return before.sessionState !== after.sessionState
    || before.controlEpoch !== after.controlEpoch
    || before.events.length !== after.events.length
    || before.queue.length !== after.queue.length
    || before.hhVacancyTerminals.length !== after.hhVacancyTerminals.length
    || beforeParking?.parkingResumeRecordId !== afterParking?.parkingResumeRecordId
    || beforeParking?.verifiedClearAt !== afterParking?.verifiedClearAt
    || beforeParking?.resumedAt !== afterParking?.resumedAt;
}

export function desktopIdleWakeDelayMs(state: Pick<RuntimeState, "parkingResumeLedger" | "turboRuntime">, now = Date.now()): number {
  const openRecords = [
    ...state.parkingResumeLedger.records,
    ...(state.turboRuntime?.lanes.flatMap((lane) => lane.runtime?.parkingResumeLedger.records ?? []) ?? []),
  ].filter((record) => !record.resumedAt);
  const resumeTimes = openRecords.flatMap((record) => record.resumeAfter ? [Date.parse(record.resumeAfter)] : [])
    .filter(Number.isFinite);
  if (!resumeTimes.length) return openRecords.length ? PARKED_WAKE_RECHECK_MS : IDLE_WAKE_RECHECK_MS;
  return Math.max(IDLE_WAKE_RECHECK_MS, Math.min(...resumeTimes) - now);
}

type UserControlCommandId = typeof RUNTIME_COMMAND_ID_MAP.pauseSession | typeof RUNTIME_COMMAND_ID_MAP.restartSession;

function isUserControlCommand(commandId: string): commandId is UserControlCommandId {
  return commandId === RUNTIME_COMMAND_ID_MAP.pauseSession || commandId === RUNTIME_COMMAND_ID_MAP.restartSession;
}

function openBridgeCancellationKeys(state: RuntimeState): string[] {
  const completed = new Set(state.bridgeJobLedger.records.map((record) => record.bridgeJobId));
  return state.bridgeJobLedger.envelopes
    .filter((envelope) => !completed.has(envelope.bridgeJobId))
    .flatMap((envelope) => [envelope.bridgeJobId, envelope.cancellation.cancellationKey].filter((value): value is string => Boolean(value)));
}

function wakeReasonForDesktopState(state: RuntimeState, fallback: WakeReasonId): WakeReasonId {
  const openParking = state.parkingResumeLedger.records.find((record) => !record.resumedAt);
  if (openParking?.wakeReasonId) return openParking.wakeReasonId;
  if (state.sessionState === "scheduled_wait") return WAKE_REASON_ID_MAP.scheduleWindowOpen;
  if (state.sessionState === "limit_wait") return WAKE_REASON_ID_MAP.limitWindowClear;
  if (state.sessionState === "provider_unavailable_wait" || state.sessionState === "provider_blocked") return WAKE_REASON_ID_MAP.providerWaitContinue;
  if (state.sessionState === "network_wait") return WAKE_REASON_ID_MAP.tabReconnect;
  return fallback;
}

export function parseDesktopRuntimeRequest(value: unknown): DesktopRuntimeRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_runtime_request");
  const encoded = JSON.stringify(value);
  if (!encoded || Buffer.byteLength(encoded, "utf8") > MAX_RUNTIME_REQUEST_BYTES) throw new Error("runtime_request_too_large");
  const request = value as Record<string, unknown>;
  if (request.kind === RUNTIME_BRIDGE_KINDS.runtimeProjection || request.kind === RUNTIME_BRIDGE_KINDS.runtimeProjectionHead || request.kind === RUNTIME_BRIDGE_KINDS.journalExport) return value as DesktopRuntimeRequest;
  if (request.kind === RUNTIME_BRIDGE_KINDS.runtimeJournalPage || request.kind === RUNTIME_BRIDGE_KINDS.runtimeResultsPage) {
    const allowedKeys = request.kind === RUNTIME_BRIDGE_KINDS.runtimeJournalPage
      ? new Set(["kind", "snapshotId", "afterSeq", "limit"])
      : new Set(["kind", "snapshotId", "offset", "limit"]);
    if (Object.keys(request).some((key) => !allowedKeys.has(key))) throw new Error("invalid_runtime_page_request");
    requiredString(request.snapshotId, 256);
    const limit = request.limit === undefined ? 200 : request.limit;
    if (!Number.isSafeInteger(limit) || Number(limit) < 1 || Number(limit) > 500) throw new Error("invalid_runtime_page_limit");
    if (request.kind === RUNTIME_BRIDGE_KINDS.runtimeJournalPage) {
      if (request.afterSeq !== undefined && (!Number.isFinite(request.afterSeq) || Number(request.afterSeq) < 0)) throw new Error("invalid_runtime_journal_cursor");
    } else if (request.offset !== undefined && (!Number.isSafeInteger(request.offset) || Number(request.offset) < 0)) {
      throw new Error("invalid_runtime_results_cursor");
    }
    return value as DesktopRuntimeRequest;
  }
  if (request.kind === RUNTIME_BRIDGE_KINDS.reportExport) {
    if (request.reportKind !== "final_companion_report" && request.reportKind !== "market_report") throw new Error("invalid_report_kind");
    return value as DesktopRuntimeRequest;
  }
  if (request.kind === RUNTIME_BRIDGE_KINDS.runtimeCommand) {
    const command = record(request.command);
    if (!runtimeCommandIds.has(requiredString(command.commandId, 80))) throw new Error("invalid_runtime_command");
    requiredString(command.commandInstanceId, 180);
    requiredString(command.sessionId, 180);
    const issuedAt = requiredString(command.issuedAt, 80);
    if (!Number.isFinite(Date.parse(issuedAt))) throw new Error("invalid_runtime_timestamp");
    if (!("payload" in command)) throw new Error("runtime_payload_missing");
    return value as DesktopRuntimeRequest;
  }
  if (request.kind === HH_COMMAND_IDS.inspectCurrentContext || request.kind === HH_COMMAND_IDS.scanResumes || request.kind === HH_COMMAND_IDS.raiseResume) {
    optionalString(request.sessionId, 180);
    optionalString(request.correlationId, 180);
    if (request.kind === HH_COMMAND_IDS.raiseResume) {
      optionalString(request.hhSpaceId, 180);
    }
    return value as DesktopRuntimeRequest;
  }
  throw new Error("runtime_kind_not_allowed");
}

function adapterFailure(result: { kind: string; reason?: string }, fallbackMessage: string): { ok: false; errorCode: string; message: string } {
  return failure(result.kind, result.reason || fallbackMessage);
}

function failure(errorCode: string, message: string): { ok: false; errorCode: string; message: string } {
  return { ok: false, errorCode, message };
}

function userFacingRuntimeError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message === "runtime_space_not_bound") return "Выберите аккаунты HH и DeepSeek в верхней части панели NN.";
  if (message === "space_not_found") return "Выбранный аккаунт больше не существует.";
  if (message === "browser_execution_busy") return "NN уже выполняет действие в другом аккаунте.";
  if (message === "candidate_crm_hh_subject_unavailable") return "NN не смог подтвердить, кто вошёл в выбранный HH-аккаунт. Откройте hh.ru, войдите в аккаунт и повторите запуск.";
  if (message === "candidate_crm_start_context_unavailable") return "NN не смог безопасно прочитать память вакансий и данные кандидата. Запуск не начат; повторите после обновления CRM.";
  return "NN не смог выполнить команду. Проверьте выбранные аккаунты и открытые страницы.";
}

function requestedRunMode(payload: unknown): RuntimeState["mode"] | undefined {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return undefined;
  const input = payload as { mode?: unknown; sessionSnapshot?: { mode?: unknown }; snapshot?: { runMode?: unknown; mode?: unknown } };
  const value = input.mode ?? input.sessionSnapshot?.mode ?? input.snapshot?.runMode ?? input.snapshot?.mode;
  return value === "collect" || value === "collect_plus_process" || value === "collect_plus_process_plus_respond" ? value : undefined;
}

function requestedDeepSeekSpaceIds(payload: unknown): string[] {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return [];
  const input = payload as { sessionSnapshot?: { deepSeekSpaceIds?: unknown }; snapshot?: { deepSeekSpaceIds?: unknown } };
  const value = input.sessionSnapshot?.deepSeekSpaceIds ?? input.snapshot?.deepSeekSpaceIds;
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("invalid_deepseek_space_ids");
  const ids = value.map(parseSpaceId);
  if (new Set(ids).size !== ids.length) throw new Error("duplicate_deepseek_space_ids");
  return ids;
}

function blockerProbeVacancy(state: RuntimeState, parkingResumeRecordId: string): VacancyRef | undefined {
  const event = blockerParkingEvent(state, parkingResumeRecordId);
  const eventVacancyId = typeof event?.payload.vacancyId === "string" ? event.payload.vacancyId : undefined;
  const diagnosticVacancyId = typeof findOpenParkingResumeRecord(state.parkingResumeLedger)?.diagnostics.vacancyId === "string"
    ? String(findOpenParkingResumeRecord(state.parkingResumeLedger)?.diagnostics.vacancyId)
    : undefined;
  const vacancyId = eventVacancyId ?? diagnosticVacancyId ?? state.activeVacancyUnit?.vacancyId ?? state.currentVacancy?.vacancyId;
  const queued = vacancyId ? state.queue.find((candidate) => candidate.vacancyId === vacancyId) : undefined;
  if (queued) return queued;
  const unfinished = state.queue.find((candidate) => !state.hhVacancyTerminals.some((record) => record.vacancyId === candidate.vacancyId));
  if (unfinished) return unfinished;
  if (!state.currentVacancy) return undefined;
  return {
    vacancyId: state.currentVacancy.vacancyId,
    sourceId: state.currentVacancy.sourceId,
    sourceAttributionKey: state.currentVacancy.sourceId,
    url: state.currentVacancy.url,
    title: state.currentVacancy.title,
    company: state.currentVacancy.company,
    employerId: state.currentVacancy.employerId,
    employerUrl: state.currentVacancy.employerUrl,
  };
}

function blockerDeepSeekSpaceIds(state: RuntimeState, parkingResumeRecordId: string): string[] {
  const parking = findOpenParkingResumeRecord(state.parkingResumeLedger);
  if (parking?.diagnostics.reason === "turbo_deepseek_pool_exhausted") return [...state.deepSeekSpacePool.spaceIds];
  const event = blockerParkingEvent(state, parkingResumeRecordId);
  const fromEvent = typeof event?.payload.deepSeekSpaceId === "string" ? event.payload.deepSeekSpaceId : undefined;
  if (fromEvent && state.deepSeekSpacePool.spaceIds.includes(fromEvent)) return [fromEvent];
  const fromDiagnostics = typeof parking?.diagnostics.deepSeekSpaceId === "string" ? parking.diagnostics.deepSeekSpaceId : undefined;
  if (fromDiagnostics && state.deepSeekSpacePool.spaceIds.includes(fromDiagnostics)) return [fromDiagnostics];
  const vacancy = blockerProbeVacancy(state, parkingResumeRecordId);
  const assigned = vacancy ? state.deepSeekSpacePool.assignments[vacancy.vacancyId] : undefined;
  const specific = assigned ?? state.deepSeekSpacePool.currentSpaceId;
  return specific ? [specific] : [...state.deepSeekSpacePool.spaceIds];
}

function blockerParkingEvent(state: RuntimeState, parkingResumeRecordId: string): RuntimeState["events"][number] | undefined {
  return [...state.events].reverse().find((event) => {
    if (event.type !== "SessionParked") return false;
    const record = event.payload.record as { parkingResumeRecordId?: unknown } | undefined;
    return record?.parkingResumeRecordId === parkingResumeRecordId;
  });
}

function withDeepSeekSpaceStatuses(
  request: Extract<DesktopRuntimeRequest, { kind: typeof RUNTIME_BRIDGE_KINDS.runtimeCommand }>,
  deepSeekSpaceStatuses: Readonly<Record<string, DeepSeekSpaceRuntimeStatus>>,
): typeof request {
  const payload = isRecord(request.command.payload) ? request.command.payload : {};
  return { ...request, command: { ...request.command, payload: { ...payload, deepSeekSpaceStatuses } } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_record");
  return value as Record<string, unknown>;
}

function requiredString(value: unknown, maxLength: number): string {
  if (typeof value !== "string" || !value || value.length > maxLength || /[\u0000-\u001f\u007f]/u.test(value)) throw new Error("invalid_string");
  return value;
}

function optionalString(value: unknown, maxLength: number): string | undefined {
  return value === undefined ? undefined : requiredString(value, maxLength);
}
