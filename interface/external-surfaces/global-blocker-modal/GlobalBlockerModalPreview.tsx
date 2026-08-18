import { useMemo, useState } from "react"

import { GlobalBlockerDialog } from "./GlobalBlockerDialog"
import {
  BLOCKERS,
  type BlockerVerifierState,
  type GlobalBlockerCode,
  createRuntimeBlockerProjection,
} from "./GlobalBlockerDialogModel"

export function GlobalBlockerModalPreview() {
  const [code, setCode] = useState<GlobalBlockerCode>("hh_captcha")
  const [at, setAt] = useState(() => new Date().toISOString())
  const [open, setOpen] = useState(true)
  const [verifier, setVerifier] = useState<BlockerVerifierState>({ status: "idle" })
  const projection = useMemo(() => createRuntimeBlockerProjection(code, { occurredAtIso: at }), [at, code])
  const diagnosticRail = (
    <>
      {/* DEBUG-ONLY BLOCKER RAIL START
          Delete this whole nav before production integration. It only switches
          preview state (`code`, `at`, `open`, `verifier`) and
          GlobalBlockerDialog does not depend on it. Deleting this block is safe
          as long as production passes `projection`, `verifierState`, and the two
          runtime callbacks from the real blocker store. */}
      <nav className="gbm-rail" aria-label="Ситуации">{BLOCKERS.map((item) => <button data-active={item.code === code} key={item.code} onClick={() => choose(item.code)} type="button">{item.label}</button>)}</nav>
      {/* DEBUG-ONLY BLOCKER RAIL END */}
    </>
  )

  function choose(next: GlobalBlockerCode) {
    setCode(next)
    setAt(new Date().toISOString())
    setOpen(true)
    setVerifier({ status: "idle" })
  }

  function verify() {
    setVerifier({ status: "checking" })
    window.setTimeout(() => setVerifier({ status: "still_blocked" }), 650)
  }

  return (
    <main className="gbm-root">
      <div className="gbm-shell" aria-hidden="true">
        <span>NN cockpit</span>
        <b>Работа припаркована</b>
      </div>
      <GlobalBlockerDialog
        open={open}
        projection={projection}
        previewDiagnostics={open ? diagnosticRail : null}
        verifierState={verifier}
        onLeaveParked={() => {
          setOpen(false)
          setVerifier({ status: "idle", message: "Оставили остановленным. Можно вернуться позже." })
        }}
        onVerifyResolution={verify}
      />
      {open ? null : diagnosticRail}
    </main>
  )
}
