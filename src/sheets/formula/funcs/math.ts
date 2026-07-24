// Math, statistics, and the conditional-aggregation family. Every *IF/*IFS function shares the
// single matcher in criteria.ts.
import { agg, sc, VAR, type FuncDef } from '../eval.ts'
import { matcher } from '../criteria.ts'
import {
  ERR, asMatrix, cellsOf, compare, first as firstOf, isErr, numsOf, toNum,
  type CellErr, type Scalar, type Value,
} from '../values.ts'

const n = (x: Scalar): number | CellErr => toNum(x)
const N = (x: Scalar): number => { const v = toNum(x); return isErr(v) ? NaN : v }
const round = (x: number, d: number, mode: (v: number) => number) => {
  const p = 10 ** d
  return mode(x * p) / p
}
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0)
const mean = (xs: number[]) => sum(xs) / xs.length

function variance(xs: number[], sample: boolean): number | typeof ERR.div0 {
  const d = sample ? xs.length - 1 : xs.length
  if (d <= 0) return ERR.div0
  const m = mean(xs)
  return xs.reduce((s, x) => s + (x - m) ** 2, 0) / d
}

/** Percentile by linear interpolation, matching Sheets' PERCENTILE. */
function percentile(xs: number[], p: number): number | typeof ERR.num {
  if (!xs.length || p < 0 || p > 1) return ERR.num
  const s = [...xs].sort((a, b) => a - b)
  const i = (s.length - 1) * p
  const lo = Math.floor(i)
  const hi = Math.ceil(i)
  return lo === hi ? s[lo] : s[lo] + (s[hi] - s[lo]) * (i - lo)
}

/**
 * Walk parallel (criteria range, criterion) pairs and yield the indices matching all of them.
 * Shared by SUMIFS/COUNTIFS/AVERAGEIFS/MAXIFS/MINIFS, and by SUMIF/COUNTIF/AVERAGEIF via a
 * one-pair call. Ranges must be the same size; mismatches yield no matches rather than an error.
 */
function matchingIndices(pairs: { range: Value; crit: Scalar }[]): number[] {
  if (!pairs.length) return []
  const first = asMatrix(pairs[0].range)
  const len = first.v.length
  const tests = pairs.map((p) => ({ cells: asMatrix(p.range).v, ok: matcher(p.crit) }))
  const out: number[] = []
  for (let i = 0; i < len; i++) {
    if (tests.every((t) => t.cells.length === len && t.ok(t.cells[i] ?? ''))) out.push(i)
  }
  return out
}

const pairsFrom = (vs: Value[], start: number): { range: Value; crit: Scalar }[] => {
  const out: { range: Value; crit: Scalar }[] = []
  for (let i = start; i + 1 < vs.length; i += 2) {
    out.push({ range: vs[i], crit: firstOf(vs[i + 1]) })
  }
  return out
}

const pick = (v: Value, idx: number[]): number[] => {
  const cells = asMatrix(v).v
  const out: number[] = []
  for (const i of idx) {
    const x = cells[i]
    if (x === '' || x === undefined || isErr(x)) continue
    const num = toNum(x)
    if (!isErr(num)) out.push(num)
  }
  return out
}

export const MATH: Record<string, FuncDef> = {
  // ---- aggregation ----
  SUM: agg(1, VAR, (vs) => sum(numsOf(vs))),
  AVERAGE: agg(1, VAR, (vs) => { const x = numsOf(vs); return x.length ? mean(x) : ERR.div0 }),
  AVG: agg(1, VAR, (vs) => { const x = numsOf(vs); return x.length ? mean(x) : ERR.div0 }),
  MIN: agg(1, VAR, (vs) => { const x = numsOf(vs); return x.length ? Math.min(...x) : 0 }),
  MAX: agg(1, VAR, (vs) => { const x = numsOf(vs); return x.length ? Math.max(...x) : 0 }),
  COUNT: agg(1, VAR, (vs) => numsOf(vs).length),
  COUNTA: agg(1, VAR, (vs) => vs.flatMap(cellsOf).filter((v) => v !== '').length, true),
  COUNTBLANK: agg(1, VAR, (vs) => vs.flatMap(cellsOf).filter((v) => v === '').length, true),
  COUNTUNIQUE: agg(1, VAR, (vs) => new Set(vs.flatMap(cellsOf).filter((v) => v !== '').map(String)).size, true),
  MEDIAN: agg(1, VAR, (vs) => {
    const x = numsOf(vs).sort((a, b) => a - b)
    if (!x.length) return 0
    const m = Math.floor(x.length / 2)
    return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2
  }),
  STDEV: agg(1, VAR, (vs) => { const v = variance(numsOf(vs), true); return isErr(v) ? v : Math.sqrt(v) }),
  STDEVP: agg(1, VAR, (vs) => { const v = variance(numsOf(vs), false); return isErr(v) ? v : Math.sqrt(v) }),
  VAR: agg(1, VAR, (vs) => variance(numsOf(vs), true)),
  VARP: agg(1, VAR, (vs) => variance(numsOf(vs), false)),
  LARGE: agg(2, 2, (vs) => {
    const x = numsOf([vs[0]]).sort((a, b) => b - a)
    const k = N(asMatrix(vs[1]).v[0] ?? '')
    return k >= 1 && k <= x.length ? x[k - 1] : ERR.num
  }),
  SMALL: agg(2, 2, (vs) => {
    const x = numsOf([vs[0]]).sort((a, b) => a - b)
    const k = N(asMatrix(vs[1]).v[0] ?? '')
    return k >= 1 && k <= x.length ? x[k - 1] : ERR.num
  }),
  PERCENTILE: agg(2, 2, (vs) => percentile(numsOf([vs[0]]), N(asMatrix(vs[1]).v[0] ?? ''))),
  QUARTILE: agg(2, 2, (vs) => {
    const q = N(asMatrix(vs[1]).v[0] ?? '')
    return q < 0 || q > 4 ? ERR.num : percentile(numsOf([vs[0]]), q / 4)
  }),
  RANK: agg(2, 3, (vs) => {
    const x = N(asMatrix(vs[0]).v[0] ?? '')
    const list = numsOf([vs[1]])
    const ascending = vs.length > 2 && N(asMatrix(vs[2]).v[0] ?? '') !== 0
    const sorted = [...list].sort((a, b) => (ascending ? a - b : b - a))
    const i = sorted.findIndex((v) => v === x)
    return i < 0 ? ERR.na : i + 1
  }),
  SUMPRODUCT: agg(1, VAR, (vs) => {
    const arrays = vs.map((v) => asMatrix(v).v)
    const len = Math.max(...arrays.map((a) => a.length))
    let total = 0
    for (let i = 0; i < len; i++) {
      let p = 1
      for (const a of arrays) {
        const x = a.length === 1 ? a[0] : a[i]
        const num = x === undefined || x === '' ? 0 : toNum(x)
        if (isErr(num)) return num
        p *= num
      }
      total += p
    }
    return total
  }),

  // ---- conditional aggregation ----
  // SUMIF/AVERAGEIF put the value range last and optional; the *IFS forms put it first.
  SUMIF: agg(2, 3, (vs) => {
    const idx = matchingIndices(pairsFrom([vs[0], vs[1]], 0))
    return sum(pick(vs[2] ?? vs[0], idx))
  }, true),
  AVERAGEIF: agg(2, 3, (vs) => {
    const idx = matchingIndices(pairsFrom([vs[0], vs[1]], 0))
    const x = pick(vs[2] ?? vs[0], idx)
    return x.length ? mean(x) : ERR.div0
  }, true),
  COUNTIF: agg(2, 2, (vs) => matchingIndices(pairsFrom(vs, 0)).length, true),
  COUNTIFS: agg(2, VAR, (vs) => matchingIndices(pairsFrom(vs, 0)).length, true),
  SUMIFS: agg(3, VAR, (vs) => sum(pick(vs[0], matchingIndices(pairsFrom(vs, 1)))), true),
  AVERAGEIFS: agg(3, VAR, (vs) => {
    const x = pick(vs[0], matchingIndices(pairsFrom(vs, 1)))
    return x.length ? mean(x) : ERR.div0
  }, true),
  MAXIFS: agg(3, VAR, (vs) => {
    const x = pick(vs[0], matchingIndices(pairsFrom(vs, 1)))
    return x.length ? Math.max(...x) : 0
  }, true),
  MINIFS: agg(3, VAR, (vs) => {
    const x = pick(vs[0], matchingIndices(pairsFrom(vs, 1)))
    return x.length ? Math.min(...x) : 0
  }, true),

  // ---- scalar math ----
  ROUND: sc(1, 2, ([x, d]) => { const v = n(x); return isErr(v) ? v : round(v, d === undefined ? 0 : N(d), Math.round) }),
  ROUNDUP: sc(1, 2, ([x, d]) => { const v = n(x); return isErr(v) ? v : round(v, d === undefined ? 0 : N(d), Math.ceil) }),
  ROUNDDOWN: sc(1, 2, ([x, d]) => { const v = n(x); return isErr(v) ? v : round(v, d === undefined ? 0 : N(d), Math.trunc) }),
  ABS: sc(1, 1, ([x]) => { const v = n(x); return isErr(v) ? v : Math.abs(v) }),
  SQRT: sc(1, 1, ([x]) => { const v = n(x); return isErr(v) ? v : v < 0 ? ERR.num : Math.sqrt(v) }),
  POWER: sc(2, 2, ([x, y]) => { const a = n(x); const b = n(y); return isErr(a) ? a : isErr(b) ? b : a ** b }),
  MOD: sc(2, 2, ([x, y]) => { const a = n(x); const b = n(y); return isErr(a) ? a : isErr(b) ? b : b === 0 ? ERR.div0 : a % b }),
  INT: sc(1, 1, ([x]) => { const v = n(x); return isErr(v) ? v : Math.floor(v) }),
  CEILING: sc(1, 2, ([x, f]) => {
    const v = n(x)
    if (isErr(v)) return v
    const step = f === undefined ? 1 : N(f)
    return step === 0 ? 0 : Math.ceil(v / step) * step
  }),
  FLOOR: sc(1, 2, ([x, f]) => {
    const v = n(x)
    if (isErr(v)) return v
    const step = f === undefined ? 1 : N(f)
    return step === 0 ? ERR.div0 : Math.floor(v / step) * step
  }),
  SIGN: sc(1, 1, ([x]) => { const v = n(x); return isErr(v) ? v : Math.sign(v) }),
  EXP: sc(1, 1, ([x]) => { const v = n(x); return isErr(v) ? v : Math.exp(v) }),
  LN: sc(1, 1, ([x]) => { const v = n(x); return isErr(v) ? v : v <= 0 ? ERR.num : Math.log(v) }),
  LOG: sc(1, 2, ([x, b]) => {
    const v = n(x)
    if (isErr(v)) return v
    const base = b === undefined ? 10 : N(b)
    return v <= 0 || base <= 0 ? ERR.num : Math.log(v) / Math.log(base)
  }),
  LOG10: sc(1, 1, ([x]) => { const v = n(x); return isErr(v) ? v : v <= 0 ? ERR.num : Math.log10(v) }),
  PI: sc(0, 0, () => Math.PI),
  TRUNC: sc(1, 2, ([x, d]) => { const v = n(x); return isErr(v) ? v : round(v, d === undefined ? 0 : N(d), Math.trunc) }),
  // Volatile — the engine evicts these on every sync.
  RAND: sc(0, 0, () => Math.random()),
  RANDBETWEEN: sc(2, 2, ([a, b]) => {
    const lo = Math.ceil(N(a))
    const hi = Math.floor(N(b))
    return hi < lo ? ERR.num : lo + Math.floor(Math.random() * (hi - lo + 1))
  }),
}

/** Names whose value changes without any cell changing. */
export const VOLATILE = new Set(['RAND', 'RANDBETWEEN', 'TODAY', 'NOW'])

export { compare }
