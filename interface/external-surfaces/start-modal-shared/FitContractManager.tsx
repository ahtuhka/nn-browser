import { useEffect, useState } from "react"
import { ProductDialog, ProductDialogContent, ProductDialogTitle } from "../../src/shared-ui/product-primitives/ProductDialog"
import type {
  FitContractCompilation,
  FitContractConfirmInput,
  FitContractRevision,
} from "../../../code/src/domain/fit-contract/FitContract"
import type { CandidateProfileSnapshot } from "./candidateProfileModel"
import { FitContractStep } from "./FitContractStep"
import "../start-modal-for-collect-plus-process/start-modal-for-collect-plus-process.css"

type FitContractDesktopApi = {
  compileFitContract(input: { candidateProfile: CandidateProfileSnapshot; aiConsentAccepted: true }): Promise<ApiResult<FitContractCompilation>>
  confirmFitContract(input: FitContractConfirmInput): Promise<ApiResult<FitContractRevision>>
  readLatestFitContract(): Promise<ApiResult<FitContractRevision | null>>
}
type ApiResult<T> = { ok: true; value: T } | { ok: false; error: { message: string } }

export function FitContractManager({
  candidateProfile,
  disabled = false,
  label = "Мои проверки",
}: {
  candidateProfile: CandidateProfileSnapshot
  disabled?: boolean
  label?: string
}) {
  const api = (globalThis as typeof globalThis & { nnDesktop?: Partial<FitContractDesktopApi> }).nnDesktop
  const available = Boolean(api?.compileFitContract && api.confirmFitContract && api.readLatestFitContract)
  const [open, setOpen] = useState(false)
  const [consent, setConsent] = useState(false)
  const [loading, setLoading] = useState(false)
  const [latest, setLatest] = useState<FitContractRevision | null>(null)
  useEffect(() => {
    if (!open || !available) return
    let current = true
    setLoading(true)
    void unwrap(api!.readLatestFitContract!()).then((contract) => {
      if (current) setLatest(contract)
    }).finally(() => {
      if (current) setLoading(false)
    })
    return () => { current = false }
  }, [api, available, open])

  if (!available) return null

  return (
    <>
      <button className="fit-contract-manager-trigger" disabled={disabled} onClick={() => setOpen(true)} type="button">{label}</button>
      <ProductDialog open={open} onOpenChange={setOpen}>
        <ProductDialogContent className="fit-contract-manager-dialog">
          <ProductDialogTitle>Что для вас важно в работе?</ProductDialogTitle>
          <label className="fit-contract-manager-consent">
            <input checked={consent} onChange={(event) => setConsent(event.target.checked)} type="checkbox" />
            <span>Разрешаю отправить профиль в DeepSeek, чтобы составить проверки.</span>
          </label>
          <FitContractStep
            aiConsentAccepted={consent}
            candidateProfile={candidateProfile}
            compile={(profile) => unwrap(api!.compileFitContract!({ candidateProfile: profile, aiConsentAccepted: true }))}
            confirm={(input) => unwrap(api!.confirmFitContract!(input))}
            deepSeekReady
            latest={latest}
            loading={loading}
            onConfirmed={setLatest}
            onUse={setLatest}
          />
        </ProductDialogContent>
      </ProductDialog>
    </>
  )
}

async function unwrap<T>(promise: Promise<ApiResult<T>>): Promise<T> {
  const result = await promise
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}
