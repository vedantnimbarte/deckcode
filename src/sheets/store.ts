// Workbook registry. An index lives in localStorage (dc:sheets:index); each workbook's full
// data lives under dc:sheet:<id> so editing one book doesn't rewrite them all. In dev every save
// mirrors to sheets/<id>.json via /api/sheets (git/versioning), matching the Docs store.
// ponytail: localStorage caps ~5MB total — fine for typical sheets; move to IndexedDB if a user
// imports a huge workbook and hits QuotaExceededError.
import type { Cell, CellFormat, Sheet, Workbook } from './formula.ts'
import { queue } from '../shell/sync.ts'

export type WorkbookMeta = { id: string; name: string; updatedAt: number; sheets: number; fav?: boolean; folder?: string }

const INDEX = 'dc:sheets:index'
const blobKey = (id: string) => `dc:sheet:${id}`
const uid = () => (crypto.randomUUID?.() || `s${Math.random().toString(36).slice(2)}${Date.now()}`)

export function loadIndex(): WorkbookMeta[] {
  try { const l = JSON.parse(localStorage.getItem(INDEX) || '[]'); return Array.isArray(l) ? l : [] } catch { return [] }
}
const saveIndex = (l: WorkbookMeta[]) => localStorage.setItem(INDEX, JSON.stringify(l))

export function getWorkbook(id: string): Workbook | undefined {
  try { const s = localStorage.getItem(blobKey(id)); return s ? JSON.parse(s) : undefined } catch { return undefined }
}

function persist(wb: Workbook) {
  queue('sheet', wb.id)
  if (!import.meta.env.DEV) return
  fetch('/api/sheets', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ workbook: wb }) }).catch(() => {})
}
function persistDelete(id: string) {
  queue('sheet', id, 'del')
  if (!import.meta.env.DEV) return
  fetch('/api/sheets', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ del: id }) }).catch(() => {})
}

// Write a workbook (blob + index entry), bump updatedAt, mirror to disk. Returns the stamped book.
export function saveWorkbook(wb: Workbook): Workbook {
  const stamped = { ...wb, updatedAt: Date.now() }
  localStorage.setItem(blobKey(wb.id), JSON.stringify(stamped))
  const index = loadIndex()
  const meta: WorkbookMeta = { id: wb.id, name: wb.name, updatedAt: stamped.updatedAt, sheets: wb.sheets.length, fav: wb.fav }
  const i = index.findIndex((m) => m.id === wb.id)
  if (i >= 0) index[i] = meta
  else index.unshift(meta)
  saveIndex(index)
  persist(stamped)
  return stamped
}

export function blankSheet(name: string, rows = 100, cols = 26): Sheet {
  return { id: uid(), name, rows, cols, cells: {} }
}

export function newWorkbook(name = 'Untitled workbook', sheets?: Sheet[]): Workbook {
  const wb: Workbook = { id: uid(), name, updatedAt: Date.now(), sheets: sheets?.length ? sheets : [blankSheet('Sheet1')] }
  return saveWorkbook(wb)
}

export function removeWorkbook(id: string) {
  localStorage.removeItem(blobKey(id))
  saveIndex(loadIndex().filter((m) => m.id !== id))
  persistDelete(id)
}

export function toggleFav(id: string): WorkbookMeta[] {
  const index = loadIndex()
  const m = index.find((x) => x.id === id)
  if (m) { m.fav = !m.fav; saveIndex(index); const wb = getWorkbook(id); if (wb) localStorage.setItem(blobKey(id), JSON.stringify({ ...wb, fav: m.fav })) }
  return index
}
export function setFolder(id: string, folder: string | undefined): WorkbookMeta[] {
  const index = loadIndex()
  const m = index.find((x) => x.id === id)
  if (m) { m.folder = folder; saveIndex(index) }
  return index
}

// ---- immutable cell/sheet edits (callers persist via saveWorkbook) ----
export function setCell(wb: Workbook, sheetId: string, a1: string, patch: Partial<Cell>): Workbook {
  return mapSheet(wb, sheetId, (s) => {
    const prev = s.cells[a1] || { v: '' }
    const next: Cell = { ...prev, ...patch }
    const cells = { ...s.cells }
    if ((next.v === '' || next.v == null) && !next.f) delete cells[a1]
    else cells[a1] = next
    return { ...s, cells }
  })
}
/**
 * Write many cells in ONE copy of the cells record. setCell in a loop was O(n·cells) — it
 * shallow-copied the whole record per cell — which is what made clear, replace-all, paste and
 * fill slow on large sheets. Passing `undefined` as the patch clears the cell.
 */
export function setCells(wb: Workbook, sheetId: string, entries: [string, Partial<Cell> | undefined][]): Workbook {
  if (!entries.length) return wb
  return mapSheet(wb, sheetId, (s) => {
    const cells = { ...s.cells }
    for (const [a1, patch] of entries) {
      if (!patch) { delete cells[a1]; continue }
      const next: Cell = { ...(cells[a1] || { v: '' }), ...patch }
      if ((next.v === '' || next.v == null) && !next.f) delete cells[a1]
      else cells[a1] = next
    }
    return { ...s, cells }
  })
}

export const setFreeze = (wb: Workbook, sheetId: string, freeze: { rows: number; cols: number }): Workbook =>
  mapSheet(wb, sheetId, (s) => ({ ...s, freeze: freeze.rows || freeze.cols ? freeze : undefined }))

export const setCF = (wb: Workbook, sheetId: string, cf: Sheet['cf']): Workbook =>
  mapSheet(wb, sheetId, (s) => ({ ...s, cf: cf && cf.length ? cf : undefined }))

export const setPivots = (wb: Workbook, sheetId: string, pivots: Sheet['pivots']): Workbook =>
  mapSheet(wb, sheetId, (s) => ({ ...s, pivots: pivots && pivots.length ? pivots : undefined }))

export const setCharts = (wb: Workbook, sheetId: string, charts: Sheet['charts']): Workbook =>
  mapSheet(wb, sheetId, (s) => ({ ...s, charts: charts && charts.length ? charts : undefined }))

export function setFormat(wb: Workbook, sheetId: string, a1s: string[], patch: Partial<CellFormat>): Workbook {
  return mapSheet(wb, sheetId, (s) => {
    const cells = { ...s.cells }
    for (const a1 of a1s) {
      const prev = cells[a1] || { v: '' }
      const f = { ...prev.f, ...patch }
      // drop falsy toggles to keep cells sparse
      for (const k of Object.keys(f) as (keyof CellFormat)[]) if (!f[k]) delete f[k]
      cells[a1] = { ...prev, f: Object.keys(f).length ? f : undefined }
      if (cells[a1].v === '' && !cells[a1].f) delete cells[a1]
    }
    return { ...s, cells }
  })
}
export const mapSheet = (wb: Workbook, sheetId: string, fn: (s: Sheet) => Sheet): Workbook => ({
  ...wb,
  sheets: wb.sheets.map((s) => (s.id === sheetId ? fn(s) : s)),
})
export const addSheet = (wb: Workbook): Workbook => ({ ...wb, sheets: [...wb.sheets, blankSheet(uniqueName(wb, 'Sheet'))] })
export const removeSheet = (wb: Workbook, sheetId: string): Workbook =>
  wb.sheets.length <= 1 ? wb : { ...wb, sheets: wb.sheets.filter((s) => s.id !== sheetId) }
export const renameSheet = (wb: Workbook, sheetId: string, name: string): Workbook =>
  mapSheet(wb, sheetId, (s) => ({ ...s, name: name.trim() || s.name }))

function uniqueName(wb: Workbook, base: string): string {
  const taken = new Set(wb.sheets.map((s) => s.name))
  for (let i = wb.sheets.length + 1; ; i++) if (!taken.has(`${base}${i}`)) return `${base}${i}`
}

export function editedLabel(ts: number): string {
  const s = Math.max(0, (Date.now() - ts) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  const d = Math.floor(s / 86400)
  return d < 7 ? `${d}d ago` : new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}
