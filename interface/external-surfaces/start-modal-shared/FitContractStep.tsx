import { useState } from "react"
import {
  fitContractIsStale,
  type FitContractCompilation,
  type FitContractConfirmInput,
  type FitContractRevision,
} from "../../../code/src/domain/fit-contract/FitContract"
import { candidateProfileRevision } from "./candidateProfileRevision"
import type { CandidateProfileSnapshot } from "./candidateProfileModel"
import { emptyFitContractSeed, FitContractEditor, type FitContractEditorSeed } from "./FitContractEditor"

export function FitContractStep({
  aiConsentAccepted,
  candidateProfile,
  compile,
  confirm,
  deepSeekReady,
  latest,
  loading,
  onConfirmed,
  onUse,
}: {
  aiConsentAccepted: boolean
  candidateProfile: CandidateProfileSnapshot
  compile?: (profile: CandidateProfileSnapshot) => Promise<FitContractCompilation>
  confirm?: (input: FitContractConfirmInput) => Promise<FitContractRevision>
  deepSeekReady: boolean
  latest: FitContractRevision | null
  loading: boolean
  onConfirmed: (contract: FitContractRevision) => void
  onUse: (contract: FitContractRevision) => void
}) {
  const [editor, setEditor] = useState<FitContractEditorSeed | null>(null)
  const [editorDraft, setEditorDraft] = useState<FitContractEditorSeed["draft"] | null>(null)
  const [editorGeneration, setEditorGeneration] = useState(0)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const [replacement, setReplacement] = useState<FitContractEditorSeed | null>(null)
  const profileId = candidateProfileRevision(candidateProfile)
  const stale = fitContractIsStale(latest, profileId)

  function openEditor(seed: FitContractEditorSeed) {
    setEditor(seed)
    setEditorDraft(structuredClone(seed.draft))
    setEditorGeneration((value) => value + 1)
  }

  async function runCompiler() {
    if (!compile) return
    setPending(true)
    setError("")
    try {
      const result = await compile(candidateProfile)
      if (!result.accepted) {
        setError("ИИ не смог составить проверки. Их можно заполнить вручную.")
        openEditor(latest ? seedFromRevision(latest) : emptyFitContractSeed())
        return
      }
      const next: FitContractEditorSeed = {
        draft: result.draft,
        source: "compiled",
        compilerPromptHash: result.compilerPromptHash,
        bindingEvidence: result.bindingEvidence,
      }
      const current = editorDraft ?? editor?.draft ?? (latest && latest.source !== "compiled" ? seedFromRevision(latest).draft : null)
      if (current && JSON.stringify(current) !== JSON.stringify(next.draft)) {
        if (!editor) openEditor(latest ? seedFromRevision(latest) : emptyFitContractSeed())
        setReplacement(next)
      } else openEditor(next)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось составить проверки.")
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="smp-step smp-step-wide fit-contract-step">
      <div className="fit-contract-status">
        <div>
          <strong>{loading ? "Ищем сохранённые проверки…" : !latest ? "Проверок ещё нет" : stale ? `Сохранённые проверки устарели · версия ${latest.contractRev}` : `Проверки готовы · версия ${latest.contractRev}`}</strong>
          <p>Эти правила определяют, какая вакансия подходит именно вам.</p>
        </div>
        <div className="fit-contract-actions">
          <button disabled={!compile || !aiConsentAccepted || !deepSeekReady || pending} onClick={() => { void runCompiler() }} type="button">{pending ? "Составляем…" : "Скомпилировать"}</button>
          <button disabled={!latest} onClick={() => latest && onUse(latest)} type="button">Использовать прежний</button>
          <button onClick={() => openEditor(latest ? seedFromRevision(latest) : emptyFitContractSeed())} type="button">Править вручную</button>
        </div>
      </div>
      {!aiConsentAccepted ? <p className="fit-contract-hint">Сначала подтвердите работу с ИИ.</p> : null}
      {!deepSeekReady ? <p className="fit-contract-hint">Нужен хотя бы один готовый аккаунт DeepSeek.</p> : null}
      {stale ? <p className="fit-contract-warning">Профиль изменился после сохранения этих проверок. Их можно пересобрать или осознанно использовать прежними.</p> : null}
      {error ? <p aria-live="polite" className="fit-contract-error">{error}</p> : null}

      {replacement ? (
        <div className="fit-contract-warning" role="alert">
          <strong>Новая сборка заменит ваши текущие правки.</strong>
          <p>Изменятся проверки: {changedFitContractChecks(editorDraft ?? editor?.draft ?? emptyFitContractSeed().draft, replacement.draft).join(", ")}.</p>
          <button onClick={() => { openEditor(replacement); setReplacement(null) }} type="button">Заменить</button>
          <button onClick={() => setReplacement(null)} type="button">Оставить правки</button>
        </div>
      ) : null}

      {editor && confirm ? (
        <FitContractEditor
          candidateProfile={candidateProfile}
          confirm={confirm}
          key={editorGeneration}
          onConfirmed={(contract) => { setEditor(null); setEditorDraft(null); onConfirmed(contract) }}
          onDraftChange={setEditorDraft}
          seed={editor}
        />
      ) : null}
    </div>
  )
}

function seedFromRevision(contract: FitContractRevision): FitContractEditorSeed {
  return {
    draft: { checks: structuredClone(contract.checks), params: structuredClone(contract.params), notes: structuredClone(contract.notes) },
    source: "manual",
    compilerPromptHash: contract.compilerPromptHash,
    bindingEvidence: structuredClone(contract.bindingEvidence),
  }
}

export function changedFitContractChecks(before: FitContractEditorSeed["draft"], after: FitContractEditorSeed["draft"]): string[] {
  const slugs = new Set([...before.checks.map((check) => check.slug), ...after.checks.map((check) => check.slug)])
  const changed: string[] = [...slugs].filter((slug) => JSON.stringify(before.checks.find((check) => check.slug === slug)) !== JSON.stringify(after.checks.find((check) => check.slug === slug)))
  if (JSON.stringify(before.params) !== JSON.stringify(after.params)) changed.push("пороговые значения")
  if (JSON.stringify(before.notes) !== JSON.stringify(after.notes)) changed.push("заметки")
  return changed.length ? changed : ["тексты существующих проверок"]
}
