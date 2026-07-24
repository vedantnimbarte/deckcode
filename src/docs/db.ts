// Pure database logic: view migration, filters, sorts, grouping, relations and rollups.
// Kept out of Database.tsx so all of it is testable without React.

import { reduce, type Agg } from '../dash/data.ts'
import type {
  DbCell, DbColumn, DbData, DbFilter, DbRow, DbSort, DbView, RollupAgg,
} from './store.ts'

export const EMPTY_GROUP = '—'

const uid = () => `v${Math.random().toString(36).slice(2, 8)}`
const asText = (v: DbCell | undefined): string =>
  v == null ? '' : Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'true' : '') : String(v)
const asNum = (v: DbCell | undefined): number => {
  if (typeof v === 'number') return v
  const n = Number(String(v ?? '').replace(/[$,%\s]/g, ''))
  return Number.isNaN(n) ? NaN : n
}

/**
 * Upgrade a legacy `{view, groupBy}` database to the multi-view shape, in place on read.
 * Called from loadDocs, so old `dc:docs` blobs upgrade on first access — no batch job, no
 * migration script, no version field. Idempotent.
 */
export function migrateDb(db: DbData): DbData {
  if (db.views?.length) return db
  const kind = db.view === 'board' ? 'board' : 'table'
  const view: DbView = { id: 'v1', name: kind === 'board' ? 'Board' : 'Table', kind, groupBy: db.groupBy }
  return { ...db, views: [view], viewId: 'v1' }
}

/** The active view, tolerating a dangling viewId. */
export const activeView = (db: DbData): DbView =>
  db.views?.find((v) => v.id === db.viewId) ?? db.views?.[0] ?? { id: 'v1', name: 'Table', kind: 'table' }

/**
 * Mirror the active view back into the legacy `view`/`groupBy` fields on every write, so a
 * rollback to the previous build still opens the database at a sensible view.
 */
export function withLegacyMirror(db: DbData): DbData {
  const v = activeView(db)
  return { ...db, view: v.kind === 'board' ? 'board' : 'table', groupBy: v.groupBy }
}

export const newView = (kind: DbView['kind'], name?: string): DbView => ({
  id: uid(),
  name: name || kind[0].toUpperCase() + kind.slice(1),
  kind,
})

// ---- filters ---------------------------------------------------------------------------------

export function matchFilter(f: DbFilter, row: DbRow): boolean {
  const raw = row.cells[f.colId]
  const text = asText(raw).toLowerCase()
  const want = asText(f.v).toLowerCase()
  switch (f.op) {
    case 'empty': return text.trim() === ''
    case 'notempty': return text.trim() !== ''
    case 'is': return text === want
    case 'isnot': return text !== want
    case 'contains': return text.includes(want)
    case 'gt': { const a = asNum(raw); const b = asNum(f.v); return !Number.isNaN(a) && !Number.isNaN(b) && a > b }
    case 'lt': { const a = asNum(raw); const b = asNum(f.v); return !Number.isNaN(a) && !Number.isNaN(b) && a < b }
    case 'before': return !!text && !!want && text < want
    case 'after': return !!text && !!want && text > want
    default: return true
  }
}

export const applyFilters = (rows: DbRow[], filters?: DbFilter[]): DbRow[] =>
  !filters?.length ? rows : rows.filter((r) => filters.every((f) => matchFilter(f, r)))

// ---- sorts -----------------------------------------------------------------------------------

/** Stable multi-key sort. Blank values always sort last, whichever direction is chosen. */
export function applySorts(rows: DbRow[], sorts?: DbSort[]): DbRow[] {
  if (!sorts?.length) return rows
  return rows
    .map((row, i) => ({ row, i }))
    .sort((x, y) => {
      for (const s of sorts) {
        const a = x.row.cells[s.colId]
        const b = y.row.cells[s.colId]
        const ea = asText(a).trim() === ''
        const eb = asText(b).trim() === ''
        if (ea !== eb) return ea ? 1 : -1
        if (ea && eb) continue
        const na = asNum(a)
        const nb = asNum(b)
        const c = !Number.isNaN(na) && !Number.isNaN(nb) ? na - nb : asText(a).localeCompare(asText(b))
        if (c !== 0) return s.dir === 'desc' ? -c : c
      }
      return x.i - y.i // stable
    })
    .map((x) => x.row)
}

/** Rows for a view: filtered then sorted. */
export const viewRows = (db: DbData, view: DbView): DbRow[] =>
  applySorts(applyFilters(db.rows, view.filters), view.sorts)

// ---- grouping (shared by board, and by calendar-by-status) --------------------------------------

export function groupRows(rows: DbRow[], col: DbColumn | undefined): Map<string, DbRow[]> {
  const out = new Map<string, DbRow[]>()
  if (!col) return out
  const keys = [...(col.options ?? []), EMPTY_GROUP]
  for (const k of keys) out.set(k, [])
  for (const r of rows) {
    const k = asText(r.cells[col.id]) || EMPTY_GROUP
    if (!out.has(k)) out.set(k, [])
    out.get(k)!.push(r)
  }
  return out
}

// ---- relations and rollups ----------------------------------------------------------------------

/** Target rows a relation cell points at, skipping ids that no longer resolve. */
export function relatedRows(row: DbRow, relColId: string, target: DbData | undefined): DbRow[] {
  if (!target) return []
  const ids = row.cells[relColId]
  if (!Array.isArray(ids)) return []
  const byId = new Map(target.rows.map((r) => [r.id, r]))
  return ids.map((id) => byId.get(id)).filter((r): r is DbRow => !!r)
}

/**
 * Rollups are computed at render and never stored — so there is no cache to invalidate, no stale
 * value, and the doc JSON gains nothing.
 */
export function rollupValue(col: DbColumn, row: DbRow, target: DbData | undefined): string {
  if (!col.rollupRel) return ''
  const rows = relatedRows(row, col.rollupRel, target)
  const agg: RollupAgg = col.rollupAgg ?? 'count'
  if (agg === 'count') return String(rows.length)
  if (agg === 'list') return rows.map((r) => asText(r.cells[col.rollupCol ?? 'name'])).filter(Boolean).join(', ')
  const nums = rows
    .map((r) => asNum(r.cells[col.rollupCol ?? '']))
    .filter((n) => !Number.isNaN(n)) // a missing target value is skipped, never NaN
  if (!nums.length) return ''
  const out = reduce(nums, agg as Agg)
  return String(Math.round(out * 100) / 100)
}

/**
 * Rows in `source` whose relation column points back at `rowId`. One-way relations with a
 * computed inverse: Notion auto-creates a paired column, which doubles the write path and the
 * schema for no gain here.
 * ponytail: computed inverse only; add a real paired column if two-way editing is ever wanted.
 */
export function backRelations(source: DbData | undefined, targetDocId: string, rowId: string): DbRow[] {
  if (!source) return []
  const cols = source.columns.filter((c) => c.type === 'relation' && c.relDocId === targetDocId)
  if (!cols.length) return []
  return source.rows.filter((r) => cols.some((c) => { const v = r.cells[c.id]; return Array.isArray(v) && v.includes(rowId) }))
}

/** Display text for any cell, including computed rollups. */
export function cellText(col: DbColumn, row: DbRow, target?: DbData): string {
  if (col.type === 'rollup') return rollupValue(col, row, target)
  if (col.type === 'relation') return relatedRows(row, col.id, target).map((r) => asText(r.cells.name)).join(', ')
  return asText(row.cells[col.id])
}

export { asText, asNum }
