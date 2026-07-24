// Logic and type-inspection functions. All of these are `lazy` so they receive unevaluated
// thunks: IF no longer evaluates both branches, IFERROR only evaluates its fallback when the
// first argument actually fails, and the IS* family can see an error instead of propagating it.
import { lazy, sc, VAR, type FuncDef } from '../eval.ts'
import { ERR, cellsOf, first, isErr, toNum, toStr, truthy, type Value } from '../values.ts'

const anyErr = (v: Value): boolean => cellsOf(v).some(isErr)

export const LOGIC: Record<string, FuncDef> = {
  IF: lazy(2, 3, (a) => {
    const cond = a[0].eval()
    if (anyErr(cond)) return first(cond)
    return truthy(first(cond)) ? a[1].eval() : a[2] ? a[2].eval() : false
  }),
  IFERROR: lazy(1, 2, (a) => {
    const v = a[0].eval()
    if (!anyErr(v)) return v
    return a[1] ? a[1].eval() : ''
  }),
  IFNA: lazy(1, 2, (a) => {
    const v = a[0].eval()
    const na = cellsOf(v).some((s) => isErr(s) && s.e === ERR.na.e)
    return na ? (a[1] ? a[1].eval() : '') : v
  }),
  AND: lazy(1, VAR, (a) => {
    for (const arg of a) {
      const v = arg.eval()
      if (anyErr(v)) return first(v)
      for (const s of cellsOf(v)) if (s !== '' && !truthy(s)) return false
    }
    return true
  }),
  OR: lazy(1, VAR, (a) => {
    for (const arg of a) {
      const v = arg.eval()
      if (anyErr(v)) return first(v)
      for (const s of cellsOf(v)) if (truthy(s)) return true
    }
    return false
  }),
  XOR: lazy(1, VAR, (a) => {
    let n = 0
    for (const arg of a) {
      const v = arg.eval()
      if (anyErr(v)) return first(v)
      for (const s of cellsOf(v)) if (truthy(s)) n++
    }
    return n % 2 === 1
  }),
  NOT: lazy(1, 1, (a) => {
    const v = a[0].eval()
    return anyErr(v) ? first(v) : !truthy(first(v))
  }),
  CHOOSE: lazy(2, VAR, (a) => {
    const i = toNum(first(a[0].eval()))
    if (isErr(i)) return i
    const pick = a[Math.trunc(i)]
    return pick ? pick.eval() : ERR.value
  }),
  SWITCH: lazy(3, VAR, (a) => {
    const subject = first(a[0].eval())
    if (isErr(subject)) return subject
    for (let i = 1; i + 1 < a.length; i += 2) {
      if (toStr(first(a[i].eval())) === toStr(subject)) return a[i + 1].eval()
    }
    // A trailing odd argument is the default.
    return (a.length - 1) % 2 === 1 ? a[a.length - 1].eval() : ERR.na
  }),

  ISBLANK: lazy(1, 1, (a) => first(a[0].eval()) === ''),
  ISNUMBER: lazy(1, 1, (a) => typeof first(a[0].eval()) === 'number'),
  ISTEXT: lazy(1, 1, (a) => typeof first(a[0].eval()) === 'string'),
  ISLOGICAL: lazy(1, 1, (a) => typeof first(a[0].eval()) === 'boolean'),
  ISERROR: lazy(1, 1, (a) => anyErr(a[0].eval())),
  ISNA: lazy(1, 1, (a) => cellsOf(a[0].eval()).some((s) => isErr(s) && s.e === ERR.na.e)),
  NA: sc(0, 0, () => ERR.na, true),
  N: lazy(1, 1, (a) => {
    const v = first(a[0].eval())
    if (isErr(v)) return v
    const n = toNum(v)
    return isErr(n) ? 0 : n
  }),
}
