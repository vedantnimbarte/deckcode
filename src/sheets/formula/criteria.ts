// One criteria matcher shared by SUMIF(S), COUNTIF(S), AVERAGEIF(S), MAXIFS and MINIFS.
// Writing this once is the whole reason those eleven functions are cheap to add.
//
// Accepted forms, matching Sheets: a bare value (equality), a comparison prefix (">=5", "<>x"),
// and * / ? wildcards in text comparisons.

import { compare, isErr, toNum, toStr, type Scalar } from './values.ts'

const OPS = ['<=', '>=', '<>', '=', '<', '>'] as const

function wildcardRe(pattern: string): RegExp | null {
  if (!/[*?]/.test(pattern)) return null
  const body = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  return new RegExp(`^${body}$`, 'i')
}

/** Build a predicate from a criteria value. */
export function matcher(crit: Scalar): (v: Scalar) => boolean {
  if (isErr(crit)) return () => false

  let op = '='
  let rest: Scalar = crit
  if (typeof crit === 'string') {
    const found = OPS.find((o) => crit.startsWith(o))
    if (found) {
      op = found
      const tail = crit.slice(found.length).trim()
      const n = Number(tail)
      rest = tail !== '' && !Number.isNaN(n) ? n : tail
    }
  }

  // Equality against text may use wildcards; comparisons never do.
  if ((op === '=' || op === '<>') && typeof rest === 'string') {
    const re = wildcardRe(rest)
    if (re) return (v) => (isErr(v) ? false : re.test(toStr(v)) === (op === '='))
  }

  return (v) => {
    if (isErr(v)) return false
    // Blank cells only match an explicit "" criterion.
    if (v === '' && rest !== '') return op === '<>'
    let c: number
    if (typeof rest === 'string' && typeof v !== 'number') {
      c = toStr(v).toLowerCase().localeCompare(toStr(rest).toLowerCase())
    } else {
      const a = toNum(v)
      const b = toNum(rest)
      c = isErr(a) || isErr(b) ? compare(v, rest) : a - b
    }
    switch (op) {
      case '=': return c === 0
      case '<>': return c !== 0
      case '<': return c < 0
      case '>': return c > 0
      case '<=': return c <= 0
      default: return c >= 0
    }
  }
}
