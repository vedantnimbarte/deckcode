// Runnable check: `npm test`. No framework — plain assert.
// The guard that matters: a pulled change must land in the exact localStorage key its store
// reads, and must SPLICE arrays rather than overwrite them.
import assert from 'node:assert/strict'

const store = new Map<string, string>()
;(globalThis as any).localStorage = {
  get length() { return store.size },
  key: (i: number) => [...store.keys()][i] ?? null,
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
}
;(globalThis as any).addEventListener = () => {}
;(globalThis as any).document = { visibilityState: 'visible' }

let sent: any[] = []
let reply: any = { cursor: 0, changes: [] }
;(globalThis as any).fetch = async (_path: string, init: any = {}) => {
  sent.push(JSON.parse(init.body))
  return { ok: true, status: 200, text: async () => JSON.stringify(reply) }
}

const { queue, flush, migrate, __test } = await import('./sync.ts')
const read = <T,>(k: string, f: T): T => { try { return JSON.parse(store.get(k) || '') as T } catch { return f } }

// ---- the outbox coalesces ----
store.clear(); sent = []
queue('doc', 'd1')
queue('doc', 'd1')
queue('doc', 'd1')
assert.equal(Object.keys(__test.readOutbox()).length, 1, 'three edits to one doc are one op')

// a put followed by a delete collapses to the delete
queue('doc', 'd1', 'del')
assert.equal(__test.readOutbox()['doc:d1'].op, 'del')

// distinct records stay distinct
queue('sheet', 's1')
assert.equal(Object.keys(__test.readOutbox()).length, 2)

// ---- flush sends what is in the stores, not what was queued ----
store.clear(); sent = []
store.set('dc:docs', JSON.stringify([{ id: 'd1', title: 'Live title', kind: 'page' }]))
reply = { cursor: 7, changes: [] }
queue('doc', 'd1')
await flush()
assert.equal(sent.length, 1)
assert.equal(sent[0].ops[0].title, 'Live title', 'the body is read fresh at flush time')
assert.equal(sent[0].ops[0].kind, 'doc')
assert.deepEqual(__test.readOutbox(), {}, 'a successful flush clears what it sent')
assert.equal(store.get('dc:sync:cursor'), '7')

// ---- pulled changes splice arrays, never overwrite them ----
store.clear()
store.set('dc:docs', JSON.stringify([{ id: 'keep', title: 'Keep me' }, { id: 'd1', title: 'Old' }]))
__test.applyChanges([{ kind: 'doc', id: 'd1', data: { id: 'd1', title: 'New' }, rev: 3 }])
const docs = read<any[]>('dc:docs', [])
assert.equal(docs.length, 2, 'the sibling record survived — dc:docs is one array for every doc')
assert.equal(docs.find((d) => d.id === 'keep')?.title, 'Keep me')
assert.equal(docs.find((d) => d.id === 'd1')?.title, 'New')

// a new record is appended rather than replacing the array
__test.applyChanges([{ kind: 'doc', id: 'd2', data: { id: 'd2', title: 'Fresh' }, rev: 1 }])
assert.equal(read<any[]>('dc:docs', []).length, 3)

// a delete removes only its own record
__test.applyChanges([{ kind: 'doc', id: 'd1', rev: 4, deleted: true }])
const left = read<any[]>('dc:docs', [])
assert.equal(left.length, 2)
assert.ok(!left.some((d) => d.id === 'd1'))

// ---- sheets write BOTH the blob and the index entry ----
store.clear()
__test.applyChanges([{
  kind: 'sheet', id: 's1', rev: 1,
  data: { id: 's1', name: 'Budget', updatedAt: 5, sheets: [{ id: 'a', name: 'Sheet1', cells: { A1: { v: 'x' } } }] },
}])
assert.ok(store.has('dc:sheet:s1'), 'the workbook blob was written')
const index = read<any[]>('dc:sheets:index', [])
assert.equal(index.length, 1, 'and the index entry, or the workbook list stays empty')
assert.equal(index[0].name, 'Budget')
assert.equal(index[0].sheets, 1)

__test.applyChanges([{ kind: 'sheet', id: 's1', rev: 2, deleted: true }])
assert.equal(store.has('dc:sheet:s1'), false)
assert.equal(read<any[]>('dc:sheets:index', []).length, 0, 'the index entry went too')

// ---- text extraction feeds the search index ----
assert.equal(
  __test.ADAPTERS.sheet.text({ sheets: [{ cells: { A1: { v: 'quokka' }, B2: { v: '42' } } }] }).includes('quokka'),
  true,
)
assert.equal(__test.ADAPTERS.board.text({ nodes: [{ text: 'sticky note' }, { title: 'frame' }] }), 'sticky note frame')

// ---- migration is idempotent and skips the deck that has no source of its own ----
store.clear(); sent = []
store.set('dc:decks', JSON.stringify([{ id: 'current', title: 'Bundled' }, { id: 'd9', title: 'Real', source: '# hi' }]))
reply = { cursor: 1, changes: [] }
assert.equal(await migrate(), true)
const ids = sent[0].ops.map((o: any) => o.id)
assert.deepEqual(ids, ['d9'], "the bundled 'current' deck carries no source and is not uploaded")
assert.equal(sent[0].initial, true, 'the first upload merges rather than clobbers')

sent = []
assert.equal(await migrate(), false, 'a second call is a no-op')
assert.equal(sent.length, 0)

console.log('sync.ts — all assertions passed')
