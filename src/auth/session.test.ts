// Runnable check: `npm test`. No framework — plain assert.
// session.ts talks to localStorage, so stub it before importing.
import assert from 'node:assert/strict'

const store = new Map<string, string>()
;(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
}

const {
  EMAIL_RE, checkCode, currentAccount, getPending, isAuthed, passwordProblem, passwordStrength,
  register, requestReset, resetPassword, signIn, signOut,
} = await import('./session.ts')

// ---- validation ----
assert.ok(EMAIL_RE.test('a@b.co'))
assert.ok(!EMAIL_RE.test('a@b'), 'needs a TLD')
assert.ok(!EMAIL_RE.test('no-at.com'))
assert.match(passwordProblem('short1') || '', /8 characters/)
assert.match(passwordProblem('alllettershere') || '', /number/)
assert.match(passwordProblem('12345678') || '', /letter/)
assert.equal(passwordProblem('goodpass1'), null)
assert.equal(passwordStrength('short'), 0)
assert.equal(passwordStrength('goodpass1'), 1)
assert.equal(passwordStrength('longerpassword1'), 2)
assert.equal(passwordStrength('longerpassword1!'), 3)

// ---- register ----
const pending = await register('Ada Lovelace', 'Ada@Example.com', 'goodpass1')
assert.equal(currentAccount()?.email, 'ada@example.com', 'email is normalized to lowercase')
assert.equal(currentAccount()?.verified, false, 'new accounts start unverified')
assert.match(pending.otp, /^\d{6}$/, 'a six-digit code is issued')

// The password must never be recoverable from storage.
const raw = store.get('dc:accounts') || ''
assert.ok(!raw.includes('goodpass1'), 'password is not stored in cleartext')

await assert.rejects(() => register('Ada', 'ada@example.com', 'goodpass1'), /already has an account/)

// ---- codes ----
assert.equal(await checkCode(pending.otp), true)
assert.equal(await checkCode('12345'), false, 'wrong code rejected')

// ---- sign in / out ----
signOut()
assert.equal(isAuthed(), false, 'signOut clears the session')
await assert.rejects(() => signIn('ada@example.com', 'wrongpass1'), /don't match/)
await assert.rejects(() => signIn('nobody@example.com', 'goodpass1'), /don't match/)
assert.equal(isAuthed(), false, 'a failed sign-in creates no session')
assert.equal((await signIn('  ADA@example.com  ', 'goodpass1')).name, 'Ada Lovelace')
assert.equal(isAuthed(), true)

// ---- reset ----
assert.equal(await requestReset('nobody@example.com'), null, 'no code for unknown emails')
const reset = await requestReset('ada@example.com')
assert.equal(reset?.purpose, 'reset')
await resetPassword('ada@example.com', 'brandnew2')
assert.equal(getPending(), null, 'the reset code is consumed')
await assert.rejects(() => signIn('ada@example.com', 'goodpass1'), /don't match/, 'old password stops working')
assert.equal((await signIn('ada@example.com', 'brandnew2')).email, 'ada@example.com')
await assert.rejects(() => resetPassword('nobody@example.com', 'brandnew2'), /no longer valid/)

console.log('session.test.ts: all assertions passed')
