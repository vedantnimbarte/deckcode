// Public surface of the spreadsheet engine. The implementation moved into ./formula/* and
// ./engine.ts; this file stays as the barrel so its six importers — Grid.tsx, dash/data.ts,
// sheets/store.ts, sheets/import.ts, shell/embed.ts and SharePage.tsx — do not change a line.
//
// What changed behind it:
//   · a tokenizer + AST replaced the parse-while-evaluating pass, so formulas are parsed once
//   · ranges carry width×height (Matrix), which is what makes VLOOKUP/INDEX/FILTER expressible
//   · arguments are thunks, so IF no longer evaluates both branches
//   · errors are values and propagate through aggregation instead of being silently dropped
//   · a dependency graph in ./engine.ts recomputes only what an edit actually affected
//
// ponytail: whole-row references (1:1) are not parsed — whole-column A:A is, and is the form
// people actually write. Add rows if a real sheet ever needs them.

export type { NumFmt, CellFormat, Cell, Sheet, Workbook } from './types.ts'
export type { CellErr, Scalar, Matrix, Value } from './formula/values.ts'
export { colToNum, numToCol, addr } from './formula/parse.ts'
export { translateFormula } from './formula/translate.ts'
export { Engine, getEngine, dropEngine } from './engine.ts'

import { Engine } from './engine.ts'
import { isErr, isMatrix, type Scalar, type Value } from './formula/values.ts'
import type { CellFormat, NumFmt, Sheet, Workbook } from './types.ts'

/** Back-compat alias. `Val` was scalar-only, which is still what callers read. */
export type Val = Scalar

export type Evaluator = { value: (sheet: string, a1: string) => Scalar }

/**
 * A throwaway evaluator over one workbook snapshot — the original entry point, still used by
 * tests, SharePage and dash/data.ts. Long-lived UI should use `getEngine(wb)` instead, which
 * keeps its cache across edits.
 */
export function makeEvaluator(wb: Workbook): Evaluator {
  const engine = new Engine().sync(wb)
  return { value: (s, a1) => engine.value(s, a1) }
}

// ---- display ---------------------------------------------------------------------------------

export function formatVal(v: Value, f?: CellFormat): string {
  if (isMatrix(v)) return formatVal(v.v[0] ?? '', f)
  if (isErr(v)) return v.e
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
  if (typeof v === 'number') return formatNum(v, f?.num)
  return v
}

export function formatNum(n: number, fmt?: NumFmt): string {
  if (!Number.isFinite(n)) return String(n)
  switch (fmt) {
    case 'int': return Math.round(n).toLocaleString('en-US')
    case '1dp': return n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
    case '2dp': return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    case 'comma': return n.toLocaleString('en-US')
    case 'usd': return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
    case 'pct': return (n * 100).toLocaleString('en-US', { maximumFractionDigits: 2 }) + '%'
    case 'date': return serialToIsoSafe(n)
    default: return String(n)
  }
}

// Dates are ISO strings in cells; a computed serial only becomes a date again on request.
function serialToIsoSafe(n: number): string {
  const ms = Date.UTC(1899, 11, 30) + Math.round(n) * 86400000
  const d = new Date(ms)
  return Number.isNaN(d.getTime())
    ? String(n)
    : `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
}

/** Display string for any cell, applying the number format to bare numeric literals too. */
export function cellDisplay(ev: Evaluator, sheet: Sheet, a1: string): string {
  const cell = sheet.cells[a1]
  if (cell?.v.startsWith('=')) return formatVal(ev.value(sheet.name, a1), cell.f)
  if (!cell || cell.v === '') {
    // The cell may be covered by a neighbour's spilled array.
    const spilled = ev.value(sheet.name, a1)
    return spilled === '' ? '' : formatVal(spilled, cell?.f)
  }
  const n = Number(cell.v)
  if (cell.v.trim() !== '' && !Number.isNaN(n) && cell.f?.num) return formatNum(n, cell.f.num)
  return cell.v
}

export const isNumeric = (raw: string): boolean => raw.trim() !== '' && !Number.isNaN(Number(raw))
