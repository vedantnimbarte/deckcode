// Dashboard data layer — pure. Reads a Sheets workbook sheet into a typed table (row 0 = headers,
// formulas evaluated), then filters and aggregates it. Cross-filtering is expressed as `except`:
// a chart on dimension D aggregates rows filtered by every slicer/selection EXCEPT D's own, then
// highlights D's selected values — the standard Power BI cross-filter rule.
import { addr, cellDisplay, colToNum, makeEvaluator, numToCol, type Workbook } from '../sheets/formula.ts'

export type Cellish = string | number
export type Row = Record<string, Cellish>
export type Table = { columns: string[]; rows: Row[] }
export type Agg = 'sum' | 'count' | 'avg' | 'min' | 'max'
export type Filters = Record<string, string[]> // column name -> allowed (display) values

function bounds(cells: Record<string, unknown>): { maxC: number; maxR: number } {
  let maxC = 0, maxR = 0
  for (const k of Object.keys(cells)) {
    const m = /^([A-Za-z]+)(\d+)$/.exec(k)
    if (!m) continue
    maxC = Math.max(maxC, colToNum(m[1]))
    maxR = Math.max(maxR, Number(m[2]) - 1)
  }
  return { maxC, maxR }
}

// Sheet → table. Header names come from row 0 (blank headers get their column letter).
export function readTable(wb: Workbook, sheetId: string): Table {
  const sheet = wb.sheets.find((s) => s.id === sheetId)
  if (!sheet) return { columns: [], rows: [] }
  const ev = makeEvaluator(wb)
  const { maxC, maxR } = bounds(sheet.cells)
  const columns: string[] = []
  const seen = new Set<string>()
  for (let c = 0; c <= maxC; c++) {
    let name = cellDisplay(ev, sheet, addr(c, 0)).trim() || numToCol(c)
    while (seen.has(name)) name += '_' // keep column keys unique
    seen.add(name)
    columns.push(name)
  }
  const rows: Row[] = []
  for (let r = 1; r <= maxR; r++) {
    const row: Row = {}
    let any = false
    for (let c = 0; c <= maxC; c++) {
      const v = ev.value(sheet.name, addr(c, r))
      const val: Cellish = typeof v === 'number' ? v : typeof v === 'object' && v && 'e' in v ? (v as { e: string }).e : String(v ?? '')
      if (val !== '') any = true
      row[columns[c]] = val
    }
    if (any) rows.push(row)
  }
  return { columns, rows }
}

const num = (v: Cellish): number => (typeof v === 'number' ? v : Number(String(v).replace(/[$,%\s]/g, '')))
export const isNumericCol = (rows: Row[], col: string): boolean =>
  rows.length > 0 && rows.every((r) => r[col] === '' || !Number.isNaN(num(r[col])))

export function applyFilters(rows: Row[], filters: Filters, except?: string): Row[] {
  const active = Object.entries(filters).filter(([col, vals]) => col !== except && vals.length)
  if (!active.length) return rows
  return rows.filter((r) => active.every(([col, vals]) => vals.includes(String(r[col]))))
}

function reduce(values: number[], agg: Agg): number {
  if (agg === 'count') return values.length
  const nums = values.filter((n) => !Number.isNaN(n))
  if (!nums.length) return 0
  switch (agg) {
    case 'sum': return nums.reduce((s, n) => s + n, 0)
    case 'avg': return nums.reduce((s, n) => s + n, 0) / nums.length
    case 'min': return Math.min(...nums)
    case 'max': return Math.max(...nums)
  }
}

export type Group = { label: string; value: number }

// Group rows by `dim`, aggregate `measure`. `sort:'desc'` (bar/pie) folds past topN into "Other";
// `sort:'label'` (line/area) keeps natural order and never folds.
export function aggregate(rows: Row[], dim: string, measure: string, agg: Agg, sort: 'desc' | 'label' = 'desc', topN = 12): Group[] {
  const groups = new Map<string, number[]>()
  for (const r of rows) {
    const key = String(r[dim] ?? '')
    const arr = groups.get(key) || []
    arr.push(agg === 'count' ? 1 : num(r[measure]))
    groups.set(key, arr)
  }
  let out: Group[] = [...groups].map(([label, vals]) => ({ label, value: reduce(vals, agg) }))
  if (sort === 'label') {
    const allNum = out.every((g) => !Number.isNaN(Number(g.label)))
    out.sort((a, b) => (allNum ? Number(a.label) - Number(b.label) : a.label.localeCompare(b.label)))
    return out
  }
  out.sort((a, b) => b.value - a.value)
  if (out.length > topN) {
    const head = out.slice(0, topN)
    const rest = out.slice(topN).reduce((s, g) => s + g.value, 0)
    head.push({ label: 'Other', value: rest })
    return head
  }
  return out
}

export const aggregateOne = (rows: Row[], measure: string, agg: Agg): number =>
  reduce(rows.map((r) => (agg === 'count' ? 1 : num(r[measure]))), agg)

export function distinct(rows: Row[], col: string): string[] {
  const set = new Set<string>()
  for (const r of rows) set.add(String(r[col] ?? ''))
  return [...set].filter((v) => v !== '').sort((a, b) => (Number.isNaN(Number(a)) || Number.isNaN(Number(b)) ? a.localeCompare(b) : Number(a) - Number(b)))
}

export const fmtNum = (n: number): string =>
  Math.abs(n) >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 1 }) : Number.isInteger(n) ? String(n) : n.toLocaleString('en-US', { maximumFractionDigits: 2 })
