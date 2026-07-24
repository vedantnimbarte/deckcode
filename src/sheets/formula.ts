// Spreadsheet formula engine. Pure — no DOM, no storage. Supports:
//   literals · A1 refs · A1:B3 ranges · cross-sheet refs (Sheet2.A1 or Sheet2!A1)
//   operators + - * / ^ % and comparisons = <> < > <= >=
//   ~15 functions (SUM, AVERAGE, IF, …) · cycle detection (#CIRC)
// Recompute strategy is evaluate-on-demand with a per-pass memo, so cell order and
// dependencies just work. ponytail: recompute is memoised per Evaluator; rebuild the
// Evaluator when the workbook changes. Swap in a real engine (hyperformula) only if the
// function set below proves too small.

export type NumFmt = 'gen' | 'int' | '1dp' | '2dp' | 'usd' | 'pct' | 'comma'
export type CellFormat = { b?: boolean; i?: boolean; a?: 'l' | 'c' | 'r'; num?: NumFmt; fill?: string; color?: string }
export type Cell = { v: string; f?: CellFormat }
export type Sheet = { id: string; name: string; rows: number; cols: number; cells: Record<string, Cell>; colW?: Record<number, number> }
export type Workbook = { id: string; name: string; sheets: Sheet[]; updatedAt: number; fav?: boolean }

export type CellErr = { e: string }
export type Val = number | string | boolean | CellErr
const isErr = (v: unknown): v is CellErr => typeof v === 'object' && v !== null && 'e' in v

// ---- A1 addressing ----
export function colToNum(letters: string): number {
  let n = 0
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}
export function numToCol(n: number): string {
  let s = ''
  n += 1
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26) }
  return s
}
export const addr = (c: number, r: number): string => `${numToCol(c)}${r + 1}`
const CELL_RE = /^([A-Za-z]{1,3})(\d+)$/
function parseA1(s: string): { c: number; r: number } | null {
  const m = CELL_RE.exec(s)
  return m ? { c: colToNum(m[1]), r: Number(m[2]) - 1 } : null
}

// ---- coercion ----
function toNum(v: Val): number | CellErr {
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return v ? 1 : 0
  if (isErr(v)) return v
  if (v === '') return 0
  const n = Number(v)
  return Number.isNaN(n) ? { e: '#VALUE!' } : n
}
function toStr(v: Val): string {
  if (isErr(v)) return v.e
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
  return String(v)
}
const truthy = (v: Val): boolean => (typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : v !== '' && v !== '0')

// ---- functions ----
type Arg = Val | Val[]
const flat = (args: Arg[]): Val[] => args.flatMap((a) => (Array.isArray(a) ? a : [a]))
const nums = (args: Arg[]): number[] => flat(args).filter((v) => v !== '' && !isErr(v)).map((v) => Number(toNum(v))).filter((n) => !Number.isNaN(n))

const FUNCS: Record<string, (args: Arg[]) => Val> = {
  SUM: (a) => nums(a).reduce((s, n) => s + n, 0),
  AVERAGE: (a) => { const n = nums(a); return n.length ? n.reduce((s, x) => s + x, 0) / n.length : { e: '#DIV/0!' } },
  AVG: (a) => FUNCS.AVERAGE(a),
  MIN: (a) => { const n = nums(a); return n.length ? Math.min(...n) : 0 },
  MAX: (a) => { const n = nums(a); return n.length ? Math.max(...n) : 0 },
  COUNT: (a) => nums(a).length,
  COUNTA: (a) => flat(a).filter((v) => v !== '' && !isErr(v)).length,
  ROUND: (a) => { const n = Number(toNum(scalar(a[0]))); const d = a[1] != null ? Number(toNum(scalar(a[1]))) : 0; const p = 10 ** d; return Math.round(n * p) / p },
  ABS: (a) => Math.abs(Number(toNum(scalar(a[0])))),
  SQRT: (a) => Math.sqrt(Number(toNum(scalar(a[0])))),
  POWER: (a) => Number(toNum(scalar(a[0]))) ** Number(toNum(scalar(a[1]))),
  MOD: (a) => { const d = Number(toNum(scalar(a[1]))); return d === 0 ? { e: '#DIV/0!' } : Number(toNum(scalar(a[0]))) % d },
  IF: (a) => (truthy(scalar(a[0])) ? scalar(a[1]) : a[2] != null ? scalar(a[2]) : false),
  AND: (a) => flat(a).every(truthy),
  OR: (a) => flat(a).some(truthy),
  NOT: (a) => !truthy(scalar(a[0])),
  CONCAT: (a) => flat(a).map(toStr).join(''),
  CONCATENATE: (a) => FUNCS.CONCAT(a),
  LEN: (a) => toStr(scalar(a[0])).length,
  LEFT: (a) => toStr(scalar(a[0])).slice(0, a[1] != null ? Number(toNum(scalar(a[1]))) : 1),
  RIGHT: (a) => { const s = toStr(scalar(a[0])); const n = a[1] != null ? Number(toNum(scalar(a[1]))) : 1; return s.slice(s.length - n) },
  UPPER: (a) => toStr(scalar(a[0])).toUpperCase(),
  LOWER: (a) => toStr(scalar(a[0])).toLowerCase(),
  TRIM: (a) => toStr(scalar(a[0])).trim(),
  MID: (a) => { const s = toStr(scalar(a[0])); const start = Number(toNum(scalar(a[1]))) - 1; const len = Number(toNum(scalar(a[2]))); return s.slice(Math.max(0, start), Math.max(0, start) + len) },
  SUBSTITUTE: (a) => toStr(scalar(a[0])).split(toStr(scalar(a[1]))).join(toStr(scalar(a[2]))),
  PROPER: (a) => toStr(scalar(a[0])).replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase()),
  INT: (a) => Math.floor(Number(toNum(scalar(a[0])))),
  CEILING: (a) => Math.ceil(Number(toNum(scalar(a[0])))),
  FLOOR: (a) => Math.floor(Number(toNum(scalar(a[0])))),
  ROUNDUP: (a) => { const p = 10 ** (a[1] != null ? Number(toNum(scalar(a[1]))) : 0); return Math.ceil(Number(toNum(scalar(a[0]))) * p) / p },
  ROUNDDOWN: (a) => { const p = 10 ** (a[1] != null ? Number(toNum(scalar(a[1]))) : 0); return Math.trunc(Number(toNum(scalar(a[0]))) * p) / p },
  MEDIAN: (a) => { const n = nums(a).sort((x, y) => x - y); if (!n.length) return 0; const m = Math.floor(n.length / 2); return n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2 },
  IFERROR: (a) => (isErr(scalar(a[0])) ? scalar(a[1]) : scalar(a[0])),
  YEAR: (a) => dpart(a[0], (d) => d.getFullYear()),
  MONTH: (a) => dpart(a[0], (d) => d.getMonth() + 1),
  DAY: (a) => dpart(a[0], (d) => d.getDate()),
  WEEKDAY: (a) => dpart(a[0], (d) => d.getDay() + 1),
  TODAY: () => isoDate(new Date()),
  NOW: () => new Date().toISOString().slice(0, 16).replace('T', ' '),
  DATE: (a) => isoDate(new Date(Number(toNum(scalar(a[0]))), Number(toNum(scalar(a[1]))) - 1, Number(toNum(scalar(a[2]))))),
}
const pad2 = (n: number) => String(n).padStart(2, '0')
const isoDate = (d: Date): string => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
function dpart(a: Arg | undefined, get: (d: Date) => number): Val {
  const d = new Date(toStr(scalar(a)))
  return Number.isNaN(d.getTime()) ? { e: '#VALUE!' } : get(d)
}
const scalar = (a: Arg | undefined): Val => (a === undefined ? '' : Array.isArray(a) ? (a[0] ?? '') : a)

// ---- evaluator ----
export type Evaluator = { value: (sheet: string, a1: string) => Val }

export function makeEvaluator(wb: Workbook): Evaluator {
  const byName = new Map(wb.sheets.map((s) => [s.name.toLowerCase(), s]))
  const memo = new Map<string, Val>()

  function value(sheetName: string, a1: string, visiting: Set<string> = new Set()): Val {
    const sheet = byName.get(sheetName.toLowerCase())
    if (!sheet) return { e: '#REF!' }
    const key = `${sheet.name}!${a1}`
    if (memo.has(key)) return memo.get(key)!
    if (visiting.has(key)) return { e: '#CIRC!' }
    const raw = sheet.cells[a1]?.v ?? ''
    let out: Val
    if (raw.startsWith('=')) {
      visiting.add(key)
      try { out = evalExpr(raw.slice(1), sheet, visiting) } catch (err) { out = { e: err instanceof FormulaError ? err.code : '#ERROR!' } }
      visiting.delete(key)
    } else {
      out = literal(raw)
    }
    memo.set(key, out)
    return out
  }

  function literal(raw: string): Val {
    if (raw === '') return ''
    const n = Number(raw)
    return raw.trim() !== '' && !Number.isNaN(n) ? n : raw
  }

  function refValue(sheet: Sheet, sheetQual: string | null, a1: string, visiting: Set<string>): Val {
    const target = sheetQual ? byName.get(sheetQual.toLowerCase()) : sheet
    if (!target) return { e: '#REF!' }
    return value(target.name, a1, visiting)
  }
  function rangeValues(sheet: Sheet, sheetQual: string | null, from: string, to: string, visiting: Set<string>): Val[] {
    const target = sheetQual ? byName.get(sheetQual.toLowerCase()) : sheet
    if (!target) return [{ e: '#REF!' }]
    const a = parseA1(from), b = parseA1(to)
    if (!a || !b) return [{ e: '#REF!' }]
    const out: Val[] = []
    for (let r = Math.min(a.r, b.r); r <= Math.max(a.r, b.r); r++)
      for (let c = Math.min(a.c, b.c); c <= Math.max(a.c, b.c); c++) out.push(value(target.name, addr(c, r), visiting))
    return out
  }

  // recursive-descent parser over the formula body
  function evalExpr(src: string, sheet: Sheet, visiting: Set<string>): Val {
    let i = 0
    const ws = () => { while (i < src.length && /\s/.test(src[i])) i++ }
    const peek = () => { ws(); return src[i] }

    const parseCompare = (): Arg => {
      let left = parseAdd()
      ws()
      const two = src.slice(i, i + 2)
      let op = ''
      if (two === '<=' || two === '>=' || two === '<>') { op = two; i += 2 }
      else if (peek() === '=' || peek() === '<' || peek() === '>') { op = src[i]; i++ }
      if (op) {
        const right = scalar(parseAdd())
        const l = scalar(left)
        const cmp = compare(l, right)
        left = op === '=' ? cmp === 0 : op === '<>' ? cmp !== 0 : op === '<' ? cmp < 0 : op === '>' ? cmp > 0 : op === '<=' ? cmp <= 0 : cmp >= 0
      }
      return left
    }
    const parseAdd = (): Arg => {
      let left = parseMul()
      for (;;) { ws(); const op = src[i]; if (op !== '+' && op !== '-') break; i++; const r = num(scalar(parseMul())); left = op === '+' ? num(scalar(left)) + r : num(scalar(left)) - r }
      return left
    }
    const parseMul = (): Arg => {
      let left = parsePow()
      for (;;) { ws(); const op = src[i]; if (op !== '*' && op !== '/') break; i++; const r = num(scalar(parsePow())); if (op === '/' && r === 0) throw new FormulaError('#DIV/0!'); left = op === '*' ? num(scalar(left)) * r : num(scalar(left)) / r }
      return left
    }
    const parsePow = (): Arg => {
      let left = parseUnary()
      ws()
      if (src[i] === '^') { i++; left = num(scalar(left)) ** num(scalar(parsePow())) }
      else if (src[i] === '%') { i++; left = num(scalar(left)) / 100 }
      return left
    }
    const parseUnary = (): Arg => { ws(); if (src[i] === '-') { i++; return -num(scalar(parseUnary())) } if (src[i] === '+') { i++; return parseUnary() } return parsePrimary() }

    const parsePrimary = (): Arg => {
      ws()
      const ch = src[i]
      if (ch === '(') { i++; const v = parseCompare(); ws(); if (src[i] === ')') i++; return v }
      if (ch === '"') { i++; let s = ''; while (i < src.length && src[i] !== '"') s += src[i++]; i++; return s }
      if (/[0-9.]/.test(ch)) { let s = ''; while (i < src.length && /[0-9.]/.test(src[i])) s += src[i++]; return Number(s) }
      if (/[A-Za-z_]/.test(ch)) {
        let word = ''
        while (i < src.length && /[A-Za-z0-9_]/.test(src[i])) word += src[i++]
        ws()
        if (src[i] === '(') { // function call
          i++
          const args: Arg[] = []
          ws()
          if (src[i] !== ')') { do { args.push(parseCompare()); ws() } while (src[i] === ',' && i++ < src.length) }
          ws(); if (src[i] === ')') i++
          const fn = FUNCS[word.toUpperCase()]
          if (!fn) throw new FormulaError('#NAME?')
          return fn(args)
        }
        if (src[i] === '.' || src[i] === '!') { // cross-sheet ref: word is the sheet name
          i++
          let cell = ''
          while (i < src.length && /[A-Za-z0-9]/.test(src[i])) cell += src[i++]
          return finishRef(word, cell)
        }
        const up = word.toUpperCase()
        if (up === 'TRUE') return true
        if (up === 'FALSE') return false
        if (CELL_RE.test(word)) return finishRef(null, word)
        throw new FormulaError('#NAME?')
      }
      throw new FormulaError('#ERROR!')
    }

    const finishRef = (sheetQual: string | null, cell: string): Arg => {
      ws()
      if (src[i] === ':') { i++; let to = ''; while (i < src.length && /[A-Za-z0-9]/.test(src[i])) to += src[i++]; return rangeValues(sheet, sheetQual, cell, to, visiting) }
      return refValue(sheet, sheetQual, cell, visiting)
    }

    const num = (v: Val): number => { const n = toNum(v); if (isErr(n)) throw new FormulaError(n.e); return n }
    const result = parseCompare()
    return scalar(result)
  }

  return { value: (s, a1) => value(s, a1) }
}

class FormulaError extends Error { constructor(public code: string) { super(code) } }
function compare(a: Val, b: Val): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return toStr(a).localeCompare(toStr(b))
}

// Format a computed value for display. Literals are formatted by the grid via formatRaw.
export function formatVal(v: Val, f?: CellFormat): string {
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
    default: return String(n)
  }
}

// Compute a display string for any cell, applying number format to bare numeric literals too.
export function cellDisplay(ev: Evaluator, sheet: Sheet, a1: string): string {
  const cell = sheet.cells[a1]
  if (!cell || cell.v === '') return ''
  if (cell.v.startsWith('=')) return formatVal(ev.value(sheet.name, a1), cell.f)
  const n = Number(cell.v)
  if (cell.v.trim() !== '' && !Number.isNaN(n) && cell.f?.num) return formatNum(n, cell.f.num)
  return cell.v
}
export const isNumeric = (raw: string): boolean => raw.trim() !== '' && !Number.isNaN(Number(raw))
