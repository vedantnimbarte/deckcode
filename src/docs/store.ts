// Docs registry — Notion-like pages & databases, stored in localStorage and mirrored to disk.
// Mirrors the deck library pattern (src/deck/library.ts). localStorage is the in-browser source
// of truth; in dev each save also writes docs/<id>.json via /api/docs for git/versioning.
// A doc is either a rich `page` (TipTap JSON) or a `db` (table/board). Pages nest via `parent`.

export type DocKind = 'page' | 'db'
export type DbColType = 'text' | 'select' | 'checkbox' | 'number' | 'date'
export type DbColumn = { id: string; name: string; type: DbColType; options?: string[] }
export type DbCell = string | number | boolean
export type DbRow = { id: string; cells: Record<string, DbCell> }
export type DbData = { view: 'table' | 'board'; groupBy?: string; columns: DbColumn[]; rows: DbRow[] }

export type DocRecord = {
  id: string
  title: string
  icon?: string // emoji
  cover?: string // cover image URL
  parent?: string // nested-page parent id (roots have none)
  kind: DocKind
  content?: unknown // TipTap JSON doc (kind === 'page')
  db?: DbData // database data (kind === 'db')
  fav?: boolean
  folder?: string
  deckId?: string // reserved: future doc↔deck link/convert
  updatedAt: number
}

const KEY = 'dc:docs'

const uid = () => (crypto.randomUUID?.() || `d${Math.random().toString(36).slice(2)}${Date.now()}`)

export function loadDocs(): DocRecord[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]')
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

function save(list: DocRecord[]) {
  localStorage.setItem(KEY, JSON.stringify(list))
}

export const getDoc = (id: string): DocRecord | undefined => loadDocs().find((d) => d.id === id)
export const childrenOf = (parent?: string): DocRecord[] =>
  loadDocs().filter((d) => d.parent === parent).sort((a, b) => b.updatedAt - a.updatedAt)

// Mirror one record to disk (dev only; no-op / ignored failure in prod build preview).
function persist(rec: DocRecord) {
  if (!import.meta.env.DEV) return
  fetch('/api/docs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ doc: rec }) }).catch(() => {})
}
function persistDelete(id: string) {
  if (!import.meta.env.DEV) return
  fetch('/api/docs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ del: id }) }).catch(() => {})
}

// Insert or merge a patch by id; bumps updatedAt; writes through to disk. Returns the record.
export function patchDoc(id: string, patch: Partial<DocRecord>): DocRecord | undefined {
  const list = loadDocs()
  const i = list.findIndex((d) => d.id === id)
  if (i < 0) return undefined
  list[i] = { ...list[i], ...patch, id, updatedAt: Date.now() }
  save(list)
  persist(list[i])
  return list[i]
}

export function newDoc(parent: string | undefined, kind: DocKind): DocRecord {
  const rec: DocRecord = {
    id: uid(),
    title: '',
    parent,
    kind,
    updatedAt: Date.now(),
    ...(kind === 'db'
      ? {
          db: {
            view: 'table',
            groupBy: 'status',
            columns: [
              { id: 'status', name: 'Status', type: 'select', options: ['Todo', 'In progress', 'Done'] },
              { id: 'tags', name: 'Tags', type: 'text' },
            ],
            rows: [],
          } as DbData,
        }
      : {}),
  }
  const list = loadDocs()
  list.unshift(rec)
  save(list)
  persist(rec)
  return rec
}

// Delete a doc and all its descendants (a subtree). Returns removed ids.
export function removeDoc(id: string): string[] {
  const list = loadDocs()
  const kill = new Set<string>()
  const walk = (pid: string) => {
    kill.add(pid)
    for (const d of list) if (d.parent === pid) walk(d.id)
  }
  walk(id)
  save(list.filter((d) => !kill.has(d.id)))
  kill.forEach(persistDelete)
  return [...kill]
}

export function toggleFav(id: string): DocRecord | undefined {
  const rec = getDoc(id)
  return rec ? patchDoc(id, { fav: !rec.fav }) : undefined
}

// Relative "edited" label (shared shape with the deck library).
export function editedLabel(ts: number): string {
  const s = Math.max(0, (Date.now() - ts) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  const d = Math.floor(s / 86400)
  return d < 7 ? `${d}d ago` : new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export const docTitle = (d: DocRecord): string => d.title.trim() || 'Untitled'
export const newRowId = uid
export const newColId = uid
