// Text functions. TEXT() carries its own small pattern compiler on purpose — NumFmt/formatNum is
// a fixed seven-value enum serving the toolbar dropdown, and coupling a general format-string
// compiler to it would distort both.
import { agg, sc, VAR, type FuncDef } from '../eval.ts'
import {
  ERR, asMatrix, cellsOf, dateToSerial, isErr, rowOf, serialToDate, toNum, toStr,
  type Scalar, type Value,
} from '../values.ts'

const S = (x: Scalar | undefined): string => (x === undefined ? '' : toStr(x))
const N = (x: Scalar | undefined): number => { const v = toNum(x ?? ''); return isErr(v) ? NaN : v }

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const pad = (n: number, w: number) => String(Math.abs(n)).padStart(w, '0')

/** Numeric section of a TEXT() pattern: 0 # . , % and a literal currency prefix. */
function numberFormat(v: number, pattern: string): string {
  const pct = pattern.includes('%')
  let x = pct ? v * 100 : v
  const body = pattern.replace(/%/g, '')
  const grouped = body.includes(',')
  const clean = body.replace(/,/g, '')
  const [ip = '', fp = ''] = clean.split('.')
  const decimals = (fp.match(/[0#]/g) || []).length
  const minInt = (ip.match(/0/g) || []).length

  const neg = x < 0
  x = Math.abs(x)
  const fixed = x.toFixed(decimals)
  let [i, f = ''] = fixed.split('.')
  if (i.length < minInt) i = i.padStart(minInt, '0')
  if (grouped) i = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')

  // Trailing optional decimals (#) are dropped when zero.
  if (f && /#\s*$/.test(fp)) f = f.replace(/0+$/, '')

  const prefix = /^[^0#.,%]*/.exec(body)?.[0] ?? ''
  const suffix = /[^0#.,%]*$/.exec(body)?.[0] ?? ''
  return `${neg ? '-' : ''}${prefix}${i}${f ? `.${f}` : ''}${suffix}${pct ? '%' : ''}`
}

/** Date section of a TEXT() pattern: yyyy yy mmmm mmm mm m dddd ddd dd d hh mm ss. */
function dateFormat(serial: number, pattern: string): string {
  const d = serialToDate(serial)
  const frac = serial - Math.floor(serial)
  const secs = Math.round(frac * 86400)
  const map: Record<string, string> = {
    yyyy: String(d.getUTCFullYear()),
    yy: pad(d.getUTCFullYear() % 100, 2),
    mmmm: MONTHS[d.getUTCMonth()],
    mmm: MONTHS[d.getUTCMonth()].slice(0, 3),
    dddd: DAYS[d.getUTCDay()],
    ddd: DAYS[d.getUTCDay()].slice(0, 3),
    dd: pad(d.getUTCDate(), 2),
    hh: pad(Math.floor(secs / 3600), 2),
    ss: pad(secs % 60, 2),
  }
  // mm is minutes after hh, months otherwise — resolve by looking behind.
  return pattern.replace(/yyyy|yy|mmmm|mmm|dddd|ddd|dd|hh|ss|mm|m|d/g, (t, off: number) => {
    if (t === 'mm' || t === 'm') {
      const before = pattern.slice(0, off)
      const minutes = /h[h]?[^a-z]*$/.test(before)
      const v = minutes ? Math.floor((secs % 3600) / 60) : d.getUTCMonth() + 1
      return t === 'mm' ? pad(v, 2) : String(v)
    }
    if (t === 'd') return String(d.getUTCDate())
    return map[t] ?? t
  })
}

function textFormat(v: Scalar, pattern: string): string {
  if (/[ymdhs]/.test(pattern) && !/[0#]/.test(pattern)) {
    const serial = typeof v === 'number' ? v : dateToSerial(toStr(v))
    if (serial !== null) return dateFormat(serial, pattern)
  }
  const num = toNum(v)
  if (isErr(num)) return toStr(v)
  return numberFormat(num, pattern)
}

const re = (pattern: string, flags = '') => {
  try { return new RegExp(pattern, flags) } catch { return null }
}

export const TEXT_FUNCS: Record<string, FuncDef> = {
  LEN: sc(1, 1, ([x]) => S(x).length),
  LEFT: sc(1, 2, ([x, k]) => S(x).slice(0, k === undefined ? 1 : Math.max(0, N(k)))),
  RIGHT: sc(1, 2, ([x, k]) => {
    const s = S(x)
    const n = k === undefined ? 1 : Math.max(0, N(k))
    return n >= s.length ? s : s.slice(s.length - n)
  }),
  MID: sc(3, 3, ([x, start, len]) => {
    const s = S(x)
    const from = Math.max(0, N(start) - 1)
    return s.slice(from, from + Math.max(0, N(len)))
  }),
  UPPER: sc(1, 1, ([x]) => S(x).toUpperCase()),
  LOWER: sc(1, 1, ([x]) => S(x).toLowerCase()),
  TRIM: sc(1, 1, ([x]) => S(x).trim()),
  PROPER: sc(1, 1, ([x]) => S(x).replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase())),
  SUBSTITUTE: sc(3, 3, ([x, from, to]) => S(x).split(S(from)).join(S(to))),
  REPT: sc(2, 2, ([x, k]) => { const n = Math.max(0, Math.floor(N(k))); return n > 10000 ? ERR.value : S(x).repeat(n) }),
  CHAR: sc(1, 1, ([x]) => String.fromCharCode(N(x))),
  CODE: sc(1, 1, ([x]) => S(x).charCodeAt(0) || ERR.value),
  EXACT: sc(2, 2, ([a, b]) => S(a) === S(b)),
  FIND: sc(2, 3, ([needle, hay, start]) => {
    const i = S(hay).indexOf(S(needle), start === undefined ? 0 : N(start) - 1)
    return i < 0 ? ERR.value : i + 1
  }),
  SEARCH: sc(2, 3, ([needle, hay, start]) => {
    const i = S(hay).toLowerCase().indexOf(S(needle).toLowerCase(), start === undefined ? 0 : N(start) - 1)
    return i < 0 ? ERR.value : i + 1
  }),
  VALUE: sc(1, 1, ([x]) => toNum(x ?? '')),
  TEXT: sc(2, 2, ([x, pattern]) => textFormat(x ?? '', S(pattern))),
  T: sc(1, 1, ([x]) => (typeof x === 'string' ? x : ''), true),

  CONCAT: agg(1, VAR, (vs) => vs.flatMap(cellsOf).map(toStr).join('')),
  CONCATENATE: agg(1, VAR, (vs) => vs.flatMap(cellsOf).map(toStr).join('')),
  TEXTJOIN: agg(3, VAR, (vs) => {
    const sep = toStr(asMatrix(vs[0]).v[0] ?? '')
    const skipEmpty = asMatrix(vs[1]).v[0] !== false
    const parts = vs.slice(2).flatMap(cellsOf).map(toStr)
    return (skipEmpty ? parts.filter((p) => p !== '') : parts).join(sep)
  }),
  SPLIT: agg(2, 3, (vs): Value => {
    const s = toStr(asMatrix(vs[0]).v[0] ?? '')
    const seps = toStr(asMatrix(vs[1]).v[0] ?? '')
    if (!seps) return rowOf([s])
    // Sheets splits on each character of the delimiter unless told otherwise.
    const byWhole = vs.length > 2 && asMatrix(vs[2]).v[0] === false
    const parts = byWhole ? s.split(seps) : s.split(new RegExp(`[${seps.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}]`))
    return rowOf(parts.filter((p) => p !== ''))
  }),

  REGEXMATCH: sc(2, 2, ([x, p]) => { const r = re(S(p)); return r ? r.test(S(x)) : ERR.value }),
  REGEXEXTRACT: sc(2, 2, ([x, p]) => {
    const r = re(S(p))
    if (!r) return ERR.value
    const m = r.exec(S(x))
    return m ? (m[1] ?? m[0]) : ERR.na
  }),
  REGEXREPLACE: sc(3, 3, ([x, p, to]) => {
    const r = re(S(p), 'g')
    return r ? S(x).replace(r, S(to)) : ERR.value
  }),
}
