// The value model. The old engine's range type was a flat `Val[]` with no dimensions, which is
// why VLOOKUP/INDEX/MATCH/FILTER/SORT could not be written at all — a function could not tell a
// 2-column range from a 6-cell one. `Matrix` carries w×h, and that one type unblocks all of them.
//
// Errors are values here, never exceptions. The old engine had two mechanisms (a thrown
// FormulaError and returned {e}) and its aggregation helper silently dropped errors, so
// =SUM(A1:A3) over a #REF! returned a number. Now they propagate.

export type CellErr = { e: string }
export type Scalar = number | string | boolean | CellErr
export type Matrix = { w: number; h: number; v: Scalar[] } // row-major, length w*h
export type Value = Scalar | Matrix

export const ERR = {
  ref: { e: '#REF!' } as CellErr,
  value: { e: '#VALUE!' } as CellErr,
  div0: { e: '#DIV/0!' } as CellErr,
  name: { e: '#NAME?' } as CellErr,
  circ: { e: '#CIRC!' } as CellErr,
  na: { e: '#N/A' } as CellErr,
  num: { e: '#NUM!' } as CellErr,
  spill: { e: '#SPILL!' } as CellErr,
  error: { e: '#ERROR!' } as CellErr,
  args: { e: '#N/A' } as CellErr, // wrong arity reads as #N/A, matching Sheets
}

export const isErr = (v: unknown): v is CellErr =>
  typeof v === 'object' && v !== null && 'e' in (v as CellErr)
export const isMatrix = (v: Value): v is Matrix =>
  typeof v === 'object' && v !== null && 'w' in (v as Matrix) && 'v' in (v as Matrix)

export const mat = (w: number, h: number, v: Scalar[]): Matrix => ({ w, h, v })
export const rowOf = (v: Scalar[]): Matrix => mat(v.length, 1, v)
export const colOf = (v: Scalar[]): Matrix => mat(1, v.length, v)

/** Collapse to a single value — a matrix yields its top-left, matching the old `scalar()`. */
export const first = (v: Value | undefined): Scalar =>
  v === undefined ? '' : isMatrix(v) ? (v.v[0] ?? '') : v

/** Every scalar in a value, row-major. */
export const cellsOf = (v: Value): Scalar[] => (isMatrix(v) ? v.v : [v])

/** Read a matrix cell by 0-based column/row. */
export const at = (m: Matrix, c: number, r: number): Scalar =>
  c < 0 || r < 0 || c >= m.w || r >= m.h ? ERR.ref : (m.v[r * m.w + c] ?? '')

/** Promote anything to a matrix so shape-taking code has one path. */
export const asMatrix = (v: Value): Matrix => (isMatrix(v) ? v : mat(1, 1, [v]))

/** First error anywhere in the arguments, or null. Used to propagate instead of swallow. */
export function firstErr(vals: Value[]): CellErr | null {
  for (const v of vals) for (const s of cellsOf(v)) if (isErr(s)) return s
  return null
}

// ---- dates -------------------------------------------------------------------------------
// Dates stay ISO strings on disk and on screen — switching cells to serial numbers would break
// every existing sheet and dash/data.ts, which reads raw values. Instead only the *numeric
// coercion* understands them, which is enough for =A1+1 and every date function.
// ponytail: ISO strings with a serial coercion, not true serial storage. Switch to real serials
// only if time-of-day arithmetic is ever needed.

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const EPOCH = Date.UTC(1899, 11, 30) // Excel/Sheets serial origin
const DAY = 86400000

export const isDateStr = (s: string): boolean => DATE_RE.test(s)
export function dateToSerial(s: string): number | null {
  const m = DATE_RE.exec(s)
  if (!m) return null
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return Number.isNaN(t) ? null : Math.round((t - EPOCH) / DAY)
}
export const serialToDate = (n: number): Date => new Date(EPOCH + Math.round(n) * DAY)
const pad2 = (n: number) => String(n).padStart(2, '0')
export const isoDate = (d: Date): string =>
  `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
export const serialToIso = (n: number): string => isoDate(serialToDate(n))

// ---- coercion ----------------------------------------------------------------------------

export function toNum(v: Scalar): number | CellErr {
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return v ? 1 : 0
  if (isErr(v)) return v
  if (v === '') return 0
  const d = dateToSerial(v)
  if (d !== null) return d
  const n = Number(v)
  return Number.isNaN(n) ? ERR.value : n
}

export function toStr(v: Scalar): string {
  if (isErr(v)) return v.e
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
  return String(v)
}

export const truthy = (v: Scalar): boolean =>
  typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : isErr(v) ? false : v !== '' && v !== '0'

/** Numeric coercion that short-circuits to an error value rather than throwing. */
export function num(v: Scalar): number | CellErr {
  const n = toNum(v)
  return n
}

/** Sort/compare ordering shared by comparisons, MATCH and SORT. */
export function compare(a: Scalar, b: Scalar): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (typeof a === 'boolean' || typeof b === 'boolean') {
    const x = truthy(a) ? 1 : 0
    const y = truthy(b) ? 1 : 0
    return x - y
  }
  const na = typeof a === 'string' ? dateToSerial(a) : null
  const nb = typeof b === 'string' ? dateToSerial(b) : null
  if (na !== null && nb !== null) return na - nb
  return toStr(a).localeCompare(toStr(b))
}

/** Numbers that came from cells, skipping blanks. Errors are the caller's problem via firstErr. */
export function numsOf(vals: Value[]): number[] {
  const out: number[] = []
  for (const v of vals)
    for (const s of cellsOf(v)) {
      if (s === '' || isErr(s)) continue
      const n = toNum(s)
      if (!isErr(n)) out.push(n)
    }
  return out
}

/**
 * Lift a scalar function over matrix arguments: 1×n / m×1 / m×n broadcast elementwise.
 * This is why =UPPER(A1:A10) and =A1:A10*B1:B10 need no per-function code.
 */
export function broadcast(args: Value[], fn: (xs: Scalar[]) => Scalar): Value {
  let w = 1
  let h = 1
  for (const a of args) {
    if (!isMatrix(a)) continue
    w = Math.max(w, a.w)
    h = Math.max(h, a.h)
  }
  if (w === 1 && h === 1) return fn(args.map(first))
  const out: Scalar[] = new Array(w * h)
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) {
      const xs = args.map((a) => {
        if (!isMatrix(a)) return a
        // a 1-wide or 1-tall operand repeats along that axis
        const ac = a.w === 1 ? 0 : c
        const ar = a.h === 1 ? 0 : r
        return ac >= a.w || ar >= a.h ? ERR.na : at(a, ac, ar)
      })
      out[r * w + c] = fn(xs)
    }
  return mat(w, h, out)
}
