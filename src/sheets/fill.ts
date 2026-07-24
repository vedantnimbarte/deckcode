// Fill-drag and copy-fill. Formulas go through translateFormula so relative refs shift and
// $-pinned ones don't — which is exactly why the tokenizer had to land before this.

import { addr } from './formula/parse.ts'
import { translateFormula } from './formula/translate.ts'
import { dateToSerial, serialToIso } from './formula/values.ts'
import type { Cell, Sheet } from './types.ts'
import type { Rect } from './condFormat.ts'

const TRAILING_NUM = /^(.*?)(\d+)$/

/**
 * Extend a source run to `count` values.
 * Two or more numbers set a step; a lone number repeats (matching Sheets' plain drag);
 * dates step by day; text with a trailing number increments it; anything else cycles.
 */
export function fillSeries(src: string[], count: number): string[] {
  const out: string[] = []
  if (!src.length || count <= 0) return out

  const nums = src.map((s) => (s.trim() === '' ? NaN : Number(s)))
  const allNums = nums.every((n) => !Number.isNaN(n))

  if (allNums && src.length >= 2) {
    const step = nums[1] - nums[0]
    for (let i = 0; i < count; i++) out.push(String(nums[nums.length - 1] + step * (i + 1)))
    return out
  }

  const serials = src.map((s) => dateToSerial(s.trim()))
  if (serials.every((s) => s !== null)) {
    const list = serials as number[]
    const step = list.length >= 2 ? list[1] - list[0] : 1
    for (let i = 0; i < count; i++) out.push(serialToIso(list[list.length - 1] + step * (i + 1)))
    return out
  }

  if (src.length === 1) {
    const m = TRAILING_NUM.exec(src[0])
    if (m && !allNums) {
      const width = m[2].length
      const start = Number(m[2])
      for (let i = 0; i < count; i++) out.push(m[1] + String(start + i + 1).padStart(width, '0'))
      return out
    }
  }

  for (let i = 0; i < count; i++) out.push(src[i % src.length])
  return out
}

/**
 * Cell writes for dragging `src` over `dst`. Returns entries for setCells so the whole fill is
 * one copy of the cells record rather than one per cell.
 */
export function fillEntries(sheet: Sheet, src: Rect, dst: Rect): [string, Partial<Cell> | undefined][] {
  const out: [string, Partial<Cell> | undefined][] = []
  const srcW = src.c1 - src.c0 + 1
  const srcH = src.r1 - src.r0 + 1
  const down = dst.r1 > src.r1 || dst.r0 < src.r0
  const across = dst.c1 > src.c1 || dst.c0 < src.c0
  if (!down && !across) return out

  const readRun = (fixed: number, vertical: boolean): string[] =>
    Array.from({ length: vertical ? srcH : srcW }, (_, i) =>
      sheet.cells[vertical ? addr(fixed, src.r0 + i) : addr(src.c0 + i, fixed)]?.v ?? '',
    )

  if (down) {
    const rows = dst.r1 - src.r1
    if (rows <= 0) return out
    for (let c = src.c0; c <= src.c1; c++) {
      const run = readRun(c, true)
      const formulas = run.some((v) => v.startsWith('='))
      const series = formulas ? [] : fillSeries(run, rows)
      for (let i = 0; i < rows; i++) {
        const r = src.r1 + 1 + i
        const from = run[i % run.length]
        const v = formulas
          ? translateFormula(from, 0, r - (src.r0 + (i % srcH)))
          : series[i]
        out.push([addr(c, r), { v }])
      }
    }
    return out
  }

  const cols = dst.c1 - src.c1
  if (cols <= 0) return out
  for (let r = src.r0; r <= src.r1; r++) {
    const run = readRun(r, false)
    const formulas = run.some((v) => v.startsWith('='))
    const series = formulas ? [] : fillSeries(run, cols)
    for (let i = 0; i < cols; i++) {
      const c = src.c1 + 1 + i
      const from = run[i % run.length]
      const v = formulas ? translateFormula(from, c - (src.c0 + (i % srcW)), 0) : series[i]
      out.push([addr(c, r), { v }])
    }
  }
  return out
}
