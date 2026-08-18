import type { ReactNode } from "react"

import { Badge } from "../ui/badge"
import { Button } from "../ui/button"
import { ScrollArea } from "../ui/scroll-area"

import type { CopyState, ResultRow } from "./results-table.types"
import { comments, displayExperience, needsManual, responseFact, responseTone, routeClass, routeLabel } from "./results-display"
import { Icon } from "./results-icons"
import { keep, val } from "./results-table.schema"

function EntityLink({ href, className, label, children }: { href: string; className: string; label: string; children: ReactNode }) {
  if (!href) return <span className={className}>{children}</span>
  return (
    <a className={className} href={href} target="_blank" rel="noreferrer" aria-label={label}>
      <span>{children}</span>
      <Icon name="external" size={14} />
    </a>
  )
}

export function VacancyCell({ row }: { row: ResultRow }) {
  return (
    <div className="results-vacancy-cell">
      <div className="results-identity">
        <EntityLink href={val(row, "vacancy_url")} className="results-title-link" label={`Открыть вакансию: ${val(row, "vacancy_title")}`}>
          {val(row, "vacancy_title")}
        </EntityLink>
        {val(row, "employer_name") ? (
          <EntityLink href={val(row, "employer_url")} className="results-company-link" label={`Открыть работодателя: ${val(row, "employer_name")}`}>
            {val(row, "employer_name")}
          </EntityLink>
        ) : null}
      </div>
      <div className="results-facts">
        {keep([val(row, "salary"), val(row, "payment_frequency")]).length ? <strong>{keep([val(row, "salary"), val(row, "payment_frequency")]).join(", ")}</strong> : null}
        {keep([val(row, "work_format"), val(row, "schedule"), val(row, "working_hours"), val(row, "employment")]).length ? <span className="results-conditions">{keep([val(row, "work_format"), val(row, "schedule"), val(row, "working_hours"), val(row, "employment")]).join(" · ")}</span> : null}
        {val(row, "location") ? <span className="results-location">{val(row, "location")}</span> : null}
      </div>
    </div>
  )
}

export function WorkCell({ row }: { row: ResultRow }) {
  return (
    <div className="results-work-cell">
      <div className="results-experience">Опыт: {displayExperience(val(row, "experience"))}</div>
      <ScrollArea className="results-description" tabIndex={0}>
        {val(row, "vacancy_description")}
      </ScrollArea>
    </div>
  )
}

export function ResponseCell({
  row,
  copyState,
  onAddUnwantedEmployerRule,
  onAddUnwantedKeywordRule,
  onCopy,
  onHide,
}: {
  row: ResultRow
  copyState: CopyState
  onAddUnwantedEmployerRule?: (rule: string) => void
  onAddUnwantedKeywordRule?: (rule: string) => void
  onCopy: (letter: string) => void
  onHide: () => void
}) {
  const manual = needsManual(row)
  const status = val(row, "response_status")
  const letter = val(row, "cover_letter_text")
  const copyTitle = copyState === "copied" ? "Письмо скопировано" : copyState === "failed" ? "Не удалось скопировать письмо" : "Скопировать письмо"
  const employerRule = val(row, "employer_url") || val(row, "employer_name")
  const keywordRule = val(row, "vacancy_title")
  const copyButton = letter ? (
    <Button variant={manual ? "outline" : "ghost"} size={manual ? "sm" : "icon"} className={`results-copy-button ${manual ? "results-copy-button-manual" : "results-copy-button-compact"} ${copyState === "copied" ? "results-copy-button-copied" : ""} ${copyState === "failed" ? "results-copy-button-failed" : ""}`} aria-label={copyTitle} title={copyTitle} onClick={() => onCopy(letter)}>
      {copyState === "copied" ? <Icon name="check" size={14} /> : copyState === "failed" ? <Icon name="alert" size={14} /> : <Icon name="copy" size={14} />}
      {manual ? <span>{copyState === "copied" ? "Скопировано" : copyState === "failed" ? "Не скопировано" : "Письмо"}</span> : null}
    </Button>
  ) : null

  return (
    <div className="results-response-cell">
      <div className={`results-response-top ${manual ? "results-response-top-manual" : ""}`}>
        <div className={`results-response-summary results-response-summary-${responseTone(row)}`}>
          {!manual && (status === "sent" || status === "already_applied") ? <Icon name="check" size={15} /> : null}
          {status === "pending" ? <Icon name="clock" size={15} /> : null}
          {status === "error" || status === "blocker" || manual ? <Icon name="alert" size={15} /> : null}
          <strong>{responseFact(row)}</strong>
        </div>
        {manual ? null : copyButton}
      </div>
      <div className="results-response-meta-row">
        <div className="results-response-route">
          <Badge variant="outline" className={routeClass(val(row, "route"))}>
            {routeLabel(val(row, "route"))}
          </Badge>
        </div>
        {manual ? copyButton : null}
      </div>
      <div className="results-comment">
        {comments(row).map((part) => (
          <span key={part}>{part}</span>
        ))}
      </div>
      <div className="results-row-actions" aria-label="Действия со строкой">
        <Button variant="ghost" size="sm" className="results-row-action" onClick={onHide}>
          Скрыть строку
        </Button>
        {onAddUnwantedEmployerRule && employerRule ? (
          <Button variant="ghost" size="sm" className="results-row-action" onClick={() => onAddUnwantedEmployerRule(employerRule)}>
            Исключить работодателя
          </Button>
        ) : null}
        {onAddUnwantedKeywordRule && keywordRule ? (
          <Button variant="ghost" size="sm" className="results-row-action" onClick={() => onAddUnwantedKeywordRule(keywordRule)}>
            Исключить фразу
          </Button>
        ) : null}
      </div>
    </div>
  )
}
