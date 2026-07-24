// Shift the relative references in a formula by (dc, dr) — what fill-drag, copy/paste and
// insert-row all need. $-pinned parts stay put, which is the entire point of $.
//
// This works on the token stream rather than the AST because the output must be a formula
// *string* that round-trips: comments, spacing and the user's own capitalisation survive.

import { numToCol, tokenize } from './parse.ts'

const REF_RE = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/
const COL_RE = /^(\$?)([A-Za-z]{1,3})$/

function shiftRef(text: string, dc: number, dr: number): string {
  const m = REF_RE.exec(text)
  if (m) {
    const [, ad, letters, ar, digits] = m
    let col = letters
    if (ad !== '$') {
      const c = colLetterToNum(letters) + dc
      if (c < 0) return '#REF!'
      col = numToCol(c)
    }
    let row = digits
    if (ar !== '$') {
      const r = Number(digits) + dr
      if (r < 1) return '#REF!'
      row = String(r)
    }
    return `${ad}${col}${ar}${row}`
  }
  const c = COL_RE.exec(text)
  if (c && c[1] !== '$') {
    const n = colLetterToNum(c[2]) + dc
    return n < 0 ? '#REF!' : numToCol(n)
  }
  return text
}

function colLetterToNum(letters: string): number {
  let n = 0
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/**
 * `translateFormula('=A1+$B$2', 1, 1)` → `'=B2+$B$2'`.
 * Non-formula text is returned unchanged, so callers can pass any cell value.
 */
export function translateFormula(src: string, dc: number, dr: number): string {
  if (!src.startsWith('=')) return src
  if (dc === 0 && dr === 0) return src

  const body = src.slice(1)
  const toks = tokenize(body)
  let out = ''
  let i = 0
  let cursor = 0

  // Re-walk the source alongside the tokens so untouched characters (spacing, quotes) survive.
  const advanceTo = (text: string, from: number): number => {
    const at = body.indexOf(text, from)
    return at < 0 ? from : at
  }

  for (; i < toks.length; i++) {
    const t = toks[i]
    if (t.t === 'end') break
    if (t.t === 'str' || t.t === 'sheet') {
      // Skip the quoted run wholesale — never rewrite inside a literal.
      const quote = t.t === 'str' ? '"' : "'"
      const start = advanceTo(quote, cursor)
      let end = start + 1
      while (end < body.length) {
        if (body[end] === quote) {
          if (t.t === 'str' && body[end + 1] === quote) { end += 2; continue }
          end++
          break
        }
        end++
      }
      out += body.slice(cursor, end)
      cursor = end
      continue
    }
    if (t.t === 'name') {
      const start = advanceTo(t.v, cursor)
      const rest = body.slice(start + t.v.length)
      // A name followed by "(" is a function call; one followed by "." or "!" is a sheet name.
      // Neither is a reference, and a sheet called "AB" would otherwise be shifted like a column.
      const keep = /^\s*[(.!]/.test(rest)
      out += body.slice(cursor, start)
      out += keep ? t.v : shiftRef(t.v, dc, dr)
      cursor = start + t.v.length
      continue
    }
  }
  out += body.slice(cursor)
  return `=${out}`
}
