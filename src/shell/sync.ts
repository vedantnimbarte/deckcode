// Local-first sync. localStorage stays the SYNCHRONOUS source of truth for the UI; this layer
// only pushes an outbox to Postgres and writes pulled changes straight back into the same
// localStorage keys each store already reads.
//
// That is the whole reason none of the ~150 store call sites became async. Every store function
// re-reads from localStorage on each call and caches nothing, so a remote write landing in
// localStorage is picked up by the next read with no invalidation protocol at all.
//
// ponytail: conflicts are last-writer-wins. The server keeps the superseded version in
// content_history, so nothing is lost, but there is no merge UI. Docs get true concurrent
// merging from Yjs; sheets/boards/dashboards live with this.

import { apiPost } from './apiFetch.ts'
import type { ContentKind } from './registry.ts'

const LINKS = 'dc:sync:links'
const OUTBOX = 'dc:sync:outbox'
const CURSOR = 'dc:sync:cursor'
const MIGRATED = 'dc:sync:migrated'

type Pending = { op: 'put' | 'del'; at: number; rev: number }
type Outbox = Record<string, Pending> // key: `${kind}:${id}`

// ---- per-kind adapters: the only place that knows a store's localStorage shape ----
type Adapter = {
  read(id: string): unknown | undefined
  write(id: string, record: any): void
  remove(id: string): void
  list(): { id: string; record: any }[]
  text(record: any): string
  title(record: any): string
}

const json = <T,>(key: string, fallback: T): T => {
  try {
    return JSON.parse(localStorage.getItem(key) || '') as T
  } catch {
    return fallback
  }
}
const put = (key: string, v: unknown) => localStorage.setItem(key, JSON.stringify(v))

/** An array-of-records store (`dc:decks`, `dc:docs`, `dc:dashboards`, `dc:boards`). */
function arrayStore(key: string, text: (r: any) => string, title: (r: any) => string): Adapter {
  const all = () => json<any[]>(key, [])
  return {
    read: (id) => all().find((r) => r.id === id),
    // Splice, never overwrite the array: every record of this kind shares one key, so writing
    // the whole array from one pulled change would delete every other record.
    write(id, record) {
      const list = all()
      const i = list.findIndex((r) => r.id === id)
      if (i >= 0) list[i] = record
      else list.push(record)
      put(key, list)
    },
    remove(id) {
      put(key, all().filter((r) => r.id !== id))
    },
    list: () => all().map((r) => ({ id: r.id, record: r })),
    text,
    title,
  }
}

const nodeText = (r: any): string =>
  (r?.nodes ?? []).map((n: any) => n.text ?? n.title ?? n.label ?? '').filter(Boolean).join(' ')

// Sheets are the one store split into an index plus a blob per workbook.
const sheetAdapter: Adapter = {
  read: (id) => json<any>(`dc:sheet:${id}`, undefined as any),
  write(id, record) {
    put(`dc:sheet:${id}`, record)
    const index = json<any[]>('dc:sheets:index', [])
    const meta = {
      id,
      name: record?.name ?? 'Untitled workbook',
      updatedAt: record?.updatedAt ?? Date.now(),
      sheets: record?.sheets?.length ?? 0,
    }
    const i = index.findIndex((m) => m.id === id)
    if (i >= 0) index[i] = { ...index[i], ...meta }
    else index.push(meta)
    put('dc:sheets:index', index)
  },
  remove(id) {
    localStorage.removeItem(`dc:sheet:${id}`)
    put('dc:sheets:index', json<any[]>('dc:sheets:index', []).filter((m) => m.id !== id))
  },
  list: () =>
    json<any[]>('dc:sheets:index', [])
      .map((m) => ({ id: m.id, record: json<any>(`dc:sheet:${m.id}`, undefined as any) }))
      .filter((x) => x.record),
  text: (wb) =>
    (wb?.sheets ?? [])
      .flatMap((s: any) => Object.values(s.cells ?? {}).map((c: any) => c?.v ?? ''))
      .filter(Boolean)
      .join(' '),
  title: (wb) => wb?.name ?? '',
}

// docText is imported lazily so this module does not pull TipTap helpers into every entry point.
let docTextFn: ((content: unknown) => string) | null = null
export const registerDocText = (fn: (content: unknown) => string) => void (docTextFn = fn)

const ADAPTERS: Record<ContentKind, Adapter> = {
  deck: arrayStore('dc:decks', (d) => d?.source ?? '', (d) => d?.title ?? ''),
  doc: arrayStore(
    'dc:docs',
    (d) =>
      d?.kind === 'db'
        ? [
            ...(d.db?.columns ?? []).map((c: any) => c.name),
            ...(d.db?.rows ?? []).flatMap((r: any) => Object.values(r.cells ?? {}).map(String)),
          ].join(' ')
        : (docTextFn?.(d?.content) ?? ''),
    (d) => d?.title ?? '',
  ),
  sheet: sheetAdapter,
  dashboard: arrayStore(
    'dc:dashboards',
    (d) => (d?.tiles ?? []).map((t: any) => [t.title, t.dim, t.measure].filter(Boolean).join(' ')).join(' '),
    (d) => d?.name ?? '',
  ),
  board: arrayStore('dc:boards', nodeText, (b) => b?.name ?? ''),
}

// ---- outbox ----
const readOutbox = (): Outbox => json<Outbox>(OUTBOX, {})

function writeOutbox(box: Outbox) {
  try {
    put(OUTBOX, box)
  } catch {
    // Quota exhausted: drop the outbox and force a full pull rather than wedging every save.
    localStorage.removeItem(OUTBOX)
    localStorage.setItem(CURSOR, '0')
  }
}

/**
 * Record an intent to sync. Keyed by kind:id so it COALESCES — forty keystrokes in a sheet name
 * produce one op. The record body is deliberately not stored here; it is read fresh from its own
 * store at flush time, so the outbox stays tiny and can never go stale.
 */
/** Outbound doc links, sent with the next op for that doc so backlinks stay current. */
export function queueLinks(docId: string, links: string[]) {
  const all = json<Record<string, string[]>>(LINKS, {})
  all[docId] = links
  put(LINKS, all)
}

export function queue(kind: ContentKind, id: string, op: 'put' | 'del' = 'put') {
  if (!id) return
  const box = readOutbox()
  const key = `${kind}:${id}`
  box[key] = { op, at: Date.now(), rev: box[key]?.rev ?? 0 }
  writeOutbox(box)
  schedule()
}

let timer: ReturnType<typeof setTimeout> | undefined
let running = false

function schedule() {
  clearTimeout(timer)
  timer = setTimeout(() => void flush(), 1000)
}

const revs = (): Record<string, number> => json<Record<string, number>>('dc:sync:revs', {})

export async function flush(): Promise<void> {
  if (running) return
  const box = readOutbox()
  const keys = Object.keys(box)
  running = true
  try {
    const known = revs()
    const ops = keys.flatMap((key) => {
      const [kind, ...rest] = key.split(':')
      const id = rest.join(':')
      const adapter = ADAPTERS[kind as ContentKind]
      if (!adapter) return []
      if (box[key].op === 'del') return [{ kind, id, op: 'del', rev: known[key] ?? 0 }]
      const record = adapter.read(id)
      if (!record) return []
      return [{
        kind, id, op: 'put', rev: known[key] ?? 0,
        title: adapter.title(record),
        text: adapter.text(record).slice(0, 200_000),
        data: record,
        ...(kind === 'doc' ? { links: json<Record<string, string[]>>(LINKS, {})[id] ?? [] } : {}),
      }]
    })

    const res = await apiPost<{ cursor: number; changes: any[] }>('/api/sync', {
      cursor: Number(localStorage.getItem(CURSOR) || 0),
      ops,
    })
    // Only clear what was actually sent; anything queued during the request survives.
    const after = readOutbox()
    for (const key of keys) if (after[key]?.at === box[key].at) delete after[key]
    writeOutbox(after)
    applyChanges(res.changes)
    localStorage.setItem(CURSOR, String(res.cursor))
  } catch {
    // Offline or rejected: the outbox is intact, so the next flush retries.
  } finally {
    running = false
  }
}

function applyChanges(changes: { kind: ContentKind; id: string; data?: any; rev: number; deleted?: boolean }[]) {
  if (!changes?.length) return
  const known = revs()
  for (const c of changes) {
    const adapter = ADAPTERS[c.kind]
    if (!adapter) continue
    if (c.deleted) adapter.remove(c.id)
    else if (c.data) adapter.write(c.id, c.data)
    known[`${c.kind}:${c.id}`] = c.rev
  }
  put('dc:sync:revs', known)
}

/**
 * First authenticated boot: upload whatever is already in this browser. The server merges rather
 * than clobbers (`initial`), and ids are client-generated uuids, so a second device adds to the
 * account instead of overwriting it. Idempotent — the flag makes a repeat call a no-op.
 */
export async function migrate(): Promise<boolean> {
  if (localStorage.getItem(MIGRATED)) return false
  const ops = (Object.keys(ADAPTERS) as ContentKind[]).flatMap((kind) => {
    const adapter = ADAPTERS[kind]
    return adapter
      .list()
      // The bundled 'current' deck has no source of its own — uploading it would create an
      // empty record on every new account.
      .filter(({ id, record }) => record && !(kind === 'deck' && id === 'current' && !record.source))
      .map(({ id, record }) => ({
        kind, id, op: 'put' as const, rev: 0,
        title: adapter.title(record),
        text: adapter.text(record).slice(0, 200_000),
        data: record,
      }))
  })
  try {
    const res = await apiPost<{ cursor: number; changes: any[] }>('/api/sync', { cursor: 0, initial: true, ops })
    applyChanges(res.changes)
    localStorage.setItem(CURSOR, String(res.cursor))
    localStorage.setItem(MIGRATED, '1')
    return true
  } catch {
    return false
  }
}

/** Called from main.tsx once a session exists. */
export function start() {
  void migrate().then(() => flush())
  addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flush()
  })
  // A second tab notices this tab's writes, and vice versa.
  addEventListener('storage', (e) => {
    if (e.key === OUTBOX) schedule()
  })
  setInterval(() => void flush(), 30_000)
}

export const __test = { ADAPTERS, readOutbox, applyChanges }
