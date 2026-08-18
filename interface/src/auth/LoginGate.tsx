import { Eye, EyeOff, ShieldCheck } from "lucide-react"
import { useId, useState, type FormEvent } from "react"

import { LOGIN_LABELS } from "../model/productVocabulary"
import { ProductButton } from "../shared-ui/product-primitives"
import { usePrefersReducedMotion, useSpriteFrame } from "../cockpit/CockpitPrimitives"
import "./login-gate.css"

type LoginErrors = { email?: string; password?: string }

function loginAssetUrl(path: string): string {
  const normalized = path.replace(/^\/+/, "")
  const runtime = (globalThis as typeof globalThis & { chrome?: { runtime?: { getURL?: (path: string) => string } } }).chrome?.runtime
  return runtime?.getURL ? runtime.getURL(normalized) : `/${normalized}`
}

const loginMascot = {
  static: loginAssetUrl("assets/mascot/static/greeting%20-%20hello%20state.png"),
  sprite: loginAssetUrl("assets/mascot/sprite/greeting%20-%20hello%20state.png"),
}

function LoginMascot() {
  const reducedMotion = usePrefersReducedMotion()
  const frame = useSpriteFrame(!reducedMotion)
  const position = `${((frame % 8) * 100) / 7}% ${(Math.floor(frame / 8) * 100) / 7}%`

  return <span
    className="login-gate-mascot"
    data-static={reducedMotion || undefined}
    style={{
      "--login-mascot-position": position,
      "--login-mascot-sprite": `url("${loginMascot.sprite}")`,
      "--login-mascot-static": `url("${loginMascot.static}")`,
    } as React.CSSProperties}
  />
}

export function LoginGate({ onSuccess }: { onSuccess: () => void }) {
  const emailId = useId()
  const passwordId = useId()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [errors, setErrors] = useState<LoginErrors>({})

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const nextErrors = validateLoginForm(email, password)
    setErrors(nextErrors)
    if (nextErrors.email || nextErrors.password) return
    setPassword("")
    onSuccess()
  }

  return (
    <main className="login-gate" data-testid="panel_login_gate">
      <section className="login-gate-card" aria-labelledby="login-gate-title">
        <div className="login-gate-form-pane">
          <div className="login-gate-brand" aria-label="NN Browser">
            <img alt="" src={loginAssetUrl("assets/branding/nn_logo_48.png")} />
            <span>NN Browser</span>
          </div>
          <form className="login-gate-form" noValidate onSubmit={submit}>
            <header>
              <h1 id="login-gate-title">{LOGIN_LABELS.title}</h1>
              <p>{LOGIN_LABELS.subtitle}</p>
            </header>

            <label htmlFor={emailId}>{LOGIN_LABELS.emailLabel}</label>
            <input
              id={emailId}
              aria-describedby={errors.email ? `${emailId}-error` : undefined}
              aria-invalid={Boolean(errors.email)}
              autoComplete="email"
              autoFocus
              inputMode="email"
              maxLength={254}
              placeholder={LOGIN_LABELS.emailPlaceholder}
              type="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value)
                if (errors.email) setErrors((current) => ({ ...current, email: undefined }))
              }}
            />
            {errors.email ? <p className="login-gate-error" id={`${emailId}-error`} role="alert">{errors.email}</p> : null}

            <label htmlFor={passwordId}>{LOGIN_LABELS.passwordLabel}</label>
            <div className="login-gate-password" data-invalid={Boolean(errors.password) || undefined}>
              <input
                id={passwordId}
                aria-describedby={errors.password ? `${passwordId}-error` : undefined}
                aria-invalid={Boolean(errors.password)}
                autoComplete="current-password"
                maxLength={1024}
                type={passwordVisible ? "text" : "password"}
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value)
                  if (errors.password) setErrors((current) => ({ ...current, password: undefined }))
                }}
              />
              <button
                aria-label={passwordVisible ? LOGIN_LABELS.hidePassword : LOGIN_LABELS.showPassword}
                aria-pressed={passwordVisible}
                type="button"
                onClick={() => setPasswordVisible((visible) => !visible)}
              >
                {passwordVisible ? <EyeOff aria-hidden="true" size={16} /> : <Eye aria-hidden="true" size={16} />}
              </button>
            </div>
            {errors.password ? <p className="login-gate-error" id={`${passwordId}-error`} role="alert">{errors.password}</p> : null}

            <ProductButton className="login-gate-submit" type="submit">{LOGIN_LABELS.submit}</ProductButton>
          </form>
          <p className="login-gate-note"><ShieldCheck aria-hidden="true" size={16} />{LOGIN_LABELS.note}</p>
        </div>

        <div className="login-gate-art" aria-hidden="true">
          <LoginMascot />
          <div><strong>Ваш поиск — под контролем</strong><span>Рабочие аккаунты и данные остаются раздельными.</span></div>
        </div>
      </section>
    </main>
  )
}

export function validateLoginForm(email: string, password: string): LoginErrors {
  const normalizedEmail = email.trim()
  const errors: LoginErrors = {}
  if (!normalizedEmail) errors.email = LOGIN_LABELS.emailEmpty
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/u.test(normalizedEmail)) errors.email = LOGIN_LABELS.emailMalformed
  if (!password) errors.password = LOGIN_LABELS.passwordEmpty
  return errors
}
