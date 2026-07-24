// Runnable check: `npm test`. No framework — plain assert.
// session.ts now talks to the Go server, so this stubs fetch and localStorage and asserts the
// client-side contract: what it sends, what it caches, and what it must never store.
import assert from 'node:assert/strict'

const store = new Map<string, string>()
;(globalThis as any).localStorage = {
  get length() { return store.size },
  key: (i: number) => [...store.keys()][i] ?? null,
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
}

type Call = { path: string; method: string; body: any }
const calls: Call[] = []
let reply: { status: number; body: unknown } = { status: 200, body: null }

;(globalThis as any).fetch = async (path: string, init: any = {}) => {
  calls.push({ path, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : undefined })
  return {
    ok: reply.status >= 200 && reply.status < 300,
    status: reply.status,
    text: async () => (reply.body === null ? '' : JSON.stringify(reply.body)),
  }
}

const USER = {
  id: 'u1', email: 'ada@example.com', name: 'Ada', plan: 'Free',
  verified: false, onboarded: false, twoFactor: false, color: '#cc785c',
}

const {
  EMAIL_RE, checkCode, currentAccount, currentEmail, getPending, getUser, hydrateSession,
  isAuthed, passwordProblem, passwordStrength, register, requestReset, signIn, signOut,
} = await import('./session.ts')

const last = () => calls[calls.length - 1]

// ---- validation is unchanged; it is mirrored server-side, not replaced ----
assert.ok(EMAIL_RE.test('a@b.co'))
assert.ok(!EMAIL_RE.test('a@b'), 'needs a TLD')
assert.match(passwordProblem('short1') || '', /8 characters/)
assert.match(passwordProblem('alllettershere') || '', /number/)
assert.match(passwordProblem('12345678') || '', /letter/)
assert.equal(passwordProblem('goodpass1'), null)
assert.equal(passwordStrength('short'), 0)
assert.equal(passwordStrength('longerpassword1!'), 3)

// ---- hydration fills the synchronous cache before first render ----
store.clear(); calls.length = 0
reply = { status: 200, body: { user: null } }
await hydrateSession()
assert.equal(last().path, '/api/auth/me')
assert.equal(currentAccount(), null, 'signed out')
assert.equal(isAuthed(), false)
assert.deepEqual(getUser(), { name: 'Guest', email: '', plan: 'Free' })

reply = { status: 200, body: { user: USER } }
await hydrateSession()
assert.equal(currentEmail(), 'ada@example.com', 'the sync readers see the hydrated account')
assert.equal(isAuthed(), true)
assert.equal(getUser().name, 'Ada')

// ---- register ----
store.clear(); calls.length = 0
reply = { status: 200, body: USER }
const pending = await register('Ada', 'ADA@example.com', 'goodpass1')
assert.equal(last().path, '/api/auth/register')
assert.equal(last().method, 'POST')
assert.deepEqual(last().body, { name: 'Ada', email: 'ADA@example.com', password: 'goodpass1' })
assert.equal(pending.purpose, 'verify')
assert.equal(pending.otp, '', 'the code is emailed, never returned to the client')
assert.equal(getPending()?.email, 'ada@example.com', 'the server normalises the address')

// the password must never be persisted anywhere on the client
for (const [k, v] of store) {
  assert.ok(!v.includes('goodpass1'), `${k} contains the cleartext password`)
}
// and neither the old accounts map nor a password hash exists at all any more
assert.equal(store.has('dc:accounts'), false, 'accounts live in Postgres now')

// ---- a duplicate registration surfaces the server's message ----
reply = { status: 409, body: { error: 'That email already has an account. Sign in instead.' } }
await assert.rejects(register('Ada', 'ada@example.com', 'goodpass1'), /already has an account/)

// ---- sign in ----
calls.length = 0
reply = { status: 200, body: USER }
const account = await signIn('  ADA@example.com  ', 'goodpass1')
assert.equal(account.email, 'ada@example.com')
assert.equal(currentAccount()?.email, 'ada@example.com', 'a successful sign-in fills the cache')

// wrong credentials: one message for both failure modes, and no session is created
reply = { status: 401, body: { error: "That email and password don't match." } }
await assert.rejects(signIn('ada@example.com', 'wrong1234'), /don't match/)
await assert.rejects(signIn('nobody@example.com', 'goodpass1'), /don't match/)

// ---- code verification ----
reply = { status: 200, body: { ...USER, verified: true } }
assert.equal(await checkCode('123456'), true)
assert.equal(currentAccount()?.verified, true, 'verification comes back from the server')
assert.equal(getPending(), null, 'a consumed code clears the pending marker')

reply = { status: 400, body: { error: 'That code is invalid or has expired.' } }
assert.equal(await checkCode('000000'), false, 'a bad code is reported, not thrown')

// ---- reset always reports success, so it cannot be used to enumerate accounts ----
calls.length = 0
reply = { status: 200, body: { ok: true } }
assert.ok(await requestReset('nobody@example.com'))
assert.equal(last().path, '/api/auth/password/forgot')

// ---- sign out clears the cache immediately, without waiting on the network ----
reply = { status: 200, body: { ok: true } }
signOut()
assert.equal(currentAccount(), null)
assert.equal(isAuthed(), false)
assert.equal(store.has('dc:me'), false)

console.log('session.test.ts: all assertions passed')
