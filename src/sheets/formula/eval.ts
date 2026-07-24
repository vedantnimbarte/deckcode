// AST evaluation. Arguments are thunks carrying their own reference, which solves two problems
// with one struct: IF/IFERROR/AND/OR short-circuit instead of evaluating every branch (the old
// engine evaluated both sides of every IF), and INDEX/OFFSET/COUNTIF/ROW receive the *reference*
// rather than its materialised values.

import {
  ERR, at, asMatrix, broadcast, cellsOf, compare, first, firstErr, isErr, isMatrix, mat,
  toNum, toStr, type Scalar, type Value,
} from './values.ts'
import type { Node, RefPart } from './parse.ts'

export type RangeRef = { sheet: string | null; c0: number; r0: number; c1: number; r1: number }

export type Ctx = {
  sheet: string
  /** Computed value of one cell. */
  cell(sheet: string | null, c: number, r: number): Scalar
  /** Declared extent of a sheet, used to clamp whole-column refs. */
  extent(sheet: string | null): { rows: number; cols: number } | null
  /** Called for every reference read, so the engine can record dependencies. */
  dep?(ref: RangeRef): void
  /** The cell being evaluated, so ROW()/COLUMN() can answer with no argument. */
  here?: { c: number; r: number }
}

export type Arg = { eval(): Value; ref: RangeRef | null; node: Node }

export type FuncDef = {
  min: number
  max: number
  kind: 'scalar' | 'agg' | 'lazy'
  /** Skip automatic error propagation — for ISERROR, COUNTA and friends. */
  raw?: boolean
  fn: (a: never, ctx: Ctx) => Value
}

export const sc = (min: number, max: number, fn: (xs: Scalar[], ctx: Ctx) => Value, raw?: boolean): FuncDef =>
  ({ min, max, kind: 'scalar', raw, fn: fn as FuncDef['fn'] })
export const agg = (min: number, max: number, fn: (vs: Value[], ctx: Ctx) => Value, raw?: boolean): FuncDef =>
  ({ min, max, kind: 'agg', raw, fn: fn as FuncDef['fn'] })
export const lazy = (min: number, max: number, fn: (as: Arg[], ctx: Ctx) => Value): FuncDef =>
  ({ min, max, kind: 'lazy', raw: true, fn: fn as FuncDef['fn'] })

export const VAR = Number.POSITIVE_INFINITY

// Populated by funcs/index.ts. Kept as a mutable registry so the function files can be split by
// category without a circular import back through the evaluator.
export const FUNCS: Record<string, FuncDef> = {}

// ---- reference resolution -------------------------------------------------------------------

/** Resolve a parsed range, clamping open sides (A:A) to the sheet's declared extent. */
function resolveRange(sheet: string | null, a: RefPart, b: RefPart, ctx: Ctx): RangeRef | null {
  const ext = ctx.extent(sheet)
  if (!ext) return null
  // Whole-column A:A has no rows; whole-row support is deliberately omitted (rare in practice).
  const c0 = a.c ?? 0
  const c1 = b.c ?? ext.cols - 1
  const r0 = a.r ?? 0
  const r1 = b.r ?? ext.rows - 1
  return {
    sheet,
    c0: Math.min(c0, c1), c1: Math.max(c0, c1),
    r0: Math.min(r0, r1), r1: Math.max(r0, r1),
  }
}

export function readRange(ref: RangeRef, ctx: Ctx): Value {
  ctx.dep?.(ref)
  const w = ref.c1 - ref.c0 + 1
  const h = ref.r1 - ref.r0 + 1
  if (w === 1 && h === 1) return ctx.cell(ref.sheet, ref.c0, ref.r0)
  const v: Scalar[] = new Array(w * h)
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) v[r * w + c] = ctx.cell(ref.sheet, ref.c0 + c, ref.r0 + r)
  return mat(w, h, v)
}

// ---- operators ------------------------------------------------------------------------------

function arith(op: string, l: Scalar, r: Scalar): Scalar {
  const a = toNum(l)
  if (isErr(a)) return a
  const b = toNum(r)
  if (isErr(b)) return b
  switch (op) {
    case '+': return a + b
    case '-': return a - b
    case '*': return a * b
    case '/': return b === 0 ? ERR.div0 : a / b
    case '^': return a ** b
    default: return ERR.error
  }
}

function binary(op: string, lv: Value, rv: Value): Value {
  if (op === '&') return broadcast([lv, rv], ([a, b]) => (isErr(a) ? a : isErr(b) ? b : toStr(a) + toStr(b)))
  if (['=', '<>', '<', '>', '<=', '>='].includes(op))
    return broadcast([lv, rv], ([a, b]) => {
      if (isErr(a)) return a
      if (isErr(b)) return b
      const c = compare(a, b)
      switch (op) {
        case '=': return c === 0
        case '<>': return c !== 0
        case '<': return c < 0
        case '>': return c > 0
        case '<=': return c <= 0
        default: return c >= 0
      }
    })
  return broadcast([lv, rv], ([a, b]) => arith(op, a, b))
}

// ---- evaluation -----------------------------------------------------------------------------

export function evaluate(node: Node, ctx: Ctx): Value {
  switch (node.k) {
    case 'num': return node.v
    case 'str': return node.v
    case 'bool': return node.v
    case 'err': return node.v
    case 'ref': {
      const ref = resolveRange(node.sheet, node.p, node.p, ctx)
      return ref ? readRange(ref, ctx) : ERR.ref
    }
    case 'range': {
      const ref = resolveRange(node.sheet, node.a, node.b, ctx)
      return ref ? readRange(ref, ctx) : ERR.ref
    }
    case 'neg': {
      const x = evaluate(node.x, ctx)
      return broadcast([x], ([v]) => { const n = toNum(v); return isErr(n) ? n : -n })
    }
    case 'pct': {
      const x = evaluate(node.x, ctx)
      return broadcast([x], ([v]) => { const n = toNum(v); return isErr(n) ? n : n / 100 })
    }
    case 'bin': return binary(node.op, evaluate(node.l, ctx), evaluate(node.r, ctx))
    case 'arr': {
      const h = node.rows.length
      const w = Math.max(...node.rows.map((r) => r.length), 0)
      const v: Scalar[] = new Array(w * h).fill('')
      for (let r = 0; r < h; r++)
        for (let c = 0; c < node.rows[r].length; c++) v[r * w + c] = first(evaluate(node.rows[r][c], ctx))
      return mat(w, h, v)
    }
    case 'fn': return callFunc(node, ctx)
  }
}

function makeArg(node: Node, ctx: Ctx): Arg {
  let done = false
  let cached: Value
  let ref: RangeRef | null = null
  if (node.k === 'ref') ref = resolveRange(node.sheet, node.p, node.p, ctx)
  else if (node.k === 'range') ref = resolveRange(node.sheet, node.a, node.b, ctx)
  return {
    node,
    ref,
    eval() {
      if (!done) { cached = evaluate(node, ctx); done = true }
      return cached
    },
  }
}

function callFunc(node: Node & { k: 'fn' }, ctx: Ctx): Value {
  const def = FUNCS[node.name]
  if (!def) return ERR.name
  if (node.args.length < def.min || node.args.length > def.max) return ERR.args

  const args = node.args.map((a) => makeArg(a, ctx))
  if (def.kind === 'lazy') return (def.fn as (a: Arg[], c: Ctx) => Value)(args, ctx)

  const vals = args.map((a) => a.eval())
  if (!def.raw) {
    const e = firstErr(vals)
    if (e) return e
  }
  if (def.kind === 'agg') return (def.fn as (v: Value[], c: Ctx) => Value)(vals, ctx)
  return broadcast(vals, (xs) => first((def.fn as (x: Scalar[], c: Ctx) => Value)(xs, ctx)))
}

// Re-exported so the function files import their helpers from one place.
export { at, asMatrix, cellsOf, compare, first, isErr, isMatrix, mat, toNum, toStr }
