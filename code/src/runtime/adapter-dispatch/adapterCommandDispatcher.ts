import { DEEPSEEK_COMMAND_IDS } from "../../adapters/deepseek/contracts/deepseekCommandIds";
import { HH_COMMAND_IDS } from "../../adapters/hh/contracts/hhCommandIds";
import type { BridgeJobEnvelope } from "../contracts/BridgeJobEnvelope";
import type { RuntimeState } from "../state/RuntimeState";
import type { WorkflowEffect } from "../workflow/effectTypes";
import type { AdapterCommandDispatch } from "./AdapterCommandDispatch";
import { requireAdapterCommandMetadata } from "./adapterCommandRegistry";
import {
  renderHhAiCoverLetterPrompt,
  renderHhAiPromptInjectionSanitizePrompt,
  renderHhAiResponsePlanPrompt,
  renderHhAiRoutePrompt,
  renderHhNativeTestAnswerPrompt,
} from "../hh-ai-stages/renderHhAiStagePrompt";
import { renderMarketFinalAnalysisPrompt, renderMarketProfileVsMarketPrompt } from "../market-intelligence/renderMarketIntelligencePrompt";
import { renderCompanionFinalSessionReportPrompt } from "../companion/renderCompanionPrompt";
import type { PromptRenderResult } from "../../prompts/renderPrompt";
import { hhAiTaskIdForStage, type DeepSeekStage } from "../hh-ai-stages/runHhAiStageCommand";

export function createAdapterCommandDispatch(
  state: RuntimeState,
  effect: WorkflowEffect,
  createdAt: string,
  durableUnitId?: string,
): AdapterCommandDispatch | undefined {
  const commandId = commandIdForEffect(state, effect);
  if (!commandId) return undefined;
  const commandMetadata = requireAdapterCommandMetadata(commandId);
  const scope = runtimeIdentityScope(state);
  const bridgeJobId = `bridge_${scope}_${state.events.length + 1}_${effect.type}`;
  return {
    adapterCommandDispatchId: `adapter_dispatch_${scope}_${state.events.length + 1}_${effect.type}`,
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    controlEpoch: state.controlEpoch,
    target: commandMetadata.target,
    commandId,
    workflowEffectType: effect.type,
    bridgeJobId,
    durableUnitId,
    createdAt,
    diagnostics: diagnosticsForEffect(state, effect, commandMetadata.timeoutMs),
  };
}

function runtimeIdentityScope(state: Pick<RuntimeState, "sessionId" | "correlationId">): string {
  return state.correlationId === `corr_${state.sessionId}`
    ? state.sessionId
    : `${state.sessionId}_${state.correlationId.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
}

export async function createAdapterCommandDispatchWithPromptIdentity(
  state: RuntimeState,
  effect: WorkflowEffect,
  createdAt: string,
  durableUnitId?: string,
): Promise<AdapterCommandDispatch | undefined> {
  const dispatch = createAdapterCommandDispatch(state, effect, createdAt, durableUnitId);
  if (!dispatch || dispatch.target !== "deepseek") return dispatch;
  return {
    ...dispatch,
    diagnostics: {
      ...dispatch.diagnostics,
      ...(await promptIdentityDiagnosticsForEffect(state, effect, createdAt)),
    },
  };
}

export function createBridgeJobEnvelopeForDispatch(dispatch: AdapterCommandDispatch): BridgeJobEnvelope {
  const commandMetadata = requireAdapterCommandMetadata(dispatch.commandId);
  return {
    bridgeJobId: dispatch.bridgeJobId ?? `bridge_${dispatch.adapterCommandDispatchId}`,
    sessionId: dispatch.sessionId,
    correlationId: dispatch.correlationId,
    controlEpoch: dispatch.controlEpoch,
    commandId: dispatch.commandId,
    tabId: -1,
    executionWorld: commandMetadata.executionWorld,
    frameMetadata: { tabId: -1, executionWorld: commandMetadata.executionWorld },
    timeoutMs: commandMetadata.timeoutMs,
    cancellation: { cancellationKey: dispatch.adapterCommandDispatchId },
    attempt: 1,
    diagnostics: { workflowEffectType: dispatch.workflowEffectType, target: commandMetadata.target, controlEpoch: dispatch.controlEpoch, ...dispatch.diagnostics },
    payload: { commandId: dispatch.commandId, workflowEffectType: dispatch.workflowEffectType },
    createdAt: dispatch.createdAt,
  };
}

type PromptIdentity = {
  aiTaskId: string;
  templateId: PromptRenderResult["templateId"];
  promptHash: string;
  disabledReason?: string;
};

async function promptIdentityDiagnosticsForEffect(
  state: RuntimeState,
  effect: WorkflowEffect,
  createdAt: string,
): Promise<Record<string, unknown>> {
  try {
    const identities = await promptIdentitiesForEffect(state, effect, createdAt);
    if (!identities.length) return { promptHashKnownBeforeEffect: false, promptIdentityReason: "no_prompt_for_effect" };
    return {
      promptHashKnownBeforeEffect: true,
      promptIdentities: identities,
    };
  } catch (error) {
    return {
      promptHashKnownBeforeEffect: false,
      promptIdentityReason: error instanceof Error ? error.message : String(error),
    };
  }
}

async function promptIdentitiesForEffect(state: RuntimeState, effect: WorkflowEffect, createdAt: string): Promise<PromptIdentity[]> {
  const stage = deepSeekStageForEffect(effect.type);
  if (stage) {
    const aiTaskId = hhAiTaskIdForStage(state, stage);
    const prompt = await renderDeepSeekStagePrompt(state, effect, createdAt);
    return [{ aiTaskId, ...promptIdentity(prompt) }];
  }
  if (effect.type === "RUN_MARKET_INTELLIGENCE_REPORT") {
    const sameChatUnitId = state.marketIntelligenceState.sameChatUnit?.sameChatUnitId ?? `market_same_chat_${state.sessionId}`;
    const first = await renderMarketFinalAnalysisPrompt(state);
    const second = await renderMarketProfileVsMarketPrompt(state);
    return [
      { aiTaskId: `${sameChatUnitId}_market.final_market_analysis`, ...promptIdentity(first) },
      { aiTaskId: `${sameChatUnitId}_market.profile_vs_market`, ...promptIdentity(second) },
    ];
  }
  if (effect.type === "RUN_COMPANION_FINAL_SESSION_REPORT") {
    const prompt = await renderCompanionFinalSessionReportPrompt(state, createdAt);
    return [{ aiTaskId: `companion.final_session_report_${state.sessionId}`, ...promptIdentity(prompt) }];
  }
  return [];
}

function promptIdentity(prompt: PromptRenderResult): Omit<PromptIdentity, "aiTaskId"> {
  return {
    templateId: prompt.templateId,
    promptHash: prompt.promptHash,
    disabledReason: prompt.disabledReason,
  };
}

async function renderDeepSeekStagePrompt(state: RuntimeState, effect: WorkflowEffect, _createdAt: string): Promise<PromptRenderResult> {
  switch (effect.type) {
    case "DEEPSEEK_STAGE0_PROMPT_INJECTION_SANITIZE":
      return renderHhAiPromptInjectionSanitizePrompt(state);
    case "DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE":
      return renderHhAiRoutePrompt(state);
    case "DEEPSEEK_STAGE2_RESPONSE_PLAN_FIXED_RESUME":
      return renderHhAiResponsePlanPrompt(state);
    case "DEEPSEEK_STAGE3_COVER_LETTER":
      return renderHhAiCoverLetterPrompt(state);
    case "DEEPSEEK_NATIVE_TEST_ANSWER":
      if (!state.currentNativeTest?.observation) throw new Error("native_test_observation_missing_for_prompt_identity");
      return renderHhNativeTestAnswerPrompt(state, state.currentNativeTest.observation, state.currentNativeTest.retryContext);
    default:
      throw new Error(`unsupported_deepseek_prompt_identity_effect:${effect.type}`);
  }
}

function diagnosticsForEffect(state: RuntimeState, effect: WorkflowEffect, timeoutMs: number): Record<string, unknown> {
  const vacancyId = state.currentVacancy?.vacancyId ?? state.queue[state.queueCursor]?.vacancyId ?? "unknown_vacancy";
  const stage = deepSeekStageForEffect(effect.type);
  if (stage) {
    return {
      provider: "deepseek_web",
      aiStages: [stage],
      aiTaskIds: [hhAiTaskIdForStage(state, stage)],
      vacancyId,
      attemptNumber: stage === "native_test_answer" ? (state.currentNativeTest?.attemptCount ?? 0) + 1 : 1,
      timeoutMs,
      promptHashKnownBeforeEffect: false,
    };
  }
  if (effect.type === "RUN_MARKET_INTELLIGENCE_REPORT") {
    const sameChatUnitId = state.marketIntelligenceState.sameChatUnit?.sameChatUnitId ?? `market_same_chat_${state.sessionId}`;
    return {
      provider: "deepseek_web",
      aiStages: ["market_final_market_analysis", "market_profile_vs_market"],
      aiTaskIds: [`${sameChatUnitId}_market.final_market_analysis`, `${sameChatUnitId}_market.profile_vs_market`],
      sameChatUnitId,
      attemptNumber: 1,
      providerCommandCountEstimate: 2,
      timeoutMs,
      promptHashKnownBeforeEffect: false,
    };
  }
  if (effect.type === "RUN_COMPANION_FINAL_SESSION_REPORT") {
    return {
      provider: "deepseek_web",
      aiStages: ["companion_final_session_report"],
      aiTaskIds: [`companion.final_session_report_${state.sessionId}`],
      attemptNumber: 1,
      timeoutMs,
      promptHashKnownBeforeEffect: false,
    };
  }
  return {};
}

function deepSeekStageForEffect(effectType: WorkflowEffect["type"]): DeepSeekStage | null {
  switch (effectType) {
    case "DEEPSEEK_STAGE0_PROMPT_INJECTION_SANITIZE": return "stage0_prompt_injection_sanitize";
    case "DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE": return "stage1_route_fit_capsule";
    case "DEEPSEEK_STAGE2_RESPONSE_PLAN_FIXED_RESUME": return "stage2_response_plan";
    case "DEEPSEEK_STAGE3_COVER_LETTER": return "stage3_cover_letter";
    case "DEEPSEEK_NATIVE_TEST_ANSWER": return "native_test_answer";
    default: return null;
  }
}

function commandIdForEffect(state: RuntimeState, effect: WorkflowEffect): string | undefined {
  switch (effect.type) {
    case "HH_INSPECT_CURRENT_CONTEXT":
      return HH_COMMAND_IDS.inspectCurrentContext;
    case "HH_COLLECT_CURRENT_SOURCE": {
      const source = state.hhSourceCollection?.sources[state.hhSourceCollection.sourceCursor];
      if (!source || source.source.type === "hh_vacancy_url" || source.source.type === "current_hh_vacancy") return undefined;
      return source.pageCount === 0 ? HH_COMMAND_IDS.collectSearchPage : HH_COMMAND_IDS.collectSearchPagination;
    }
    case "HH_SCRAPE_VACANCY":
      return HH_COMMAND_IDS.scrapeVacancy;
    case "HH_READ_NATIVE_TEST":
      return HH_COMMAND_IDS.readNativeTest;
    case "HH_FILL_NATIVE_TEST_ANSWERS":
      return HH_COMMAND_IDS.fillNativeTestAnswers;
    case "HH_EXECUTE_RESPONSE_FLOW":
      return HH_COMMAND_IDS.executeResponseFlow;
    case "DEEPSEEK_STAGE0_PROMPT_INJECTION_SANITIZE":
    case "DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE":
    case "DEEPSEEK_STAGE2_RESPONSE_PLAN_FIXED_RESUME":
    case "DEEPSEEK_STAGE3_COVER_LETTER":
    case "DEEPSEEK_NATIVE_TEST_ANSWER":
    case "RUN_MARKET_INTELLIGENCE_REPORT":
    case "RUN_COMPANION_FINAL_SESSION_REPORT":
      return DEEPSEEK_COMMAND_IDS.submitPrompt;
    default:
      return undefined;
  }
}
