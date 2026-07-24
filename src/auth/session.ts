// Session and account access. Backed by the Go server: accounts live in Postgres, the session is
// an HttpOnly cookie, and password hashing is argon2id server-side.
//
// The readers below (currentEmail/currentAccount/isAuthed/getUser/getPending/signOut) are
// SYNCHRONOUS and called during render — App.tsx's gate, UserMenu, Shell and seven AuthApp
// screens. Rather than convert every call site to async, `hydrateSession()` performs one
// GET /api/auth/me before the first render and fills a module cache these readers return from.
// Their signatures are unchanged, so no call site moved.

import { apiFetch, apiPatch, apiPost } from '../shell/apiFetch.ts'

export type Account = {
  email: string
  name: string
  plan: string
  verified: boolean
  onboarded: boolean
  twoFactor: boolean
  /** A self-described job title, never an authorization role. Team roles are a separate concept. */
  role?: string
  color?: string
  backupCodes?: string[]
}

type ServerUser = {
  id: string
  email: string
  name: string
  plan: string
  jobTitle?: string
  verified: boolean
  onboarded: boolean
  twoFactor: boolean
  color: string
}

const toAccount = (u: ServerUser): Account => ({
  email: u.email,
  name: u.name,
  plan: u.plan,
  verified: u.verified,
  onboarded: u.onboarded,
  twoFactor: u.twoFactor,
  role: u.jobTitle,
  color: u.color,
})

// ---- the synchronous cache ----
let cache: Account | null = null
const MIRROR = 'dc:me' // last known account, so a reload paints before /me resolves

function remember(a: Account | null) {
  cache = a
  try {
    if (a) localStorage.setItem(MIRROR, JSON.stringify(a))
    else localStorage.removeItem(MIRROR)
  } catch {
    /* private mode — the in-memory cache still works for this tab */
  }
}

/** Called once from main.tsx before render. Resolves who is signed in. */
export async function hydrateSession(): Promise<Account | null> {
  try {
    const raw = localStorage.getItem(MIRROR)
    if (raw) cache = JSON.parse(raw) as Account
  } catch {
    /* ignore */
  }
  try {
    const { user } = await apiFetch<{ user: ServerUser | null }>('/api/auth/me')
    remember(user ? toAccount(user) : null)
  } catch {
    // Offline: keep the mirrored account so the app still opens against local content.
  }
  return cache
}

export const currentEmail = (): string | null => cache?.email ?? null
export const currentAccount = (): Account | null => cache
export const isAuthed = () => cache !== null

export function getUser(): { name: string; email: string; plan: string } {
  return cache
    ? { name: localStorage.getItem('dc:name') || cache.name, email: cache.email, plan: cache.plan }
    : { name: 'Guest', email: '', plan: 'Free' }
}

export function signOut() {
  remember(null)
  localStorage.removeItem(PENDING)
  void apiPost('/api/auth/signout').catch(() => {})
}

// ---- validation (mirrored server-side; this copy is the UX affordance, not the rule) ----
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export function passwordProblem(password: string): string | null {
  if (password.length < 8) return 'Use at least 8 characters.'
  if (!/[a-zA-Z]/.test(password)) return 'Include at least one letter.'
  if (!/[0-9]/.test(password)) return 'Include at least one number.'
  return null
}

export function passwordStrength(password: string): number {
  if (password.length < 8) return 0
  let score = 1
  if (password.length >= 12) score++
  if (/[^a-zA-Z0-9]/.test(password) && /[0-9]/.test(password)) score++
  return Math.min(score, 3)
}

// ---- one-time codes ----
// The code is emailed and never returned to the client. `Pending` survives only to tell the UI
// which address and purpose a code was sent for; `otp` is always empty now, which is the point —
// the old mock stored it in plaintext and printed it on screen.
export type Pending = { email: string; otp: string; purpose: 'verify' | 'reset' | 'signin' }
const PENDING = 'dc:pending'

const readPending = (): Pending | null => {
  try {
    return JSON.parse(localStorage.getItem(PENDING) || '') as Pending
  } catch {
    return null
  }
}
export const getPending = (): Pending | null => readPending()

function notePending(email: string, purpose: Pending['purpose']): Pending {
  const p: Pending = { email, otp: '', purpose }
  localStorage.setItem(PENDING, JSON.stringify(p))
  return p
}

export async function resendCode(email: string, purpose: Pending['purpose']): Promise<Pending> {
  await apiPost('/api/auth/code/send', { purpose })
  return notePending(email, purpose)
}

export async function checkCode(code: string): Promise<boolean> {
  const pending = readPending()
  try {
    const user = await apiPost<ServerUser>('/api/auth/code/verify', { code, purpose: pending?.purpose || 'verify' })
    remember(toAccount(user))
    localStorage.removeItem(PENDING)
    return true
  } catch {
    return false
  }
}

// ---- flows ----
export async function register(name: string, email: string, password: string): Promise<Pending> {
  const user = await apiPost<ServerUser>('/api/auth/register', { name, email, password })
  remember(toAccount(user))
  return notePending(user.email, 'verify')
}

export async function signIn(email: string, password: string): Promise<Account> {
  const user = await apiPost<ServerUser>('/api/auth/signin', { email, password })
  const account = toAccount(user)
  remember(account)
  return account
}

// ponytail: no OAuth provider is wired up — this creates or reuses a local account exactly as
// before, so the buttons keep working. Real OAuth needs a provider app registration and a
// callback route; do it when someone actually needs Google/GitHub sign-in.
export async function signInWithProvider(provider: 'google' | 'github'): Promise<Account> {
  const email = `you@${provider === 'google' ? 'gmail.com' : 'users.noreply.github.com'}`
  const password = `provider-${provider}-placeholder-1`
  try {
    return await signIn(email, password)
  } catch {
    await register(provider === 'google' ? 'Google user' : 'GitHub user', email, password)
    return currentAccount()!
  }
}

export async function requestReset(email: string): Promise<Pending | null> {
  // Always reports success to the caller; the server decides whether a code is actually issued,
  // so the response never reveals which addresses are registered.
  await apiPost('/api/auth/password/forgot', { email })
  return notePending(email.trim().toLowerCase(), 'reset')
}

export async function resetPassword(email: string, password: string, code = ''): Promise<void> {
  const pending = readPending()
  await apiPost('/api/auth/password/reset', { email: email || pending?.email, password, code })
  localStorage.removeItem(PENDING)
}

export async function updateAccount(patch: Partial<Account>): Promise<Account> {
  const user = await apiPatch<ServerUser>('/api/auth/me', {
    name: patch.name,
    jobTitle: patch.role,
    onboarded: patch.onboarded,
    twoFactor: patch.twoFactor,
  })
  const account = toAccount(user)
  remember(account)
  return account
}

// ponytail: backup codes are generated client-side and held only in the session cache — real 2FA
// needs a TOTP secret issued and verified server-side. The screens exist; enforcement does not.
export async function generateBackupCodes(): Promise<string[]> {
  const hex = (n: number) =>
    Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('')
  const codes = Array.from({ length: 8 }, () => `${hex(2)}-${hex(2)}`)
  await updateAccount({ twoFactor: true })
  if (cache) remember({ ...cache, backupCodes: codes })
  return codes
}
