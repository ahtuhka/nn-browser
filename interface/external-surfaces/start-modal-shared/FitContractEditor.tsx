import { useEffect, useMemo, useState } from "react"
import {
  FIT_CONTRACT_MAX_BANDS,
  FIT_CONTRACT_MEASUREMENTS,
  FIT_CONTRACT_TEMPLATE_LIBRARY,
  fitContractMeasurementOf,
  fitContractSlugFromLabel,
  normalizeFitContractDecoration,
  type FitContractBindingEvidence,
  type FitContractDraft,
  type FitContractMeasurement,
  type FitContractRevision,
  type FitContractSource,
} from "../../../code/src/domain/fit-contract/FitContract"
import type { CandidateProfileSnapshot } from "./candidateProfileModel"

/*
  Чем меряется проверка — это не техническая деталь, а то, что кандидат увидит
  в итоговом дашборде: у порога появится распределение сумм, у шкалы — доли
  ступеней, у категории — области. Поэтому выбор доступен и здесь, а не только
  компилятору: проверку, которую кандидат добавил руками, тоже есть чем мерить.
*/
const MEASUREMENT_LABELS: Record<FitContractMeasurement, string> = {
  binary: "Да или нет",
  threshold: "Число и порог",
  scale: "Ступени от худшей к лучшей",
  category: "Область или тип",
  composite: "Складывается из разного",
}
const DEFAULT_BANDS = ["хуже всего", "лучше всего"]

export type FitContractEditorSeed = {
  draft: FitContractDraft
  source: "compiled" | "manual"
  compilerPromptHash: string | null
  bindingEvidence: FitContractBindingEvidence[]
}

export function emptyFitContractSeed(): FitContractEditorSeed {
  const [slug, label, criterion] = FIT_CONTRACT_TEMPLATE_LIBRARY[0]
  return {
    draft: { checks: [{ slug, kind: "HARD", label, criterion }], params: {}, notes: [] },
    source: "manual",
    compilerPromptHash: null,
    bindingEvidence: [],
  }
}

export function FitContractEditor({
  candidateProfile,
  confirm,
  onConfirmed,
  onDraftChange,
  seed,
}: {
  candidateProfile: CandidateProfileSnapshot
  confirm: (input: {
    candidateProfile: CandidateProfileSnapshot
    draft: FitContractDraft
    source: FitContractSource
    compilerPromptHash: string | null
    bindingEvidence: FitContractBindingEvidence[]
  }) => Promise<FitContractRevision>
  onConfirmed: (contract: FitContractRevision) => void
  onDraftChange?: (draft: FitContractDraft) => void
  seed: FitContractEditorSeed
}) {
  const [draft, setDraft] = useState(() => structuredClone(seed.draft))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [templateSlug, setTemplateSlug] = useState<string>(FIT_CONTRACT_TEMPLATE_LIBRARY[0][0])
  const [customLabel, setCustomLabel] = useState("")
  const initialJson = useMemo(() => JSON.stringify(seed.draft), [seed.draft])
  const edited = JSON.stringify(draft) !== initialJson
  useEffect(() => onDraftChange?.(draft), [draft, onDraftChange])

  function updateCheck(index: number, patch: Partial<FitContractDraft["checks"][number]>) {
    setDraft((current) => ({
      ...current,
      checks: current.checks.map((check, candidate) => candidate === index ? { ...check, ...patch } : check),
    }))
  }

  /* Смена мерки перестраивает и её принадлежности: ступени существуют только у
     шкалы, единица — только у порога, иначе контракт не пройдёт проверку. */
  function updateMeasurement(index: number, measurement: FitContractMeasurement) {
    const check = draft.checks[index]
    if (!check) return
    updateCheck(index, {
      measurement,
      bands: measurement === "scale" ? (check.bands?.length ? check.bands : [...DEFAULT_BANDS]) : undefined,
      unit: measurement === "threshold" ? check.unit : undefined,
    })
  }

  function updateBands(index: number, bands: string[]) {
    updateCheck(index, { bands })
  }

  function addCheck() {
    if (draft.checks.length >= 12) return
    if (templateSlug === "custom") {
      /* Имя выводится из названия проверки и живёт дальше вместе с колонкой,
         поэтому «Защита кенгуру» становится zashchita_kenguru, а не
         безликим номером, который при пересборке достанется другому. */
      const used = new Set(draft.checks.map((check) => check.slug))
      const label = customLabel.trim() || "Своя проверка"
      setDraft((current) => ({
        ...current,
        checks: [...current.checks, { slug: fitContractSlugFromLabel(label, used), kind: "SOFT", label, criterion: "Опишите, что проверить." }],
      }))
      setCustomLabel("")
      return
    }
    const template = FIT_CONTRACT_TEMPLATE_LIBRARY.find(([slug]) => slug === templateSlug)
    if (!template || draft.checks.some((check) => check.slug === template[0])) return
    setDraft((current) => ({
      ...current,
      checks: [...current.checks, { slug: template[0], kind: "SOFT", label: template[1], criterion: template[2] }],
    }))
  }

  async function save() {
    setSaving(true)
    setError("")
    try {
      /* Оформление приводим в порядок перед отправкой: недописанная ступень
         или лишняя единица не должны стоить человеку всего контракта. */
      const contract = await confirm({
        candidateProfile,
        draft: { ...draft, checks: normalizeFitContractDecoration(draft.checks).checks },
        source: seed.source === "compiled" ? (edited ? "compiled_edited" : "compiled") : "manual",
        compilerPromptHash: seed.compilerPromptHash,
        bindingEvidence: seed.bindingEvidence,
      })
      onConfirmed(contract)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось сохранить проверки.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fit-contract-editor">
      <div className="fit-contract-checks">
        {draft.checks.map((check, index) => (
          <fieldset className="fit-contract-check" key={check.slug}>
            <legend>{check.slug}</legend>
            <label>
              <span>Название</span>
              <input maxLength={40} onChange={(event) => updateCheck(index, { label: event.target.value })} value={check.label} />
            </label>
            <label>
              <span>Важность</span>
              <select onChange={(event) => updateCheck(index, { kind: event.target.value as "HARD" | "SOFT" })} value={check.kind}>
                <option value="HARD">Обязательно</option>
                <option value="SOFT">Желательно</option>
              </select>
            </label>
            <label>
              <span>Чем мерить</span>
              <select onChange={(event) => updateMeasurement(index, event.target.value as FitContractMeasurement)} value={fitContractMeasurementOf(check)}>
                {FIT_CONTRACT_MEASUREMENTS.map((measurement) => <option key={measurement} value={measurement}>{MEASUREMENT_LABELS[measurement]}</option>)}
              </select>
            </label>
            {fitContractMeasurementOf(check) === "threshold" ? (
              <label>
                <span>Единица</span>
                <input maxLength={24} onChange={(event) => updateCheck(index, { unit: event.target.value })} placeholder="RUB, часов в неделю" value={check.unit ?? ""} />
              </label>
            ) : null}
            {fitContractMeasurementOf(check) === "scale" ? (
              <BandsEditor bands={check.bands ?? []} onChange={(bands) => updateBands(index, bands)} slug={check.slug} />
            ) : null}
            <label className="fit-contract-wide">
              <span>Как назвать это в отчёте</span>
              <input
                maxLength={80}
                onChange={(event) => updateCheck(index, { phrase: event.target.value || undefined })}
                placeholder="учитывают пользу для общества"
                value={check.phrase ?? ""}
              />
              <small>Продолжение фразы «вакансии …». Без «не» — отрицание подставится само.</small>
            </label>
            <label>
              <span>Что проверить</span>
              <textarea maxLength={500} onChange={(event) => updateCheck(index, { criterion: event.target.value })} rows={3} value={check.criterion} />
            </label>
            <button disabled={draft.checks.length === 1} onClick={() => setDraft((current) => ({ ...current, checks: current.checks.filter((_, candidate) => candidate !== index) }))} type="button">Удалить</button>
          </fieldset>
        ))}
      </div>

      <div className="fit-contract-add">
        <label>
          <span>Добавить проверку</span>
          <select onChange={(event) => setTemplateSlug(event.target.value)} value={templateSlug}>
            {FIT_CONTRACT_TEMPLATE_LIBRARY.map(([slug, label]) => <option key={slug} value={slug}>{label}</option>)}
            <option value="custom">Своя проверка</option>
          </select>
        </label>
        {templateSlug === "custom" ? (
          <label>
            <span>Как назвать</span>
            <input maxLength={40} onChange={(event) => setCustomLabel(event.target.value)} placeholder="Защита кенгуру" value={customLabel} />
          </label>
        ) : null}
        <button disabled={draft.checks.length >= 12} onClick={addCheck} type="button">Добавить</button>
      </div>

      <fieldset className="fit-contract-params">
        <legend>Пороговые значения</legend>
        {Object.entries(draft.params).map(([name, value]) => (
          <div className="fit-contract-param" key={name}>
            <label><span>{name}</span><input maxLength={200} onChange={(event) => setDraft((current) => ({ ...current, params: { ...current.params, [name]: event.target.value } }))} value={value} /></label>
            <button onClick={() => setDraft((current) => ({ ...current, params: Object.fromEntries(Object.entries(current.params).filter(([key]) => key !== name)) }))} type="button">Удалить</button>
          </div>
        ))}
        {Object.keys(draft.params).length < 8 ? <button onClick={() => {
          let number = 1
          while (`param_${number}` in draft.params) number += 1
          setDraft((current) => ({ ...current, params: { ...current.params, [`param_${number}`]: "значение" } }))
        }} type="button">Добавить значение</button> : null}
      </fieldset>

      {draft.notes.length ? (
        <section className="fit-contract-notes">
          <h3>Компилятор заметил</h3>
          <ul>{draft.notes.map((note) => <li key={note}>{note}</li>)}</ul>
        </section>
      ) : null}
      {error ? <p aria-live="polite" className="fit-contract-error">{error}</p> : null}
      <button className="smp-primary-action" disabled={saving} onClick={() => { void save() }} type="button">
        {saving ? "Сохраняем…" : "Подтвердить контракт"}
      </button>
    </div>
  )
}

/* Ступени идут от худшей к лучшей и в этом же порядке лягут в дашборд, поэтому
   порядок здесь виден и правится, а не выводится из популярности. */
function BandsEditor({ bands, onChange, slug }: { bands: string[]; onChange: (bands: string[]) => void; slug: string }) {
  return (
    <fieldset className="fit-contract-bands fit-contract-wide">
      <legend>Ступени — от худшей к лучшей</legend>
      {bands.map((band, index) => (
        <div key={`${slug}-band-${index}`}>
          <label>
            <span>Ступень {index + 1}</span>
            <input maxLength={40} onChange={(event) => onChange(bands.map((value, candidate) => candidate === index ? event.target.value : value))} value={band} />
          </label>
          <button disabled={bands.length <= 2} onClick={() => onChange(bands.filter((_, candidate) => candidate !== index))} type="button">Удалить</button>
        </div>
      ))}
      {bands.length < FIT_CONTRACT_MAX_BANDS
        ? <button onClick={() => onChange([...bands, `ступень ${bands.length + 1}`])} type="button">Добавить ступень</button>
        : null}
    </fieldset>
  )
}
