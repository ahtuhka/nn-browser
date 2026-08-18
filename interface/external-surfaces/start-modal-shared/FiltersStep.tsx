import { type ReactNode, useState } from "react"

import { booleanPreviewTokens, employerIdFrom, normalizeEmployerNameToken, normalizeOperator } from "./filterRulesDraft"
import type { EmployerFilterRules } from "./filterSettingsModel"
import { BadgeInput, BadgeList, FieldLabel, ModePanel, NativeSelect, SectionLead, UiTextarea } from "./startModalUi"


/* START STEP 04: filters */
export function FiltersStep<TPolicy extends string>({
  companyDescription,
  duplicateDescription,
  duplicateOptions,
  duplicatePolicyValue,
  employerErrors,
  employerRules,
  keywordDraft,
  keywordDraftError,
  keywords,
  lead,
  onAddKeyword,
  onDuplicatePolicy,
  onEmployerValidate,
  onEmployerRules,
  onKeywordDraft,
  onRemoveKeyword,
}: {
  companyDescription: string
  duplicateDescription: string
  duplicateOptions: Array<{ label: string; value: TPolicy }>
  duplicatePolicyValue: TPolicy
  lead: string
  employerErrors: string[]
  employerRules: EmployerFilterRules
  keywordDraft: string
  keywordDraftError: string
  keywords: string[]
  onAddKeyword: () => void
  onDuplicatePolicy: (value: TPolicy) => void
  onEmployerValidate: () => void
  onEmployerRules: (rules: EmployerFilterRules) => void
  onKeywordDraft: (value: string) => void
  onRemoveKeyword: (rule: string) => void
}) {
  return (
    <div className="smp-step smp-step-wide smp-filters">
      <SectionLead>
        <p>{lead}</p>
      </SectionLead>

      <div className="smp-filter-policy-list">
        <FilterPolicySection
          title="Фильтр по компаниям"
          description={companyDescription}
        >
          <EmployerFilter rules={employerRules} validationErrors={employerErrors} onBlur={onEmployerValidate} onChange={onEmployerRules} />
        </FilterPolicySection>

        <FilterPolicySection
          title="Фильтр по ключевым словам"
          description="Слова или фразы, из-за которых вакансия должна быть исключена до ИИ-оценки, например казино или микрозайм*."
        >
          <div className="smp-rule-box">
            <BadgeInput error={keywordDraftError} label="Слово или фраза" onAdd={onAddKeyword} onChange={onKeywordDraft} placeholder="например, igaming" value={keywordDraft} />
            <p className="smp-rule-hint">Чтобы охватить разные варианты написания, добавьте звездочку после корня слова</p>
            <BadgeList items={keywords} onRemove={onRemoveKeyword} />
          </div>
        </FilterPolicySection>

        <FilterPolicySection
          title="Дубликаты вакансий"
          description={duplicateDescription}
        >
          <div className="smp-duplicate-policy">
            <NativeSelect<TPolicy>
              label="Дубликаты вакансий"
              onChange={onDuplicatePolicy}
              options={duplicateOptions}
              value={duplicatePolicyValue}
            />
          </div>
        </FilterPolicySection>
      </div>
    </div>
  )
}

function FilterPolicySection({ children, description, title }: { children: ReactNode; description: ReactNode; title: string }) {
  return (
    <section className="smp-filter-policy-section">
      <div className="smp-filter-policy-copy">
        <h3>{title}</h3>
        {typeof description === "string" ? <p>{description}</p> : description}
      </div>
      <div className="smp-filter-policy-control">{children}</div>
    </section>
  )
}

function EmployerFilter({
  onBlur,
  onChange,
  rules,
  validationErrors,
}: {
  onBlur: () => void
  onChange: (rules: EmployerFilterRules) => void
  rules: EmployerFilterRules
  validationErrors: string[]
}) {
  const [nameDraft, setNameDraft] = useState("")
  const [idDraft, setIdDraft] = useState("")
  const [idError, setIdError] = useState("")

  function patch(patchRules: Partial<EmployerFilterRules>) {
    const next = { ...rules, ...patchRules }
    onChange(next)
  }

  function addNameToken() {
    const token = normalizeEmployerNameToken(nameDraft)
    if (!token) return
    patch({ mode: "simple", employerNameTokenRules: appendUnique(rules.employerNameTokenRules, token) })
    setNameDraft("")
  }

  function addEmployerId() {
    const id = employerIdFrom(idDraft)
    if (!id) {
      setIdError("Ссылка или ID неверного формата")
      return
    }
    patch({ mode: "simple", employerIdRules: appendUnique(rules.employerIdRules, id) })
    setIdDraft("")
    setIdError("")
  }

  return (
    <div className="smp-employer-filter">
      {/* INTEGRATION CUTLINE:
          These ModePanel blocks are a local accordion substitute. In production,
          replace with the shared Accordion component while preserving the three
          modes: all/simple/advanced and the EmployerFilterRules snapshot shape. */}
      <ModePanel active={rules.mode === "all"} title="Рассматриваю все компании" onSelect={() => patch({ mode: "all" })}>
        <p className="smp-success">Нежелательные работодатели не заданы</p>
      </ModePanel>

      <ModePanel active={rules.mode === "simple"} title="Я хочу исключить парочку компаний" onSelect={() => patch({ mode: "simple" })}>
        <div className="smp-two-col">
          <div>
            <BadgeInput label="Ключевые слова" onAdd={addNameToken} onChange={setNameDraft} placeholder="например, Тинькофф" value={nameDraft} />
            <BadgeList items={rules.employerNameTokenRules} onRemove={(item) => patch({ employerNameTokenRules: removeNormalized(rules.employerNameTokenRules, item) })} />
          </div>
          <div>
            <BadgeInput error={idError} label="Ссылки на работодателей" onAdd={addEmployerId} onChange={(value) => { setIdDraft(value); setIdError("") }} placeholder="например, 7654321" value={idDraft} />
            <BadgeList items={rules.employerIdRules.map((id) => `id:${id}`)} onRemove={(label) => patch({ employerIdRules: rules.employerIdRules.filter((id) => `id:${id}` !== label) })} />
          </div>
        </div>
      </ModePanel>

      <ModePanel active={rules.mode === "advanced"} title="У меня сложные требования к фильтрации компаний" onSelect={() => patch({ mode: "advanced" })}>
        <FieldLabel htmlFor="employer-boolean-query">Точное условие для компаний</FieldLabel>
        <UiTextarea
          className="smp-query"
          id="employer-boolean-query"
          onBlur={onBlur}
          onChange={(event) => patch({ mode: "advanced", booleanQuery: event.target.value })}
          placeholder={'например, (банк OR *банк*) AND NOT "Тинькофф"'}
          value={rules.booleanQuery}
        />
        <BooleanPreview query={rules.booleanQuery} />
        {validationErrors.length ? validationErrors.map((error) => <p className="smp-error" key={error}>{error}</p>) : null}
      </ModePanel>
    </div>
  )
}

function BooleanPreview({ query }: { query: string }) {
  if (!query.trim()) return null
  return (
    <div className="smp-boolean-preview" aria-label="Предпросмотр расширенного правила">
      {booleanPreviewTokens(query).map((token, index) => (
        <span data-kind={token.kind} key={`${token.label}-${index}`}>
          {token.kind === "operator" ? normalizeOperator(token.label) : token.label.replace(/^"|"$/g, "")}
        </span>
      ))}
    </div>
  )
}
/* END STEP 04 */

function appendUnique(items: string[], value: string) {
  const normalized = value.trim()
  return normalized && !items.some((item) => item.toLowerCase() === normalized.toLowerCase()) ? [...items, normalized] : items
}

function removeNormalized(items: string[], value: string) {
  const normalized = value.trim().toLowerCase()
  return items.filter((item) => item.trim().toLowerCase() !== normalized)
}
