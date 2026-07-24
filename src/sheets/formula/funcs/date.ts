// Date functions. Cells keep ISO strings; these read through the serial coercion in values.ts,
// so =A1+1 and =EDATE(A1,3) work without changing how dates are stored or displayed.
import { sc, type FuncDef } from '../eval.ts'
import {
  ERR, dateToSerial, isErr, isoDate, serialToDate, serialToIso, toNum, toStr,
  type CellErr, type Scalar,
} from '../values.ts'

const N = (x: Scalar | undefined): number => { const v = toNum(x ?? ''); return isErr(v) ? NaN : v }

/** Any date-ish scalar to a serial. Accepts ISO text, a serial number, or a parseable date. */
function serialOf(x: Scalar | undefined): number | CellErr {
  if (x === undefined || x === '') return ERR.value
  if (typeof x === 'number') return x
  const s = toStr(x)
  const iso = dateToSerial(s)
  if (iso !== null) return iso
  const t = Date.parse(s)
  if (Number.isNaN(t)) return ERR.value
  const d = new Date(t)
  return dateToSerial(isoDate(new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())))) ?? ERR.value
}

const part = (x: Scalar | undefined, get: (d: Date) => number): Scalar => {
  const s = serialOf(x)
  return isErr(s) ? s : get(serialToDate(s))
}

const utc = (y: number, m: number, d: number): number =>
  dateToSerial(isoDate(new Date(Date.UTC(y, m, d)))) ?? NaN

/** Whole days between two serials, honouring a weekend mask of 7 booleans from Sunday. */
function countDays(from: number, to: number, isWorkday: (dow: number) => boolean): number {
  const step = to >= from ? 1 : -1
  let n = 0
  for (let s = from + step; step > 0 ? s <= to : s >= to; s += step) {
    if (isWorkday(serialToDate(s).getUTCDay())) n += step
  }
  return n
}

const WEEKEND = (dow: number) => dow !== 0 && dow !== 6

export const DATE_FUNCS: Record<string, FuncDef> = {
  TODAY: sc(0, 0, () => isoDate(new Date())),
  NOW: sc(0, 0, () => new Date().toISOString().slice(0, 16).replace('T', ' ')),
  DATE: sc(3, 3, ([y, m, d]) => {
    const s = utc(N(y), N(m) - 1, N(d))
    return Number.isNaN(s) ? ERR.value : serialToIso(s)
  }),
  DATEVALUE: sc(1, 1, ([x]) => serialOf(x)),
  YEAR: sc(1, 1, ([x]) => part(x, (d) => d.getUTCFullYear())),
  MONTH: sc(1, 1, ([x]) => part(x, (d) => d.getUTCMonth() + 1)),
  DAY: sc(1, 1, ([x]) => part(x, (d) => d.getUTCDate())),
  WEEKDAY: sc(1, 2, ([x, type]) => {
    const dow = part(x, (d) => d.getUTCDay())
    if (isErr(dow) || typeof dow !== 'number') return dow
    const t = type === undefined ? 1 : N(type)
    if (t === 2) return dow === 0 ? 7 : dow
    if (t === 3) return dow === 0 ? 6 : dow - 1
    return dow + 1
  }),
  EDATE: sc(2, 2, ([x, months]) => {
    const s = serialOf(x)
    if (isErr(s)) return s
    const d = serialToDate(s)
    const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + N(months), 1))
    // clamp to the last valid day of the target month
    const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
    return serialToIso(utc(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d.getUTCDate(), last)))
  }),
  EOMONTH: sc(2, 2, ([x, months]) => {
    const s = serialOf(x)
    if (isErr(s)) return s
    const d = serialToDate(s)
    const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + N(months) + 1, 0))
    return serialToIso(utc(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()))
  }),
  DATEDIF: sc(3, 3, ([a, b, unit]) => {
    const s1 = serialOf(a)
    const s2 = serialOf(b)
    if (isErr(s1)) return s1
    if (isErr(s2)) return s2
    const d1 = serialToDate(s1)
    const d2 = serialToDate(s2)
    const u = toStr(unit ?? '').toUpperCase()
    const months =
      (d2.getUTCFullYear() - d1.getUTCFullYear()) * 12 +
      (d2.getUTCMonth() - d1.getUTCMonth()) -
      (d2.getUTCDate() < d1.getUTCDate() ? 1 : 0)
    switch (u) {
      case 'D': return s2 - s1
      case 'M': return months
      case 'Y': return Math.trunc(months / 12)
      case 'MD': return d2.getUTCDate() - d1.getUTCDate()
      case 'YM': return months % 12
      default: return ERR.num
    }
  }),
  NETWORKDAYS: sc(2, 2, ([a, b]) => {
    const s1 = serialOf(a)
    const s2 = serialOf(b)
    if (isErr(s1)) return s1
    if (isErr(s2)) return s2
    const start = Math.min(s1, s2)
    const end = Math.max(s1, s2)
    return countDays(start - 1, end, WEEKEND)
  }),
  WORKDAY: sc(2, 2, ([x, days]) => {
    const s = serialOf(x)
    if (isErr(s)) return s
    let left = Math.trunc(N(days))
    const step = left >= 0 ? 1 : -1
    let cur = s
    while (left !== 0) {
      cur += step
      if (WEEKEND(serialToDate(cur).getUTCDay())) left -= step
    }
    return serialToIso(cur)
  }),
  TIME: sc(3, 3, ([h, m, s]) => (N(h) * 3600 + N(m) * 60 + N(s)) / 86400),
  HOUR: sc(1, 1, ([x]) => { const s = serialOf(x); return isErr(s) ? s : Math.floor((s % 1) * 24) }),
  MINUTE: sc(1, 1, ([x]) => { const s = serialOf(x); return isErr(s) ? s : Math.floor(((s % 1) * 1440) % 60) }),
  SECOND: sc(1, 1, ([x]) => { const s = serialOf(x); return isErr(s) ? s : Math.round(((s % 1) * 86400) % 60) }),
}
