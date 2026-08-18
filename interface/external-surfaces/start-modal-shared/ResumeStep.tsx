import { ResumePolicySurface } from "./resumePolicySurface"
import type { ResumeCandidate, ResumePolicyMode, ResumePolicySnapshot } from "./resumePolicyModel"
import { PrimaryButton } from "./startModalUi"

export function ResumeStep<TMode extends ResumePolicyMode>({
  allowAbTest,
  emptyHint,
  onPolicy,
  onScan,
  policy,
  resumes,
  scanError,
  scanStatus,
  scanWarnings,
  singleResumeSuffix,
}: {
  allowAbTest: boolean
  emptyHint: string
  onPolicy: (policy: ResumePolicySnapshot<TMode> | null) => void
  onScan: () => void
  policy: ResumePolicySnapshot<TMode> | null
  resumes: ResumeCandidate[] | null
  scanError: string | null
  scanStatus: "idle" | "scanning" | "ready" | "failed"
  scanWarnings: string[]
  singleResumeSuffix: string
}) {
  if (!resumes) {
    return (
      <div className="smp-resume-empty">
        <PrimaryButton disabled={scanStatus === "scanning"} onClick={onScan}>
          {scanStatus === "scanning" ? "Сканируем..." : "Ознакомиться со списком моих резюме на сайте"}
        </PrimaryButton>
        {scanWarnings.map((warning) => <p className="smp-muted" key={warning}>{warning}</p>)}
        {scanError ? <p className="smp-error">{scanError}</p> : <p className="smp-muted">{emptyHint}</p>}
      </div>
    )
  }

  if (resumes.length === 0) {
    return (
      <div className="smp-resume-empty">
        <p className="smp-error">Резюме не найдены. Проверьте профиль и повторите сканирование.</p>
        <PrimaryButton onClick={onScan}>Повторить сканирование</PrimaryButton>
      </div>
    )
  }

  if (resumes.length === 1) {
    return (
      <div className="smp-resume-empty">
        <p>Мы обнаружили одно резюме - {resumes[0].title}{singleResumeSuffix}</p>
        {scanWarnings.map((warning) => <p className="smp-muted" key={warning}>{warning}</p>)}
      </div>
    )
  }

  return (
    <>
      {scanWarnings.map((warning) => <p className="smp-muted" key={warning}>{warning}</p>)}
      {policy ? (
        <ResumePolicySurface
          allowAbTest={allowAbTest}
          onChange={(next) => onPolicy(next as ResumePolicySnapshot<TMode>)}
          policy={policy}
          resumes={resumes}
        />
      ) : null}
    </>
  )
}
