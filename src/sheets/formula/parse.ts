// Tokenizer + precedence-climbing parser producing an AST.
//
// The old engine parsed and evaluated in one pass over a raw string with a closure cursor, which
// made three things impossible: caching a parse (every keystroke re-parsed every formula), lazy
// arguments (IF evaluated both branches), and rewriting refs for fill-drag. An AST gives all
// three. The precedence chain is preserved exactly — compare → add → mul → pow → unary → primary,
// with right-associative ^ and postfix % — so operator behaviour is unchanged.

import { ERR, type CellErr } from './values.ts'

// ---- A1 addressing (unchanged from the old engine, still the public surface) ----
export function colToNum(letters: string): number {
  let n = 0
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}
export function numToCol(n: number): string {
  let s = ''
  n += 1
  while (n > 0) {
    const r = (n - 1) % 26
    s = String.fromCharCode(65 + r) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}
export const addr = (c: number, r: number): string => `${numToCol(c)}${r + 1}`

// $A$1 / A$1 / $A1 / A1, and the open forms A (whole column) and 1 (whole row).
const REF_RE = /^(\$?)([A-Za-z]{1,3})?(\$?)(\d+)?$/

export type RefPart = { c: number | null; r: number | null; ac: boolean; ar: boolean }

/** Parse one side of a reference. Returns null when the text is not a reference at all. */
export function parseRefPart(s: string): RefPart | null {
  const m = REF_RE.exec(s)
  if (!m) return null
  const [, ad, letters, ar, digits] = m
  if (!letters && !digits) return null
  return {
    c: letters ? colToNum(letters) : null,
    r: digits ? Number(digits) - 1 : null,
    ac: ad === '$',
    ar: ar === '$',
  }
}
/** A complete single-cell address, e.g. A1 or $B$7 (both column and row present). */
export const isCellRef = (s: string): boolean => {
  const p = parseRefPart(s)
  return !!p && p.c !== null && p.r !== null
}

// ---- AST -----------------------------------------------------------------------------------
export type Node =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'err'; v: CellErr }
  | { k: 'ref'; sheet: string | null; p: RefPart }
  | { k: 'range'; sheet: string | null; a: RefPart; b: RefPart }
  | { k: 'fn'; name: string; args: Node[] }
  | { k: 'bin'; op: string; l: Node; r: Node }
  | { k: 'neg'; x: Node }
  | { k: 'pct'; x: Node }
  | { k: 'arr'; rows: Node[][] }

// ---- tokenizer ------------------------------------------------------------------------------
type Tok =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'name'; v: string } // identifier, function name, or a reference like $A$1
  | { t: 'sheet'; v: string } // 'Quoted Sheet' before a . or !
  | { t: 'op'; v: string }
  | { t: 'end' }

const OPS2 = ['<=', '>=', '<>']
const OPS1 = '+-*/^%&=<>(),:{};!.'

export function tokenize(src: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (/\s/.test(ch)) { i++; continue }
    if (ch === '"') {
      i++
      let s = ''
      while (i < src.length) {
        if (src[i] === '"') {
          if (src[i + 1] === '"') { s += '"'; i += 2; continue } // "" is an escaped quote
          i++
          break
        }
        s += src[i++]
      }
      out.push({ t: 'str', v: s })
      continue
    }
    if (ch === "'") {
      i++
      let s = ''
      while (i < src.length && src[i] !== "'") s += src[i++]
      i++
      out.push({ t: 'sheet', v: s })
      continue
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      let s = ''
      while (i < src.length && /[0-9.]/.test(src[i])) s += src[i++]
      // exponent form: 1e-3
      if (/[eE]/.test(src[i] || '') && /[0-9+-]/.test(src[i + 1] || '')) {
        s += src[i++]
        if (/[+-]/.test(src[i])) s += src[i++]
        while (i < src.length && /[0-9]/.test(src[i])) s += src[i++]
      }
      out.push({ t: 'num', v: Number(s) })
      continue
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let s = ''
      while (i < src.length && /[A-Za-z0-9_$]/.test(src[i])) s += src[i++]
      out.push({ t: 'name', v: s })
      continue
    }
    const two = src.slice(i, i + 2)
    if (OPS2.includes(two)) { out.push({ t: 'op', v: two }); i += 2; continue }
    if (OPS1.includes(ch)) { out.push({ t: 'op', v: ch }); i++; continue }
    i++ // skip anything unrecognised rather than derailing the whole formula
  }
  out.push({ t: 'end' })
  return out
}

// ---- parser ---------------------------------------------------------------------------------
export function parse(src: string): Node {
  const toks = tokenize(src)
  let i = 0
  const peek = (): Tok => toks[i]
  const isOp = (v: string) => { const t = toks[i]; return t.t === 'op' && t.v === v }
  const eat = (v: string) => { if (isOp(v)) { i++; return true } return false }

  function compareExpr(): Node {
    let l = concatExpr()
    for (;;) {
      const t = peek()
      if (t.t !== 'op' || !['=', '<>', '<', '>', '<=', '>='].includes(t.v)) break
      i++
      l = { k: 'bin', op: t.v, l, r: concatExpr() }
    }
    return l
  }
  function concatExpr(): Node {
    let l = addExpr()
    while (isOp('&')) { i++; l = { k: 'bin', op: '&', l, r: addExpr() } }
    return l
  }
  function addExpr(): Node {
    let l = mulExpr()
    for (;;) {
      const t = peek()
      if (t.t !== 'op' || (t.v !== '+' && t.v !== '-')) break
      i++
      l = { k: 'bin', op: t.v, l, r: mulExpr() }
    }
    return l
  }
  function mulExpr(): Node {
    let l = powExpr()
    for (;;) {
      const t = peek()
      if (t.t !== 'op' || (t.v !== '*' && t.v !== '/')) break
      i++
      l = { k: 'bin', op: t.v, l, r: powExpr() }
    }
    return l
  }
  function powExpr(): Node {
    const l = unary()
    if (isOp('^')) { i++; return { k: 'bin', op: '^', l, r: powExpr() } } // right-assoc
    if (isOp('%')) { i++; return { k: 'pct', x: l } }
    return l
  }
  function unary(): Node {
    if (isOp('-')) { i++; return { k: 'neg', x: unary() } }
    if (isOp('+')) { i++; return unary() }
    return primary()
  }

  function arrayLit(): Node {
    const rows: Node[][] = []
    let row: Node[] = []
    if (!isOp('}')) {
      for (;;) {
        row.push(compareExpr())
        if (eat(',')) continue
        if (eat(';')) { rows.push(row); row = []; continue }
        break
      }
    }
    rows.push(row)
    eat('}')
    return { k: 'arr', rows }
  }

  /** After a name that turned out to be a reference, consume an optional `: end`. */
  function finishRef(sheet: string | null, a: RefPart): Node {
    if (!isOp(':')) {
      if (a.c === null || a.r === null) return { k: 'err', v: ERR.name } // bare `A` is not a value
      return { k: 'ref', sheet, p: a }
    }
    i++
    const t = peek()
    let b: RefPart | null = null
    if (t.t === 'name') { i++; b = parseRefPart(t.v) }
    else if (t.t === 'num') { i++; b = parseRefPart(String(t.v)) } // A1:5 style row end
    if (!b) return { k: 'err', v: ERR.ref }
    return { k: 'range', sheet, a, b }
  }

  function primary(): Node {
    const t = peek()
    if (t.t === 'end') return { k: 'err', v: ERR.error }
    if (t.t === 'op' && t.v === '(') { i++; const v = compareExpr(); eat(')'); return v }
    if (t.t === 'op' && t.v === '{') { i++; return arrayLit() }
    if (t.t === 'num') { i++; return { k: 'num', v: t.v } }
    if (t.t === 'str') { i++; return { k: 'str', v: t.v } }
    if (t.t === 'sheet') {
      i++
      if (!eat('.') && !eat('!')) return { k: 'err', v: ERR.ref }
      const n = peek()
      if (n.t !== 'name') return { k: 'err', v: ERR.ref }
      i++
      const p = parseRefPart(n.v)
      return p ? finishRef(t.v, p) : { k: 'err', v: ERR.ref }
    }
    if (t.t === 'name') {
      i++
      const word = t.v
      if (isOp('(')) {
        i++
        const args: Node[] = []
        if (!isOp(')')) {
          for (;;) {
            args.push(compareExpr())
            if (eat(',')) continue
            break
          }
        }
        eat(')')
        return { k: 'fn', name: word.toUpperCase(), args }
      }
      if (isOp('.') || isOp('!')) {
        i++
        const n = peek()
        if (n.t !== 'name') return { k: 'err', v: ERR.ref }
        i++
        const p = parseRefPart(n.v)
        return p ? finishRef(word, p) : { k: 'err', v: ERR.ref }
      }
      const up = word.toUpperCase()
      if (up === 'TRUE') return { k: 'bool', v: true }
      if (up === 'FALSE') return { k: 'bool', v: false }
      const p = parseRefPart(word)
      if (p) return finishRef(null, p)
      return { k: 'err', v: ERR.name }
    }
    i++
    return { k: 'err', v: ERR.error }
  }

  return compareExpr()
}
