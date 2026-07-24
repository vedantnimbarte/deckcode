// Runnable check: `npm test`. No framework — plain assert.
// backup.ts walks localStorage by index, so the stub needs length/key as well as get/set.
import assert from 'node:assert/strict'

const store = new Map<string, string>()
;(globalThis as any).localStorage = {
  get length() { return store.size },
  key: (i: number) => [...store.keys()][i] ?? null,
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
}

const { exportAll, importAll } = await import('./backup.ts')

// ---- export carries content and nothing else ----
store.clear()
store.set('dc:docs', '[{"id":"d1"}]')
store.set('dc:decks', '[]')
store.set('dc:accounts', '{"a@b.co":{"hash":"deadbeef","salt":"1234"}}')
store.set('dc:session', '{"email":"a@b.co"}')
store.set('dc:pending', '{"otp":"123456"}')
store.set('other:key', 'ignored')

const dump = exportAll()
assert.ok(dump.includes('dc:docs'))
assert.ok(dump.includes('dc:decks'))
assert.ok(!dump.includes('dc:accounts'), 'password hashes must never leave in a backup file')
assert.ok(!dump.includes('deadbeef'), 'no hash material, even incidentally')
assert.ok(!dump.includes('dc:session'))
assert.ok(!dump.includes('dc:pending'))
assert.ok(!dump.includes('other:key'), 'only the dc: namespace is portable')

const parsed = JSON.parse(dump)
assert.equal(parsed.app, 'deckcode')
assert.deepEqual(Object.keys(parsed.data).sort(), ['dc:decks', 'dc:docs'])

// ---- import refuses auth material: a crafted backup is not a login primitive ----
store.clear()
store.set('dc:session', '{"email":"real@user.com"}')
const n = importAll(
  JSON.stringify({
    app: 'deckcode',
    v: 1,
    data: {
      'dc:docs': '[{"id":"restored"}]',
      'dc:accounts': '{"attacker@evil.co":{"hash":"x"}}',
      'dc:session': '{"email":"attacker@evil.co"}',
      'evil:key': 'nope',
    },
  }),
)
assert.equal(n, 1, 'only dc:docs is restorable')
assert.equal(store.get('dc:docs'), '[{"id":"restored"}]')
assert.equal(store.has('dc:accounts'), false, 'a crafted backup must not create accounts')
assert.equal(store.get('dc:session'), '{"email":"real@user.com"}', 'import must not hijack the session')
assert.equal(store.has('evil:key'), false)

// the legacy bare-map payload shape is filtered the same way
store.clear()
assert.equal(importAll(JSON.stringify({ 'dc:decks': '[]', 'dc:accounts': '{}' })), 1)
assert.equal(store.has('dc:accounts'), false)

console.log('backup.ts — all assertions passed')
