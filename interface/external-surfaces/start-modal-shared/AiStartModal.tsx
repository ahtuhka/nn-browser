import { useEffect, useMemo, useReducer, useRef, useState, type Dispatch, type ReactNode } from "react"
import "../start-modal-for-collect-plus-process/start-modal-for-collect-plus-process.css"
import { AiConsentStep } from "./AiConsentStep"
import { DeepSeekAccountRoster, type DeepSeekAccountOption } from "./deepSeekAccountRoster"
import { FiltersStep } from "./FiltersStep"
import { FinalStep, type FinalSummaryParagraph } from "./FinalStep"
import { ProfileStep } from "./ProfileStep"
import { ResumeStep } from "./ResumeStep"
import { SourceStep } from "./SourceStep"
import { StartModalHost } from "./StartModalHost"
import { TurboFooterControl } from "./TurboFooterControl"
import { validateEmployerRules } from "./filterRulesDraft"
import { fitContractCompileRejectionMessage, fitContractFailureMessage } from "./fitContractFailureMessage"
import { useDeepSeekAccountInspection } from "./deepSeekInspectionFreshness"
import type { CommonStartModalAction, CommonStartModalState } from "./startModalCommonModel"
import type { ResumePolicyMode as SharedResumePolicyMode, ResumePolicySnapshot, ResumeScanResult } from "./resumePolicyModel"
import { applySourceColumnMapping, createFailedSourceImportDraft, emptySourceImportDraft, parseSourceFile } from "./sourceImportDraft"
import type { SessionPlanDraft, SourceImportDraft } from "./sourceInputModel"
import type { CandidateProfileSnapshot, ProfileFieldKey } from "./candidateProfileModel"
import { candidateProfileRevision } from "./candidateProfileRevision"
import type {
  FitContractCompilation,
  FitContractConfirmInput,
  FitContractRevision,
  SessionFitContract,
} from "../../../code/src/domain/fit-contract/FitContract"

type AiStartStepId = "ai_consent" | "deepseek_accounts" | "source" | "profile" | "filters" | "boundaries" | "resumes" | "final"
// Ускорение зависит от числа аккаунтов, поэтому переключатель живёт рядом с их
// выбором и в финальной сводке, а не висит над каждым шагом мастера.
const turboStepIds = new Set<AiStartStepId>(["deepseek_accounts", "final"])
type AiStartAction<TResumeMode extends SharedResumePolicyMode, TModeAction> = CommonStartModalAction<ResumePolicySnapshot<TResumeMode>> | TModeAction
type AiStartDispatch<TResumeMode extends SharedResumePolicyMode, TModeAction> = Dispatch<AiStartAction<TResumeMode, TModeAction>>

type SnapshotBase = {
  deepSeekSpaceIds: string[]
  finalSelectedSettingsPreviewAccepted: boolean
  fitContract: SessionFitContract | null
  runMode: string
  turboModeEnabled: boolean
}

export type AiStartModalExternalProps<TInitialDraft, TSnapshot> = {
  open?: boolean
  modal?: boolean
  initialDraft?: TInitialDraft
  onOpenChange?: (open: boolean) => void
  onAiConsentDeclined?: () => void
  onProfileDraftChange?: (draft: Record<ProfileFieldKey, string>) => void
  onStart?: (snapshot: TSnapshot) => boolean | Promise<boolean>
  onInspectCurrentContext?: () => Promise<SessionPlanDraft>
  onScanResumes?: () => Promise<ResumeScanResult>
  parseVacancySourceFile?: (file: File) => Promise<SourceImportDraft>
  deepSeekAccounts?: readonly DeepSeekAccountOption[]
  onConnectDeepSeekAccount?: () => void
  onInspectDeepSeekAccounts?: () => Promise<void> | void
  onOpenDeepSeekAccount?: (spaceId: string) => void
  accountSpaceSelectionEnabled?: boolean
  compileFitContract?: (profile: CandidateProfileSnapshot) => Promise<FitContractCompilation>
  confirmFitContract?: (input: FitContractConfirmInput) => Promise<FitContractRevision>
  readLatestFitContract?: () => Promise<FitContractRevision | null>
}

export type AiStartModalModel<
  TResumeMode extends SharedResumePolicyMode,
  TState extends CommonStartModalState<ResumePolicySnapshot<TResumeMode>>,
  TModeAction,
  TInitialDraft,
  TSnapshot extends SnapshotBase,
  TDuplicatePolicy extends string,
> = {
  createInitialState: (initialDraft?: TInitialDraft) => TState
  reducer: (state: TState, action: AiStartAction<TResumeMode, TModeAction>) => TState
  steps: readonly { id: AiStartStepId; title: string }[]
  selectCanGoNext: (state: TState) => boolean
  selectNextLabel: (state: TState) => string
  selectCandidateProfile: (state: TState) => CandidateProfileSnapshot
  selectProfileCompletion: (state: TState) => { completed: number; total: number; percent: number }
  withDeepSeekSpaceIds: (state: TState, spaceIds: string[], turboModeEnabled: boolean, fitContract: SessionFitContract | null) => TSnapshot
  acceptFinalSnapshot: (snapshot: TSnapshot) => TSnapshot
  finalSummaryParagraphs: (snapshot: TSnapshot, resumes: TState["resumes"], labels: Readonly<Record<string, string>>) => readonly FinalSummaryParagraph[]
  duplicateSettings: {
    companyDescription: string
    description: string
    getValue: (state: TState) => TDuplicatePolicy
    lead: string
    options: Array<{ label: string; value: TDuplicatePolicy }>
    setValue: (value: TDuplicatePolicy) => TModeAction
  }
  consentCopy: {
    confirmationNote: string
    deepSeekDescription: string
    modeTitle: string
    vacancySiteDescription: string
  }
  description: string
  resumeCopy: {
    allowAbTest: boolean
    emptyHint: string
    singleResumeSuffix: string
  }
  renderBoundaries: (state: TState, dispatch: AiStartDispatch<TResumeMode, TModeAction>) => ReactNode
  sourceMessages: {
    adapterMissing: string
    currentContextAdapterMissing: string
    readFailed: string
  }
}

export function AiStartModal<
  TResumeMode extends SharedResumePolicyMode,
  TState extends CommonStartModalState<ResumePolicySnapshot<TResumeMode>>,
  TModeAction,
  TInitialDraft,
  TSnapshot extends SnapshotBase,
  TDuplicatePolicy extends string,
>({
  accountSpaceSelectionEnabled = false,
  compileFitContract,
  confirmFitContract,
  deepSeekAccounts = [],
  initialDraft,
  modal = true,
  model,
  onAiConsentDeclined,
  onConnectDeepSeekAccount,
  onInspectCurrentContext,
  onInspectDeepSeekAccounts,
  onOpenDeepSeekAccount,
  onOpenChange,
  onProfileDraftChange,
  onScanResumes,
  onStart,
  open,
  parseVacancySourceFile = parseSourceFile,
  readLatestFitContract,
}: AiStartModalExternalProps<TInitialDraft, TSnapshot> & { model: AiStartModalModel<TResumeMode, TState, TModeAction, TInitialDraft, TSnapshot, TDuplicatePolicy> }) {
  const [internalOpen, setInternalOpen] = useState(open ?? true)
  const [state, dispatch] = useReducer(model.reducer, model.createInitialState(initialDraft))
  const [selectedDeepSeekSpaceIds, setSelectedDeepSeekSpaceIds] = useState<string[]>([])
  const [turboModeEnabled, setTurboModeEnabled] = useState(false)
  const [startPending, setStartPending] = useState(false)
  const [fitContractLoading, setFitContractLoading] = useState(false)
  const [fitContractPending, setFitContractPending] = useState(false)
  const [fitContractError, setFitContractError] = useState("")
  const [latestFitContract, setLatestFitContract] = useState<FitContractRevision | null>(null)
  const [selectedFitContract, setSelectedFitContract] = useState<FitContractRevision | null>(null)
  const [selectedForProfileId, setSelectedForProfileId] = useState<string | null>(null)
  const deepSeekSelectionInitialized = useRef(false)
  const { pending: deepSeekInspectionPending, inspect: inspectDeepSeekAccounts, inspectIfStale } = useDeepSeekAccountInspection(onInspectDeepSeekAccounts)
  const turboAvailable = selectedDeepSeekSpaceIds.length > 1
  const candidateProfile = model.selectCandidateProfile(state)
  const currentProfileId = candidateProfileRevision(candidateProfile)
  const frozenFitContract = selectedFitContract ? sessionFitContract(selectedFitContract) : null
  const snapshot = useMemo(() => model.withDeepSeekSpaceIds(state, selectedDeepSeekSpaceIds, turboAvailable && turboModeEnabled, frozenFitContract), [frozenFitContract, model, selectedDeepSeekSpaceIds, state, turboAvailable, turboModeEnabled])
  const currentStep = model.steps[state.stepIndex]
  const accountStepIndex = model.steps.findIndex((step) => step.id === "deepseek_accounts")
  const profileContractReady = currentStep?.id !== "profile" || Boolean(selectedFitContract && selectedForProfileId === currentProfileId)
  const canGoNext = !startPending && profileContractReady && model.selectCanGoNext(state) && (!accountSpaceSelectionEnabled || state.stepIndex < accountStepIndex || (!deepSeekInspectionPending && selectedDeepSeekSpaceIds.length > 0))
  const isOpen = open ?? internalOpen

  useEffect(() => {
    const readyIds = deepSeekAccounts.filter((account) => account.status === "ready").map((account) => account.spaceId)
    setSelectedDeepSeekSpaceIds((current) => current.filter((spaceId) => readyIds.includes(spaceId)))
    if (!deepSeekSelectionInitialized.current && readyIds.length) {
      deepSeekSelectionInitialized.current = true
      setSelectedDeepSeekSpaceIds(readyIds)
    }
  }, [deepSeekAccounts])

  useEffect(() => {
    if (accountSpaceSelectionEnabled && isOpen && currentStep?.id === "deepseek_accounts") inspectIfStale()
  }, [accountSpaceSelectionEnabled, currentStep?.id, isOpen])

  // Рассказ о себе пишется долго, поэтому черновик уезжает наружу с задержкой:
  // закрытие мастера больше не стирает написанное.
  const profileDraft = state.profileDraft
  useEffect(() => {
    if (!onProfileDraftChange) return undefined
    const id = window.setTimeout(() => onProfileDraftChange(profileDraft), 700)
    return () => window.clearTimeout(id)
  }, [onProfileDraftChange, profileDraft])

  useEffect(() => {
    if (!isOpen || !readLatestFitContract) return
    let current = true
    setFitContractLoading(true)
    void readLatestFitContract()
      .then((contract) => {
        if (!current) return
        setLatestFitContract(contract)
        setFitContractError("")
      })
      .catch(() => {
        if (current) setFitContractError("Не удалось прочитать сохранённые правила.")
      })
      .finally(() => { if (current) setFitContractLoading(false) })
    return () => { current = false }
  }, [isOpen, readLatestFitContract])

  useEffect(() => {
    if (latestFitContract?.candidateProfileId === currentProfileId) {
      setSelectedFitContract(latestFitContract)
      setSelectedForProfileId(currentProfileId)
    } else if (selectedForProfileId && selectedForProfileId !== currentProfileId) {
      setSelectedFitContract(null)
      setSelectedForProfileId(null)
    }
  }, [currentProfileId, latestFitContract, selectedForProfileId])

  if (!isOpen || !currentStep) return null

  async function inspectCurrentContext() {
    if (!onInspectCurrentContext) {
      dispatch({ type: "current_context_scan_failed", error: model.sourceMessages.currentContextAdapterMissing })
      return
    }
    dispatch({ type: "current_context_scan_start" })
    try {
      dispatch({ type: "current_context_scan_success", plan: await onInspectCurrentContext() })
    } catch (error) {
      dispatch({ type: "current_context_scan_failed", error: error instanceof Error ? error.message : "Не удалось проверить открытую страницу." })
    }
  }

  async function scanResumes() {
    if (!onScanResumes) {
      dispatch({ type: "resume_scan_failed", error: model.sourceMessages.adapterMissing })
      return
    }
    dispatch({ type: "resume_scan_start" })
    try {
      dispatch({ type: "resume_scan_success", result: await onScanResumes() })
    } catch (error) {
      dispatch({ type: "resume_scan_failed", error: error instanceof Error ? error.message : "Не удалось получить список резюме." })
    }
  }

  async function importVacancySourceFile(file: File) {
    dispatch({ type: "set_source_draft", draft: { ...emptySourceImportDraft, status: "parsing", fileName: file.name } })
    try {
      dispatch({ type: "set_source_draft", draft: await parseVacancySourceFile(file) })
    } catch (error) {
      dispatch({ type: "set_source_draft", draft: createFailedSourceImportDraft(file.name, error instanceof Error ? error.message : model.sourceMessages.readFailed) })
    }
  }

  async function compileProfileRules() {
    if (!compileFitContract || !confirmFitContract || fitContractPending) return
    setFitContractPending(true)
    setFitContractError("")
    try {
      const result = await compileFitContract(candidateProfile)
      if (!result.accepted) {
        setFitContractError(fitContractCompileRejectionMessage(result.diagnostics))
        return
      }
      const contract = await confirmFitContract({
        candidateProfile,
        draft: result.draft,
        source: "compiled",
        compilerPromptHash: result.compilerPromptHash,
        bindingEvidence: result.bindingEvidence,
      })
      setLatestFitContract(contract)
      setSelectedFitContract(contract)
      setSelectedForProfileId(currentProfileId)
    } catch (cause) {
      setFitContractError(fitContractFailureMessage(cause))
    } finally {
      setFitContractPending(false)
    }
  }

  async function goNext() {
    if (!canGoNext) return
    if (currentStep.id === "filters" && validateEmployerRules(state.employerRules).length) {
      dispatch({ type: "validate_employer_rules" })
      return
    }
    if (currentStep.id === "final") {
      setStartPending(true)
      try {
        const started = await onStart?.(model.acceptFinalSnapshot(snapshot))
        if (started) dispatch({ type: "accept_final" })
      } finally {
        setStartPending(false)
      }
      return
    }
    if (!accountSpaceSelectionEnabled && currentStep.id === "ai_consent") dispatch({ type: "set_step", stepIndex: state.stepIndex + 2 })
    else dispatch({ type: "go", delta: 1 })
  }

  function goBack() {
    if (!accountSpaceSelectionEnabled && state.stepIndex === accountStepIndex + 1) dispatch({ type: "set_step", stepIndex: state.stepIndex - 2 })
    else dispatch({ type: "go", delta: -1 })
  }

  function close() {
    if (startPending) return
    if (open === undefined) setInternalOpen(false)
    onOpenChange?.(false)
  }

  return (
    <StartModalHost
      backDisabled={state.stepIndex === 0}
      busy={startPending}
      description={model.description}
      footerControl={turboStepIds.has(currentStep.id) ? <TurboFooterControl available={turboAvailable} disabled={startPending} onChange={setTurboModeEnabled} selectedAccountCount={selectedDeepSeekSpaceIds.length} value={turboModeEnabled} /> : null}
      modal={modal}
      nextDisabled={!canGoNext}
      nextLabel={model.selectNextLabel(state)}
      onBack={goBack}
      onClose={close}
      onNext={() => { void goNext() }}
      runMode={snapshot.runMode}
      stepLabel={`Шаг ${accountSpaceSelectionEnabled || state.stepIndex < accountStepIndex ? state.stepIndex + 1 : state.stepIndex} из ${model.steps.length - (accountSpaceSelectionEnabled ? 0 : 1)}`}
      title={currentStep.title}
    >
      {currentStep.id === "ai_consent" ? <AiConsentStep accepted={state.aiConsentAccepted} {...model.consentCopy} onChange={(accepted) => dispatch({ type: "set_ai_consent", accepted })} onDecline={onAiConsentDeclined} /> : null}
      {accountSpaceSelectionEnabled && currentStep.id === "deepseek_accounts" ? <DeepSeekAccountRoster accounts={deepSeekAccounts} onChange={setSelectedDeepSeekSpaceIds} onConnectAccount={onConnectDeepSeekAccount} onOpenAccount={onOpenDeepSeekAccount} onRefresh={inspectDeepSeekAccounts} refreshing={deepSeekInspectionPending} selectedIds={selectedDeepSeekSpaceIds} /> : null}
      {currentStep.id === "source" ? <SourceStep choice={state.sourceChoiceMode} currentContextError={state.currentContextError} currentContextPlan={state.sessionPlan?.launchKind === "current_context" ? state.sessionPlan : null} currentContextStatus={state.currentContextStatus} detailsOpen={state.sourceImportDetailsOpen} draft={state.sourceImportDraft} onChooseCurrent={inspectCurrentContext} onChooseUploaded={() => dispatch({ type: "choose_uploaded_table" })} onClear={() => dispatch({ type: "clear_uploaded_source" })} onFile={importVacancySourceFile} onRemap={(column) => dispatch({ type: "set_source_draft", draft: applySourceColumnMapping(state.sourceImportDraft, { ...state.sourceImportDraft.mapping, url: column }) })} onToggleDetails={() => dispatch({ type: "toggle_source_details" })} /> : null}
      {currentStep.id === "profile" ? <ProfileStep activeKey={state.activeProfileField} completion={model.selectProfileCompletion(state)} contractError={fitContractError} contractLoading={fitContractLoading} contractPending={fitContractPending} contractReady={Boolean(selectedFitContract && selectedForProfileId === currentProfileId)} draft={state.profileDraft} onActive={(key) => dispatch({ type: "set_active_profile_field", key })} onChange={(key, value) => dispatch({ type: "set_profile_field", key, value })} onCompileContract={() => { void compileProfileRules() }} /> : null}
      {currentStep.id === "filters" ? <FiltersStep companyDescription={model.duplicateSettings.companyDescription} duplicateDescription={model.duplicateSettings.description} duplicateOptions={model.duplicateSettings.options} duplicatePolicyValue={model.duplicateSettings.getValue(state)} employerErrors={state.employerValidationErrors} employerRules={state.employerRules} keywordDraft={state.keywordDraft} keywordDraftError={state.keywordDraftError} keywords={state.unwantedKeywordRules} lead={model.duplicateSettings.lead} onAddKeyword={() => dispatch({ type: "add_keyword_rule" })} onDuplicatePolicy={(value) => dispatch(model.duplicateSettings.setValue(value))} onEmployerValidate={() => dispatch({ type: "validate_employer_rules" })} onEmployerRules={(rules) => dispatch({ type: "set_employer_rules", rules })} onKeywordDraft={(value) => dispatch({ type: "set_keyword_draft", value })} onRemoveKeyword={(rule) => dispatch({ type: "remove_keyword_rule", rule })} /> : null}
      {currentStep.id === "boundaries" ? model.renderBoundaries(state, dispatch) : null}
      {currentStep.id === "resumes" ? <ResumeStep allowAbTest={model.resumeCopy.allowAbTest} emptyHint={model.resumeCopy.emptyHint} policy={state.resumePolicy} scanError={state.resumeScanError} scanWarnings={state.resumeScanWarnings} scanStatus={state.resumeScanStatus} resumes={state.resumes} singleResumeSuffix={model.resumeCopy.singleResumeSuffix} onPolicy={(policy) => dispatch({ type: "set_resume_policy", policy })} onScan={scanResumes} /> : null}
      {currentStep.id === "final" ? <FinalStep accepted={state.finalAccepted} paragraphs={model.finalSummaryParagraphs(snapshot, state.resumes, Object.fromEntries(deepSeekAccounts.map((account) => [account.spaceId, account.label])))} /> : null}
    </StartModalHost>
  )
}

function sessionFitContract(contract: FitContractRevision): SessionFitContract {
  return {
    contractRev: contract.contractRev,
    candidateProfileId: contract.candidateProfileId,
    profileSha256: contract.profileSha256,
    checks: structuredClone(contract.checks),
    params: structuredClone(contract.params),
  }
}
