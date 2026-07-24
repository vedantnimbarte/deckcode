import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Icon } from '../deck/icons.tsx'
import { applyUi, getUiPref } from '../deck/ui-theme.ts'
import {
  EMAIL_RE, checkCode, currentAccount, generateBackupCodes, getPending, passwordProblem,
  passwordStrength, register, requestReset, resendCode, resetPassword, signIn, signInWithProvider,
  updateAccount,
} from './session.ts'

export type Screen =
  | 'login' | 'register' | 'forgot' | 'reset' | 'verify-email' | 'otp' | 'onboarding'
  | 'two-factor' | 'backup-codes' | 'locked' | 'expired' | 'signed-out' | 'not-found'

const SCREENS: Screen[] = [
  'login', 'register', 'forgot', 'reset', 'verify-email', 'otp', 'onboarding',
  'two-factor', 'backup-codes', 'locked', 'expired', 'signed-out', 'not-found',
]

export const normalizeScreen = (v: string | null): Screen =>
  (SCREENS as string[]).includes(v || '') ? (v as Screen) : 'not-found'

// "Skip for now" marks onboarding done so the gate stops bouncing back to it. It can no longer
// also set `verified: true` — the server owns that flag and only email-code verification moves
// it, so a client claiming to be verified is simply ignored. App.tsx's gate was relaxed to match:
// an unverified account reaches the app, it just keeps being nudged to confirm its address.
const enterApp = async () => {
  if (currentAccount()) await updateAccount({ onboarded: true })
  location.assign('?view=dashboard')
}

// ---------- shared chrome ----------

// The card is a slide: hairline frame, mono eyebrow, corner slide number — the same
// vocabulary as a rendered deck, so signing in feels like it happens inside the product.
function Frame({ eyebrow, step, title, lede, children, foot, no }: {
  eyebrow: string
  step?: [number, number]
  title: string
  lede?: ReactNode
  children?: ReactNode
  foot?: ReactNode
  no: string
}) {
  return (
    <>
      <section className="auth-frame">
        <div className="auth-frame-top">
          <p className="auth-eyebrow">{eyebrow}</p>
          {step && (
            <div className="auth-steps" role="img" aria-label={`Step ${step[0]} of ${step[1]}`}>
              {Array.from({ length: step[1] }, (_, i) => (
                <span key={i} className={`auth-step${i < step[0] ? ' on' : ''}`} />
              ))}
            </div>
          )}
        </div>
        <h1 className="auth-title">{title}</h1>
        {lede && <p className="auth-lede">{lede}</p>}
        {children}
        <span className="auth-no" aria-hidden="true">{no}</span>
      </section>
      {foot && <p className="auth-foot">{foot}</p>}
    </>
  )
}

// The signature: a deck's frontmatter block. Keys are mono and lowercase, values are the
// inputs, and the whole stack sits between two `---` rules exactly as it would in deck.md.
const Fields = ({ children }: { children: ReactNode }) => (
  <div className="fm">
    <span className="fm-rule" aria-hidden="true">---</span>
    <div className="fm-rows">{children}</div>
    <span className="fm-rule" aria-hidden="true">---</span>
  </div>
)

function Field({ name, hint, children }: { name: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="fm-row">
      <span className="fm-key">{name}:</span>
      <span className="fm-val">
        {children}
        {hint && <span className="fm-hint">{hint}</span>}
      </span>
    </label>
  )
}

const Alert = ({ children }: { children: ReactNode }) =>
  children ? <p className="auth-alert" role="alert"><Icon name="alert" /><span>{children}</span></p> : null

// No mail server exists in this build. Say so plainly rather than pretending mail was sent.
const Relay = ({ children }: { children: ReactNode }) => (
  <p className="auth-relay"><span className="auth-relay-tag">no mail server</span>{children}</p>
)

function Submit({ pending, children }: { pending: boolean; children: ReactNode }) {
  return (
    <button className="auth-submit" type="submit" disabled={pending}>
      {pending ? 'Working…' : children}
    </button>
  )
}

function Social({ onPick, disabled }: { onPick: (p: 'google' | 'github') => void; disabled: boolean }) {
  return (
    <>
      <p className="auth-or"><span>or</span></p>
      <div className="auth-social">
        <button type="button" className="auth-oauth" onClick={() => onPick('google')} disabled={disabled}>
          <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path fill="#4285F4" d="M21.6 12.2c0-.7-.1-1.3-.2-1.9H12v3.7h5.4a4.6 4.6 0 01-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3z" /><path fill="#34A853" d="M12 22c2.7 0 5-.9 6.6-2.5l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.2H3.1v2.6A10 10 0 0012 22z" /><path fill="#FBBC05" d="M6.4 13.8a6 6 0 010-3.6V7.6H3.1a10 10 0 000 8.8l3.3-2.6z" /><path fill="#EA4335" d="M12 5.8c1.5 0 2.8.5 3.8 1.5l2.8-2.8A10 10 0 003.1 7.6l3.3 2.6C7.2 7.6 9.4 5.8 12 5.8z" /></svg>
          <span>Google</span>
        </button>
        <button type="button" className="auth-oauth" onClick={() => onPick('github')} disabled={disabled}>
          <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 00-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.5-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1.1 2.9.8.1-.6.3-1.1.6-1.3-2.2-.3-4.6-1.1-4.6-5 0-1.1.4-2 1-2.7-.1-.3-.4-1.3.1-2.7 0 0 .8-.3 2.7 1a9.4 9.4 0 015 0c1.9-1.3 2.7-1 2.7-1 .5 1.4.2 2.4.1 2.7.6.7 1 1.6 1 2.7 0 3.9-2.4 4.7-4.6 5 .3.3.7 1 .7 2v2.9c0 .3.2.6.7.5A10 10 0 0012 2z" /></svg>
          <span>GitHub</span>
        </button>
      </div>
    </>
  )
}

// Shared submit wrapper: swallows the event, shows one error, holds the pending flag.
function useSubmit() {
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const run = (fn: () => Promise<void>) => async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setPending(true)
    try { await fn() } catch (err) { setError(err instanceof Error ? err.message : 'Something went wrong.') }
    finally { setPending(false) }
  }
  return { error, setError, pending, run }
}

// ---------- screens ----------

function Login({ go }: Nav) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const { error, setError, pending, run } = useSubmit()

  const submit = run(async () => {
    if (!EMAIL_RE.test(email)) throw new Error('Enter a valid email address.')
    const account = await signIn(email, password)
    if (!account.verified) return go('verify-email')
    if (!account.onboarded) return go('onboarding')
    enterApp()
  })

  return (
    <Frame
      eyebrow="Sign in"
      title="Welcome back"
      lede="Your decks, docs, sheets, dashboards and boards are where you left them."
      no="01"
      foot={<>New to DeckCode? <button className="auth-link" onClick={() => go('register')}>Create an account</button></>}
    >
      <form onSubmit={submit} noValidate>
        <Fields>
          <Field name="email">
            <input className="fm-input" type="email" autoComplete="email" placeholder="you@company.com"
              value={email} onChange={(e) => { setEmail(e.target.value); setError('') }} autoFocus required />
          </Field>
          <Field name="password">
            <span className="fm-with-btn">
              <input className="fm-input" type={show ? 'text' : 'password'} autoComplete="current-password" placeholder="••••••••"
                value={password} onChange={(e) => { setPassword(e.target.value); setError('') }} required />
              <button type="button" className="fm-reveal" onClick={() => setShow(!show)} aria-pressed={show}>
                {show ? 'hide' : 'show'}
              </button>
            </span>
          </Field>
        </Fields>
        <Alert>{error}</Alert>
        <div className="auth-row">
          <label className="auth-check">
            <input type="checkbox" defaultChecked /> <span>Keep me signed in</span>
          </label>
          <button type="button" className="auth-link" onClick={() => go('forgot')}>Forgot password?</button>
        </div>
        <Submit pending={pending}>Sign in</Submit>
        <Social disabled={pending} onPick={async (p) => { const a = await signInWithProvider(p); a.onboarded ? enterApp() : go('onboarding') }} />
      </form>
    </Frame>
  )
}

function Register({ go }: Nav) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const { error, setError, pending, run } = useSubmit()
  const strength = passwordStrength(password)

  const submit = run(async () => {
    if (name.trim().length < 2) throw new Error('Enter your name.')
    if (!EMAIL_RE.test(email)) throw new Error('Enter a valid email address.')
    const problem = passwordProblem(password)
    if (problem) throw new Error(problem)
    await register(name, email, password)
    go('verify-email')
  })

  return (
    <Frame
      eyebrow="Step 1 of 3"
      step={[1, 3]}
      title="Create your account"
      lede="One workspace for decks, docs, sheets, dashboards and boards — all written like code."
      no="02"
      foot={<>Already have an account? <button className="auth-link" onClick={() => go('login')}>Sign in</button></>}
    >
      <form onSubmit={submit} noValidate>
        <Fields>
          <Field name="name">
            <input className="fm-input" autoComplete="name" placeholder="Ada Lovelace"
              value={name} onChange={(e) => { setName(e.target.value); setError('') }} autoFocus required />
          </Field>
          <Field name="email">
            <input className="fm-input" type="email" autoComplete="email" placeholder="you@company.com"
              value={email} onChange={(e) => { setEmail(e.target.value); setError('') }} required />
          </Field>
          <Field name="password" hint={
            password ? (
              <span className="pw">
                <span className={`pw-bar s${strength}`}><i /><i /><i /></span>
                <span className="pw-note">{['Too short', 'Weak', 'Good', 'Strong'][strength]}</span>
              </span>
            ) : 'At least 8 characters, with a number.'
          }>
            <span className="fm-with-btn">
              <input className="fm-input" type={show ? 'text' : 'password'} autoComplete="new-password" placeholder="••••••••"
                value={password} onChange={(e) => { setPassword(e.target.value); setError('') }} required />
              <button type="button" className="fm-reveal" onClick={() => setShow(!show)} aria-pressed={show}>
                {show ? 'hide' : 'show'}
              </button>
            </span>
          </Field>
        </Fields>
        <Alert>{error}</Alert>
        <p className="auth-fine">By creating an account you agree to the terms and privacy policy.</p>
        <Submit pending={pending}>Create account</Submit>
        <Social disabled={pending} onPick={async (p) => { await signInWithProvider(p); go('onboarding') }} />
      </form>
    </Frame>
  )
}

function VerifyEmail({ go }: Nav) {
  const account = currentAccount()
  const [pending, setPending] = useState(getPending())
  const [sent, setSent] = useState(false)

  const verify = async () => {
    await updateAccount({ verified: true })
    go('onboarding')
  }
  const resend = async () => {
    if (!account) return
    setPending(await resendCode(account.email, 'verify'))
    setSent(true)
    setTimeout(() => setSent(false), 2400)
  }

  return (
    <Frame
      eyebrow="Step 2 of 3"
      step={[2, 3]}
      title="Verify your email"
      lede={<>We sent a verification link to <strong>{account?.email || 'your inbox'}</strong>. Open it to activate your account.</>}
      no="03"
      foot={<>Wrong address? <button className="auth-link" onClick={() => go('register')}>Use a different email</button></>}
    >
      <Relay>
        This build has no mail server, so nothing was actually sent.
        <button className="auth-link" onClick={verify}>Open the verification link</button>
      </Relay>
      <div className="auth-stack">
        <button className="auth-submit" onClick={verify}>I've verified my email</button>
        <button className="auth-ghost" onClick={() => go('otp')}>Enter a code instead</button>
      </div>
      <p className="auth-foot-in">
        {sent ? <span className="auth-ok"><Icon name="check" /> New link sent</span>
          : <>Didn't get it? <button className="auth-link" onClick={resend}>Resend link</button></>}
        {pending && <span className="auth-code-peek">code: {pending.otp}</span>}
      </p>
    </Frame>
  )
}

// Six mono cells sized like code — paste a whole code into the first and it fills the row.
function Otp({ go }: Nav) {
  const [digits, setDigits] = useState<string[]>(Array(6).fill(''))
  const refs = useRef<(HTMLInputElement | null)[]>([])
  const { error, setError, pending, run } = useSubmit()
  const relay = getPending()
  const account = currentAccount()
  const code = digits.join('')

  const put = (i: number, value: string) => {
    const chars = value.replace(/\D/g, '').split('')
    if (!chars.length) return setDigits((d) => d.map((c, n) => (n === i ? '' : c)))
    setError('')
    setDigits((d) => {
      const next = [...d]
      chars.forEach((c, n) => { if (i + n < 6) next[i + n] = c })
      return next
    })
    refs.current[Math.min(i + chars.length, 5)]?.focus()
  }

  const submit = run(async () => {
    if (code.length < 6) throw new Error('Enter all six digits.')
    if (!(await checkCode(code))) throw new Error("That code doesn't match. Check it and try again.")
    if (relay?.purpose === 'reset') return go('reset')
    await updateAccount({ verified: true })
    go(currentAccount()?.onboarded ? 'login' : 'onboarding')
  })

  return (
    <Frame
      eyebrow="One-time code"
      title="Enter your code"
      lede={<>Six digits, sent to <strong>{relay?.email || account?.email || 'your inbox'}</strong>. It expires in 10 minutes.</>}
      no="04"
      foot={<button className="auth-link" onClick={() => go('login')}>Back to sign in</button>}
    >
      <form onSubmit={submit} noValidate>
        <div className="otp" onPaste={(e) => { e.preventDefault(); put(0, e.clipboardData.getData('text')) }}>
          {digits.map((d, i) => (
            <input
              key={i}
              ref={(el) => { refs.current[i] = el }}
              className="otp-cell"
              inputMode="numeric"
              autoComplete={i === 0 ? 'one-time-code' : 'off'}
              maxLength={6}
              aria-label={`Digit ${i + 1}`}
              value={d}
              autoFocus={i === 0}
              onChange={(e) => put(i, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Backspace' && !digits[i] && i > 0) refs.current[i - 1]?.focus()
                if (e.key === 'ArrowLeft' && i > 0) refs.current[i - 1]?.focus()
                if (e.key === 'ArrowRight' && i < 5) refs.current[i + 1]?.focus()
              }}
            />
          ))}
        </div>
        <Alert>{error}</Alert>
        {relay && <Relay>Your code is <strong className="auth-code">{relay.otp}</strong>.</Relay>}
        <Submit pending={pending}>Verify</Submit>
        <p className="auth-foot-in">
          Didn't get a code? <button type="button" className="auth-link"
            onClick={() => relay && resendCode(relay.email, relay.purpose).then(() => location.reload())}>Send another</button>
        </p>
      </form>
    </Frame>
  )
}

function Forgot({ go }: Nav) {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const { error, setError, pending, run } = useSubmit()

  const submit = run(async () => {
    if (!EMAIL_RE.test(email)) throw new Error('Enter a valid email address.')
    await requestReset(email)
    setSent(true)
  })

  if (sent) {
    const relay = getPending()
    return (
      <Frame
        eyebrow="Password reset"
        title="Check your email"
        lede={<>If <strong>{email}</strong> has an account, a reset link is on its way. The link works once and expires in an hour.</>}
        no="05"
        foot={<button className="auth-link" onClick={() => go('login')}>Back to sign in</button>}
      >
        <Relay>
          Nothing was sent.{' '}
          {relay
            ? <button className="auth-link" onClick={() => go('reset')}>Open the reset link</button>
            : 'No account uses that email, so no link was issued.'}
        </Relay>
        <button className="auth-ghost block" onClick={() => setSent(false)}>Use a different email</button>
      </Frame>
    )
  }

  return (
    <Frame
      eyebrow="Password reset"
      title="Reset your password"
      lede="Enter the email on your account and we'll send a link to set a new password."
      no="05"
      foot={<>Remembered it? <button className="auth-link" onClick={() => go('login')}>Sign in</button></>}
    >
      <form onSubmit={submit} noValidate>
        <Fields>
          <Field name="email">
            <input className="fm-input" type="email" autoComplete="email" placeholder="you@company.com"
              value={email} onChange={(e) => { setEmail(e.target.value); setError('') }} autoFocus required />
          </Field>
        </Fields>
        <Alert>{error}</Alert>
        <Submit pending={pending}>Send reset link</Submit>
      </form>
    </Frame>
  )
}

function Reset({ go }: Nav) {
  const relay = getPending()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [show, setShow] = useState(false)
  const [done, setDone] = useState(false)
  const { error, setError, pending, run } = useSubmit()
  const strength = passwordStrength(password)

  const submit = run(async () => {
    const problem = passwordProblem(password)
    if (problem) throw new Error(problem)
    if (password !== confirm) throw new Error("Both passwords need to match.")
    await resetPassword(relay?.email || '', password)
    setDone(true)
  })

  if (!relay) return <Expired go={go} />

  if (done) {
    return (
      <Frame eyebrow="Password reset" title="Password saved" lede="Your new password is active. Sign in to get back to work." no="06">
        <button className="auth-submit block" onClick={() => go('login')}>Sign in</button>
      </Frame>
    )
  }

  return (
    <Frame
      eyebrow="Password reset"
      title="Set a new password"
      lede={<>Choose a new password for <strong>{relay.email}</strong>.</>}
      no="06"
      foot={<button className="auth-link" onClick={() => go('login')}>Back to sign in</button>}
    >
      <form onSubmit={submit} noValidate>
        <Fields>
          <Field name="password" hint={
            password ? (
              <span className="pw">
                <span className={`pw-bar s${strength}`}><i /><i /><i /></span>
                <span className="pw-note">{['Too short', 'Weak', 'Good', 'Strong'][strength]}</span>
              </span>
            ) : 'At least 8 characters, with a number.'
          }>
            <span className="fm-with-btn">
              <input className="fm-input" type={show ? 'text' : 'password'} autoComplete="new-password" placeholder="••••••••"
                value={password} onChange={(e) => { setPassword(e.target.value); setError('') }} autoFocus required />
              <button type="button" className="fm-reveal" onClick={() => setShow(!show)} aria-pressed={show}>{show ? 'hide' : 'show'}</button>
            </span>
          </Field>
          <Field name="confirm">
            <input className="fm-input" type={show ? 'text' : 'password'} autoComplete="new-password" placeholder="••••••••"
              value={confirm} onChange={(e) => { setConfirm(e.target.value); setError('') }} required />
          </Field>
        </Fields>
        <Alert>{error}</Alert>
        <Submit pending={pending}>Save new password</Submit>
      </form>
    </Frame>
  )
}

const ROLES = ['Engineer', 'Engineering lead', 'Founder', 'Product', 'Design', 'Developer advocate', 'Something else']

function Onboarding({ go }: Nav) {
  const account = currentAccount()
  const [name, setName] = useState(account?.name || '')
  const [role, setRole] = useState(ROLES[0])
  const { error, setError, pending, run } = useSubmit()

  const submit = run(async () => {
    if (name.trim().length < 2) throw new Error('Enter your name.')
    await updateAccount({ name: name.trim(), role, onboarded: true, verified: true })
    localStorage.setItem('dc:name', name.trim())
    enterApp()
  })

  return (
    <Frame
      eyebrow="Step 3 of 3"
      step={[3, 3]}
      title="Tell us what you build"
      lede="This shapes the starter decks and templates in your library. You can change it in Settings."
      no="07"
      foot={<button className="auth-link" onClick={enterApp}>Skip for now</button>}
    >
      <form onSubmit={submit} noValidate>
        <Fields>
          <Field name="name">
            <input className="fm-input" value={name} onChange={(e) => { setName(e.target.value); setError('') }} autoFocus required />
          </Field>
          <Field name="role">
            <select className="fm-input" value={role} onChange={(e) => setRole(e.target.value)}>
              {ROLES.map((r) => <option key={r}>{r}</option>)}
            </select>
          </Field>
        </Fields>
        <Alert>{error}</Alert>
        <div className="auth-stack">
          <Submit pending={pending}>Open my workspace</Submit>
          <button type="button" className="auth-ghost" onClick={() => go('two-factor')}>Set up two-factor first</button>
        </div>
      </form>
    </Frame>
  )
}

// Deterministic block pattern from the secret. Not a scannable QR — a placeholder that
// looks like one, labelled as such, with the real secret printed for manual entry.
function QrBlock({ secret }: { secret: string }) {
  const cells = useMemo(() => {
    let h = 2166136261
    return Array.from({ length: 169 }, (_, i) => {
      h ^= secret.charCodeAt(i % secret.length)
      h = Math.imul(h, 16777619)
      return ((h >>> 7) & 1) === 1
    })
  }, [secret])
  return (
    <div className="qr" role="img" aria-label="Placeholder authenticator QR code">
      {cells.map((on, i) => <span key={i} className={on ? 'on' : ''} />)}
    </div>
  )
}

function TwoFactor({ go }: Nav) {
  // ponytail: a display-only secret derived from the address — there is no TOTP enrolment or
  // verification server-side yet, so this screen demonstrates the flow rather than enforcing it.
  // Real 2FA needs the server to issue the secret and check the code; the account already carries
  // a twoFactor flag for it to hang off.
  const secret = useMemo(
    () => (currentAccount()?.email.replace(/\W/g, '') || 'deckcode').toUpperCase().padEnd(16, 'X').slice(0, 16),
    [],
  )
  const [code, setCode] = useState('')
  const { error, setError, pending, run } = useSubmit()

  const submit = run(async () => {
    if (!/^\d{6}$/.test(code)) throw new Error('Enter the six-digit code from your authenticator app.')
    await generateBackupCodes()
    go('backup-codes')
  })

  return (
    <Frame
      eyebrow="Security"
      title="Add two-factor authentication"
      lede="Scan the code with an authenticator app, then enter the six digits it shows."
      no="08"
      foot={<button className="auth-link" onClick={enterApp}>Do this later</button>}
    >
      <div className="tfa">
        <QrBlock secret={secret} />
        <div className="tfa-manual">
          <p className="tfa-manual-label">Can't scan? Enter this key by hand.</p>
          <code className="tfa-secret">{secret.match(/.{1,4}/g)?.join(' ')}</code>
        </div>
      </div>
      <form onSubmit={submit} noValidate>
        <Fields>
          <Field name="code">
            <input className="fm-input mono" inputMode="numeric" maxLength={6} placeholder="000000"
              value={code} onChange={(e) => { setCode(e.target.value.replace(/\D/g, '')); setError('') }} required />
          </Field>
        </Fields>
        <Alert>{error}</Alert>
        <Submit pending={pending}>Turn on two-factor</Submit>
      </form>
    </Frame>
  )
}

function BackupCodes() {
  const codes = currentAccount()?.backupCodes || []
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    await navigator.clipboard.writeText(codes.join('\n'))
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }
  const download = () => {
    const url = URL.createObjectURL(new Blob([codes.join('\n')], { type: 'text/plain' }))
    Object.assign(document.createElement('a'), { href: url, download: 'deckcode-backup-codes.txt' }).click()
    URL.revokeObjectURL(url)
  }

  return (
    <Frame
      eyebrow="Security"
      title="Save your backup codes"
      lede="Each code signs you in once if you lose your authenticator. Store them somewhere safe — they aren't shown again."
      no="09"
    >
      <ul className="codes">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
      <div className="auth-row gap">
        <button className="auth-ghost" onClick={copy}><Icon name={copied ? 'check' : 'copy'} /><span>{copied ? 'Copied' : 'Copy codes'}</span></button>
        <button className="auth-ghost" onClick={download}><Icon name="download" /><span>Download .txt</span></button>
      </div>
      <button className="auth-submit block" onClick={enterApp}>Open my workspace</button>
    </Frame>
  )
}

// ---------- edge cases ----------

function Locked({ go }: Nav) {
  return (
    <Frame
      eyebrow="Account locked"
      title="Too many attempts"
      lede="We paused sign-in for this account after five failed attempts. It unlocks in 15 minutes, or reset your password to unlock it now."
      no="10"
      foot={<button className="auth-link" onClick={() => go('login')}>Back to sign in</button>}
    >
      <button className="auth-submit block" onClick={() => go('forgot')}>Reset password to unlock</button>
    </Frame>
  )
}

function Expired({ go }: Nav) {
  return (
    <Frame
      eyebrow="Link expired"
      title="That link no longer works"
      lede="Reset and verification links last one hour and work once. Request a fresh one and it'll arrive in a moment."
      no="11"
      foot={<button className="auth-link" onClick={() => go('login')}>Back to sign in</button>}
    >
      <button className="auth-submit block" onClick={() => go('forgot')}>Send a new link</button>
    </Frame>
  )
}

function SignedOut({ go }: Nav) {
  return (
    <Frame
      eyebrow="Signed out"
      title="You're signed out"
      lede="Your work stays in this browser. Sign back in whenever you're ready to pick it up."
      no="12"
      foot={<>Not your device? <button className="auth-link" onClick={() => go('forgot')}>Change your password</button></>}
    >
      <button className="auth-submit block" onClick={() => go('login')}>Sign back in</button>
    </Frame>
  )
}

function NotFound({ go }: Nav) {
  return (
    <Frame
      eyebrow="404"
      title="No page here"
      lede="The address you followed doesn't match a page in DeckCode. It may have been renamed or removed."
      no="13"
      foot={<button className="auth-link" onClick={() => go('login')}>Back to sign in</button>}
    >
      <button className="auth-submit block" onClick={enterApp}>Go to my workspace</button>
    </Frame>
  )
}

// ---------- shell ----------

type Nav = { go: (s: Screen) => void }

const PAGES: Record<Screen, (p: Nav) => JSX.Element> = {
  login: Login, register: Register, forgot: Forgot, reset: Reset, 'verify-email': VerifyEmail,
  otp: Otp, onboarding: Onboarding, 'two-factor': TwoFactor, 'backup-codes': BackupCodes,
  locked: Locked, expired: Expired, 'signed-out': SignedOut, 'not-found': NotFound,
}

export function AuthApp({ initial }: { initial: Screen }) {
  const [screen, setScreen] = useState<Screen>(initial)

  const go = (s: Screen) => {
    setScreen(s)
    history.pushState({ s }, '', `?auth=${s}`)
  }

  useEffect(() => {
    applyUi(getUiPref())
    const onPop = () => setScreen(normalizeScreen(new URLSearchParams(location.search).get('auth')))
    addEventListener('popstate', onPop)
    return () => removeEventListener('popstate', onPop)
  }, [])

  const Page = PAGES[screen]

  return (
    <div className="auth">
      <header className="auth-top">
        <a className="auth-brand" href="?auth=login">
          <img src="/logo.png" width="24" height="24" alt="" aria-hidden="true" />
          <span>DeckCode</span>
        </a>
        <span className="auth-tag">deck as code</span>
      </header>
      <main className="auth-stage" key={screen}>
        <Page go={go} />
      </main>
    </div>
  )
}
