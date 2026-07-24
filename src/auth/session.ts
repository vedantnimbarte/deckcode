// UI-only auth. Accounts and the session live in localStorage — there is no server here.
// Every call is async so swapping in a real backend is a body change, not a signature change.
// ponytail: localStorage accounts, no backend. Replace the bodies below with fetch() when one exists.

export type Account = {
  email: string
  name: string
  salt: string
  hash: string
  plan: string
  verified: boolean
  onboarded: boolean
  twoFactor: boolean
  role?: string
  backupCodes?: string[]
}

const ACCOUNTS = 'dc:accounts'
const SESSION = 'dc:session'
const PENDING = 'dc:pending' // { email, otp, purpose } — the code an email would have carried

const read = <T,>(key: string, fallback: T): T => {
  try { return JSON.parse(localStorage.getItem(key) || '') as T } catch { return fallback }
}
const write = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value))

const accounts = () => read<Record<string, Account>>(ACCOUNTS, {})
const saveAccount = (a: Account) => write(ACCOUNTS, { ...accounts(), [a.email]: a })

// Random hex from the platform CSPRNG — used for salts, OTPs and backup codes.
const randomHex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('')

// Never store a password in cleartext, even in a mock — someone will copy this file.
async function hashPassword(password: string, salt: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${password}`))
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
}

// ---- validation (trust boundary — kept strict even though the "server" is fake) ----
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export function passwordProblem(password: string): string | null {
  if (password.length < 8) return 'Use at least 8 characters.'
  if (!/[a-zA-Z]/.test(password)) return 'Include at least one letter.'
  if (!/[0-9]/.test(password)) return 'Include at least one number.'
  return null
}

// Rough strength read for the meter: 0–3.
export function passwordStrength(password: string): number {
  if (password.length < 8) return 0
  let score = 1
  if (password.length >= 12) score++
  if (/[^a-zA-Z0-9]/.test(password) && /[0-9]/.test(password)) score++
  return Math.min(score, 3)
}

// ---- session ----
export const currentEmail = (): string | null => read<{ email: string } | null>(SESSION, null)?.email ?? null

export function currentAccount(): Account | null {
  const email = currentEmail()
  return email ? accounts()[email] ?? null : null
}

export const isAuthed = () => currentAccount() !== null

// Shell/pages read the signed-in user through this. Falls back to a placeholder so
// components that render before a session exists don't have to null-check.
export function getUser(): { name: string; email: string; plan: string } {
  const a = currentAccount()
  return a
    ? { name: localStorage.getItem('dc:name') || a.name, email: a.email, plan: a.plan }
    : { name: 'Guest', email: '', plan: 'Free' }
}

export function signOut() {
  localStorage.removeItem(SESSION)
  localStorage.removeItem(PENDING)
}

// ---- pending code (what an email would have delivered) ----
export type Pending = { email: string; otp: string; purpose: 'verify' | 'reset' | 'signin' }
export const getPending = (): Pending | null => read<Pending | null>(PENDING, null)

function issueCode(email: string, purpose: Pending['purpose']): Pending {
  const otp = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0')
  const pending: Pending = { email, otp, purpose }
  write(PENDING, pending)
  return pending
}

export const resendCode = async (email: string, purpose: Pending['purpose']) => issueCode(email, purpose)

export async function checkCode(code: string): Promise<boolean> {
  const pending = getPending()
  return !!pending && pending.otp === code.replace(/\s/g, '')
}

// ---- flows ----
export async function register(name: string, email: string, password: string): Promise<Pending> {
  const key = email.trim().toLowerCase()
  if (accounts()[key]) throw new Error('That email already has an account. Sign in instead.')
  const salt = randomHex(8)
  saveAccount({
    email: key,
    name: name.trim(),
    salt,
    hash: await hashPassword(password, salt),
    plan: 'Free',
    verified: false,
    onboarded: false,
    twoFactor: false,
  })
  write(SESSION, { email: key })
  return issueCode(key, 'verify')
}

export async function signIn(email: string, password: string): Promise<Account> {
  const account = accounts()[email.trim().toLowerCase()]
  // One message for both failures — don't reveal which emails are registered.
  const wrong = new Error("That email and password don't match.")
  if (!account) throw wrong
  if ((await hashPassword(password, account.salt)) !== account.hash) throw wrong
  write(SESSION, { email: account.email })
  return account
}

// Decorative SSO: no provider is contacted, an account is created or reused locally.
export async function signInWithProvider(provider: 'google' | 'github'): Promise<Account> {
  const email = `you@${provider === 'google' ? 'gmail.com' : 'users.noreply.github.com'}`
  const existing = accounts()[email]
  if (existing) {
    write(SESSION, { email })
    return existing
  }
  const salt = randomHex(8)
  const account: Account = {
    email,
    name: provider === 'google' ? 'Google user' : 'GitHub user',
    salt,
    hash: await hashPassword(randomHex(16), salt),
    plan: 'Free',
    verified: true,
    onboarded: false,
    twoFactor: false,
  }
  saveAccount(account)
  write(SESSION, { email })
  return account
}

export async function requestReset(email: string): Promise<Pending | null> {
  const key = email.trim().toLowerCase()
  // Always report success to the caller; only issue a real code if the account exists.
  return accounts()[key] ? issueCode(key, 'reset') : null
}

export async function resetPassword(email: string, password: string): Promise<void> {
  const account = accounts()[email.trim().toLowerCase()]
  if (!account) throw new Error('That reset link is no longer valid. Request a new one.')
  const salt = randomHex(8)
  saveAccount({ ...account, salt, hash: await hashPassword(password, salt) })
  localStorage.removeItem(PENDING)
}

export async function updateAccount(patch: Partial<Account>): Promise<Account> {
  const account = currentAccount()
  if (!account) throw new Error('Your session ended. Sign in to continue.')
  const next = { ...account, ...patch }
  saveAccount(next)
  return next
}

export async function generateBackupCodes(): Promise<string[]> {
  const codes = Array.from({ length: 8 }, () => `${randomHex(2)}-${randomHex(2)}`)
  await updateAccount({ backupCodes: codes, twoFactor: true })
  return codes
}
