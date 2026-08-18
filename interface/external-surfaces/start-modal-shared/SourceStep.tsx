import { type ChangeEvent, useRef } from "react"

import { MAX_SOURCE_FILE_SIZE_BYTES, SOURCE_FILE_ACCEPT } from "./startModalConstants"
import type { SessionPlanDraft, SourceImportDraft } from "./sourceInputModel"
import { PrimaryButton, SectionLead, TextButton } from "./startModalUi"

const maxSourceFileSizeMb = Math.round(MAX_SOURCE_FILE_SIZE_BYTES / 1024 / 1024)


/* START STEP 02: vacancy source */
export function SourceStep({
  choice,
  currentContextError,
  currentContextPlan,
  currentContextStatus,
  detailsOpen,
  draft,
  onChooseCurrent,
  onChooseUploaded,
  onClear,
  onFile,
  onRemap,
  onToggleDetails,
}: {
  choice: "current_context" | "uploaded_table" | null
  currentContextError: string | null
  currentContextPlan: SessionPlanDraft | null
  currentContextStatus: "idle" | "inspecting" | "ready" | "failed"
  detailsOpen: boolean
  draft: SourceImportDraft
  onChooseCurrent: () => void
  onChooseUploaded: () => void
  onClear: () => void
  onFile: (file: File) => void
  onRemap: (column: string) => void
  onToggleDetails: () => void
}) {
  const inputRef = useRef<HTMLInputElement | null>(null)

  function onChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file) return
    onFile(file)
    event.currentTarget.value = ""
  }

  function acceptFile(file: File | undefined) {
    if (file) onFile(file)
  }

  return (
    <div className="smp-step smp-step-wide">
      <SectionLead>
        <p>Если вы не готовили отдельный список, выберите открытую страницу вакансий. Это обычный путь запуска.</p>
      </SectionLead>

      <button className="smp-source-card" data-selected={choice === "current_context" && currentContextStatus === "ready"} disabled={currentContextStatus === "inspecting"} onClick={onChooseCurrent} type="button">
        <h3>Искать на открытой странице</h3>
        <p>NN прочитает открытую страницу с вакансиями: поиск или конкретную вакансию. Потом мы перейдем к вашим настройкам.</p>
        <strong>{currentContextStatus === "inspecting" ? "Проверяем открытую страницу..." : currentContextStatus === "failed" ? "Не удалось проверить страницу" : choice === "current_context" ? "Выбрано" : "Использовать открытую страницу"}</strong>
        {currentContextPlan ? <small>{currentContextSourceLabel(currentContextPlan)}</small> : null}
        {currentContextError ? <small className="smp-error">{currentContextError}</small> : null}
      </button>

      <section
        className="smp-source-upload"
        data-selected={choice === "uploaded_table"}
        onDragOver={(event) => {
          event.preventDefault()
          onChooseUploaded()
        }}
        onDrop={(event) => {
          event.preventDefault()
          onChooseUploaded()
          acceptFile(event.dataTransfer.files[0])
        }}
      >
        {/* INTEGRATION CUTLINE:
            Replace this upload surface with the project's shared file picker / Empty
            state component. Keep onFile(file), source parser, mapping, and normalized
            SessionPlanDraft output as the stable Start flow contract. */}
        <div className="smp-source-upload-copy">
          <h3>Уже есть таблица со ссылками?</h3>
          <p>Загрузите CSV, TXT или XLSX до {maxSourceFileSizeMb} МБ. NN проверит ссылки, уберет дубликаты и покажет, сколько вакансий готово к запуску.</p>
          <p className="smp-source-drop-hint">Файл можно выбрать кнопкой или перетащить в эту область.</p>
          <PrimaryButton
            onClick={() => {
              onChooseUploaded()
              inputRef.current?.click()
            }}
          >
            Выбрать файл
          </PrimaryButton>
          <input accept={SOURCE_FILE_ACCEPT} className="smp-sr-only" onChange={onChange} ref={inputRef} type="file" />
        </div>

        <SourceImportStatus detailsOpen={detailsOpen} draft={draft} onClear={onClear} onRemap={onRemap} onToggleDetails={onToggleDetails} selected={choice === "uploaded_table"} />
      </section>
    </div>
  )
}

function currentContextSourceLabel(plan: SessionPlanDraft) {
  if (plan.sourceResolutionBranch === "fallback_open_search_tabs") return "Найдена вкладка поиска."
  if (plan.sourceResolutionBranch === "fallback_open_vacancy_tabs") return "Найдена вкладка с вакансией."
  return "Открытая страница готова."
}

function SourceImportStatus({
  detailsOpen,
  draft,
  onClear,
  onRemap,
  onToggleDetails,
  selected,
}: {
  detailsOpen: boolean
  draft: SourceImportDraft
  onClear: () => void
  onRemap: (column: string) => void
  onToggleDetails: () => void
  selected: boolean
}) {
  const summary = draft.validationSummary
  const failedRows = draft.rows.filter((row) => row.status !== "valid").slice(0, 5)

  if (draft.status === "empty") {
    return <div className="smp-source-status">{selected ? "Выбран импорт таблицы. Файл еще не загружен." : "После выбора файла здесь появится результат проверки."}</div>
  }

  if (draft.status === "parsing") return <div className="smp-source-status">Читаем файл {draft.fileName}...</div>

  return (
    <div className="smp-source-status smp-source-status-ready">
      <div className="smp-source-file-row">
        <span>{draft.fileName}</span>
        <button aria-label="Удалить загруженный источник" onClick={onClear} type="button">
          ×
        </button>
      </div>

      {draft.status === "needs_mapping" ? (
        <label className="smp-mapping">
          <span>Где лежат ссылки?</span>
          <select value={draft.mapping.url ?? ""} onChange={(event) => onRemap(event.target.value)}>
            <option value="">Выберите колонку</option>
            {draft.detectedColumns.map((column) => (
              <option key={column} value={column}>
                {column}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {draft.error ? <p className="smp-error">{draft.error}</p> : null}
      <p>
        Готово к запуску: <strong>{summary.validEnabled}</strong>
      </p>
      <p className="smp-muted">
        Поиск: {summary.search}. Вакансии: {summary.vacancy}. Не попадут в запуск: {summary.invalid + summary.disabled + summary.duplicate}.
      </p>

      {failedRows.length ? (
        <>
          <TextButton onClick={onToggleDetails}>{detailsOpen ? "Скрыть детали" : "Показать детали"}</TextButton>
          {detailsOpen ? (
            <div className="smp-source-issues">
              {failedRows.map((row) => (
                <p key={row.rowNumber}>
                  #{row.rowNumber}: {row.issue}
                </p>
              ))}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
/* END STEP 02 */

