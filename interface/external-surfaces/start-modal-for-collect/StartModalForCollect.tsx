import { useMemo, useReducer, useState } from "react"

import "./start-modal-for-collect.css"
import { StartModalHost } from "../start-modal-shared/StartModalHost"
import { SourceStep } from "../start-modal-shared/SourceStep"
import { FiltersStep } from "../start-modal-shared/FiltersStep"
import { FinalStep } from "../start-modal-shared/FinalStep"
import {
  DUPLICATE_POLICY_OPTIONS,
  SOURCE_IMPORT_MESSAGES,
  type SessionPlanDraft,
  type SourceImportDraft,
  type StartModalInitialDraft,
  type StartSessionSnapshot,
  applySourceColumnMapping,
  createFailedSourceImportDraft,
  createInitialState,
  emptySourceImportDraft,
  finalSummaryParagraphs,
  parseSourceFile,
  selectCanGoNext,
  selectNextLabel,
  selectStartSessionSnapshot,
  startModalReducer,
  steps,
  validateEmployerRules,
} from "./startModalForCollectModel"

export type StartModalForCollectProps = {
  open?: boolean
  modal?: boolean
  initialDraft?: StartModalInitialDraft
  onOpenChange?: (open: boolean) => void
  onStart?: (snapshot: StartSessionSnapshot) => void
  onInspectCurrentContext?: () => Promise<SessionPlanDraft>
  parseVacancySourceFile?: (file: File) => Promise<SourceImportDraft>
}

/* START: modal host */
// INTEGRATION CUTLINE:
// This host is self-contained so the fixture preview can run without production integration wiring.
// In the real app, replace the outer dialog/backdrop/close/chrome/nav plumbing with
// the project's shared Dialog, modal host, focus management, and navigation chrome.
// Keep the Start flow contract, reducer calls, step order, and onStart(snapshot) boundary.
export function StartModalForCollect({
  initialDraft,
  modal = true,
  onInspectCurrentContext,
  onOpenChange,
  onStart,
  open,
  parseVacancySourceFile = parseSourceFile,
}: StartModalForCollectProps) {
  const [internalOpen, setInternalOpen] = useState(open ?? true)
  const [state, dispatch] = useReducer(startModalReducer, initialDraft ?? {}, createInitialState)
  const snapshot = useMemo(() => selectStartSessionSnapshot(state), [state])
  const canGoNext = selectCanGoNext(state)
  const currentStep = steps[state.stepIndex]
  const nextLabel = selectNextLabel(state)
  const isOpen = open ?? internalOpen

  if (!isOpen) return null

  async function inspectCurrentContext() {
    if (!onInspectCurrentContext) {
      dispatch({ type: "current_context_scan_failed", error: SOURCE_IMPORT_MESSAGES.currentContextAdapterMissing })
      return
    }

    dispatch({ type: "current_context_scan_start" })
    try {
      dispatch({ type: "current_context_scan_success", plan: await onInspectCurrentContext() })
    } catch (error) {
      dispatch({ type: "current_context_scan_failed", error: error instanceof Error ? error.message : "Не удалось проверить открытую страницу." })
    }
  }

  async function importVacancySourceFile(file: File) {
    dispatch({ type: "set_source_draft", draft: { ...emptySourceImportDraft, status: "parsing", fileName: file.name } })
    try {
      dispatch({ type: "set_source_draft", draft: await parseVacancySourceFile(file) })
    } catch (error) {
      dispatch({ type: "set_source_draft", draft: createFailedSourceImportDraft(file.name, error instanceof Error ? error.message : SOURCE_IMPORT_MESSAGES.readFailed) })
    }
  }

  function goNext() {
    if (!canGoNext) return
    if (currentStep.id === "filters") {
      const errors = validateEmployerRules(state.employerRules)
      if (errors.length) {
        dispatch({ type: "validate_employer_rules" })
        return
      }
    }
    if (currentStep.id === "final") {
      dispatch({ type: "accept_final" })
      onStart?.({ ...snapshot, finalSelectedSettingsPreviewAccepted: true })
      return
    }
    dispatch({ type: "go", delta: 1 })
  }

  function close() {
    if (open === undefined) setInternalOpen(false)
    onOpenChange?.(false)
  }

  return (
    <StartModalHost
      backDisabled={state.stepIndex === 0}
      description="Пошаговая настройка запуска NN в режиме только сбор."
      modal={modal}
      nextDisabled={!canGoNext}
      nextLabel={nextLabel}
      onBack={() => dispatch({ type: "go", delta: -1 })}
      onClose={close}
      onNext={goNext}
      runMode={snapshot.runMode}
      stepLabel={`Шаг ${state.stepIndex + 1} из ${steps.length}`}
      title={currentStep.title}
    >
            {currentStep.id === "source" ? (
              <SourceStep
                choice={state.sourceChoiceMode}
                currentContextError={state.currentContextError}
                currentContextPlan={state.sessionPlan?.launchKind === "current_context" ? state.sessionPlan : null}
                currentContextStatus={state.currentContextStatus}
                detailsOpen={state.sourceImportDetailsOpen}
                draft={state.sourceImportDraft}
                onChooseCurrent={inspectCurrentContext}
                onChooseUploaded={() => dispatch({ type: "choose_uploaded_table" })}
                onClear={() => dispatch({ type: "clear_uploaded_source" })}
                onFile={importVacancySourceFile}
                onRemap={(column) => dispatch({ type: "set_source_draft", draft: applySourceColumnMapping(state.sourceImportDraft, { ...state.sourceImportDraft.mapping, url: column }) })}
                onToggleDetails={() => dispatch({ type: "toggle_source_details" })}
              />
            ) : null}
            {currentStep.id === "filters" ? (
              <FiltersStep
                companyDescription="Компании, вакансии которых вы точно не хотите видеть в сборе: текущий работодатель, неприятные бренды или компании с определенным словом в названии."
                duplicateDescription="Бывают повторы одной вакансии в разных городах. Для режима сбора можно оставить одного представителя группы или сохранить все похожие вакансии."
                duplicateOptions={DUPLICATE_POLICY_OPTIONS}
                duplicatePolicyValue={state.duplicateResponsePolicy}
                employerErrors={state.employerValidationErrors}
                employerRules={state.employerRules}
                keywordDraft={state.keywordDraft}
                keywordDraftError={state.keywordDraftError}
                keywords={state.unwantedKeywordRules}
                lead="Здесь настраивается, какие вакансии попадут в таблицу. NN отсечет запрещенные компании и слова, а повторы обработает по выбранному правилу."
                onAddKeyword={() => dispatch({ type: "add_keyword_rule" })}
                onDuplicatePolicy={(value) => dispatch({ type: "set_duplicate_policy", value })}
                onEmployerValidate={() => dispatch({ type: "validate_employer_rules" })}
                onEmployerRules={(rules) => dispatch({ type: "set_employer_rules", rules })}
                onKeywordDraft={(value) => dispatch({ type: "set_keyword_draft", value })}
                onRemoveKeyword={(rule) => dispatch({ type: "remove_keyword_rule", rule })}
              />
            ) : null}
            {currentStep.id === "final" ? <FinalStep accepted={state.finalAccepted} paragraphs={finalSummaryParagraphs(snapshot)} /> : null}
    </StartModalHost>
  )
}
/* END: modal host */

