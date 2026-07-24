// Conditional formatting. The payload is a plain `CellFormat` — the very same type the toolbar
// already writes — so the grid's existing inline style object renders a rule with no changes to
// the style code at all. The whole feature is one helper injected between cellDisplay() and the
// style object.

import { colToNum } from './formula/parse.ts'
import type { CellFormat, CondFormat, CondRule, Sheet } from './types.ts'

const CELL = /^\$?([A-Za-z]{1,3})\$?(\d+)$/

export type Rect = { c0: number; r0: number; c1: number; r1: number }

/** 'A2:D200' or 'B7' → a rectangle. Returns null for anything unparseable. */
export function parseRange(range: string): Rect | null {
  const [a, b] = range.split(':')
  const ma = CELL.exec((a || '').trim())
  if (!ma) return null
  const mb = b ? CELL.exec(b.trim()) : ma
  if (!mb) return null
  const c0 = colToNum(ma[1])
  const r0 = Number(ma[2]) - 1
  const c1 = colToNum(mb[1])
  const r1 = Number(mb[2]) - 1
  return { c0: Math.min(c0, c1), c1: Math.max(c0, c1), r0: Math.min(r0, r1), r1: Math.max(r0, r1) }
}

export const inRect = (rect: Rect, c: number, r: number): boolean =>
  c >= rect.c0 && c <= rect.c1 && r >= rect.r0 && r <= rect.r1

const asNum = (s: string): number => {
  const n = Number(String(s).replace(/[$,%\s]/g, ''))
  return Number.isNaN(n) ? NaN : n
}

/** Does one rule fire for a cell's displayed value? */
export function matches(rule: CondRule, display: string, formula?: (rule: CondRule) => boolean): boolean {
  const v = display ?? ''
  switch (rule.op) {
    case 'empty': return v.trim() === ''
    case 'notempty': return v.trim() !== ''
    case 'contains': return v.toLowerCase().includes(String(rule.v ?? '').toLowerCase())
    case 'eq': return v.toLowerCase() === String(rule.v ?? '').toLowerCase()
    case 'ne': return v.toLowerCase() !== String(rule.v ?? '').toLowerCase()
    case 'gt': { const a = asNum(v); const b = asNum(String(rule.v ?? '')); return !Number.isNaN(a) && !Number.isNaN(b) && a > b }
    case 'lt': { const a = asNum(v); const b = asNum(String(rule.v ?? '')); return !Number.isNaN(a) && !Number.isNaN(b) && a < b }
    case 'between': {
      const a = asNum(v)
      const lo = asNum(String(rule.v ?? ''))
      const hi = asNum(String(rule.v2 ?? ''))
      return !Number.isNaN(a) && !Number.isNaN(lo) && !Number.isNaN(hi) && a >= Math.min(lo, hi) && a <= Math.max(lo, hi)
    }
    case 'formula': return formula ? formula(rule) : false
    default: return false
  }
}

/**
 * Merged format from every rule covering a cell, later rules winning — then the cell's own
 * format is layered on top by the caller, so an explicit user choice always beats a rule.
 */
export function cfFormat(
  sheet: Pick<Sheet, 'cf'>,
  c: number,
  r: number,
  display: string,
  formula?: (rule: CondRule, a1: { c: number; r: number }) => boolean,
): CellFormat | undefined {
  const rules = sheet.cf
  if (!rules?.length) return undefined
  let out: CellFormat | undefined
  for (const rule of rules) {
    const rect = parseRange(rule.range)
    if (!rect || !inRect(rect, c, r)) continue
    if (!matches(rule.when, display, formula ? (w) => formula(w, { c, r }) : undefined)) continue
    out = { ...out, ...rule.then }
  }
  return out
}

export const newRule = (range: string): CondFormat => ({
  id: `cf${Math.random().toString(36).slice(2, 8)}`,
  range,
  when: { op: 'gt', v: '0' },
  then: { fill: '#e9efe6' },
})
