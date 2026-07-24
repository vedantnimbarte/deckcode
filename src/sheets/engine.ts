// The recalculation engine: a parse cache, a dependency graph, and spill regions.
//
// The problem this replaces: Grid.tsx did `useMemo(() => makeEvaluator(wb), [wb])`, and every
// keystroke produces a *new* Workbook object, so the entire memo was thrown away on every edit
// and every visible cell re-evaluated from scratch. The fix is to key the engine's lifetime on
// `wb.id` rather than on object identity, and to diff two Workbook objects by pointer compare —
// which is free, because store.ts's mapSheet/setCell reuse every untouched Sheet and Cell object.

import { evaluate, type Ctx, type RangeRef } from './formula/eval.ts'
import { addr, colToNum, numToCol, parse, type Node } from './formula/parse.ts'
import { FUNCS, VOLATILE } from './formula/funcs/index.ts'
import {
  ERR, asMatrix, at, isMatrix, type Scalar, type Value,
} from './formula/values.ts'
import type { Sheet, Workbook } from './types.ts'

void FUNCS // ensure the registry module is evaluated before any formula runs

const CELL_RE = /^([A-Za-z]{1,3})(\d+)$/
const keyOf = (sheet: string, a1: string) => `${sheet}!${a1}`

function a1ToRC(a1: string): { c: number; r: number } | null {
  const m = CELL_RE.exec(a1)
  return m ? { c: colToNum(m[1]), r: Number(m[2]) - 1 } : null
}

const inRef = (ref: RangeRef, sheet: string, c: number, r: number): boolean =>
  (ref.sheet ?? sheet).toLowerCase() === sheet.toLowerCase() &&
  c >= ref.c0 && c <= ref.c1 && r >= ref.r0 && r <= ref.r1

export class Engine {
  private wb: Workbook | null = null
  private byName = new Map<string, Sheet>()
  private cache = new Map<string, Value>()
  private asts = new Map<string, Node>()
  /** Ranges each cell read, so its edges can be withdrawn when it is invalidated. */
  private reads = new Map<string, RangeRef[]>()
  /** Per-sheet list of (range, reader). Linear scan on invalidation.
   *  ponytail: linear over range-reading formulas; an interval tree if a workbook ever holds
   *  thousands of them. */
  private index = new Map<string, { ref: RangeRef; key: string }[]>()
  private volatileCells = new Set<string>()
  /** Anchor cell → the region its array result occupies. */
  private spillRegion = new Map<string, { w: number; h: number; sheet: string; c: number; r: number }>()
  /** Any covered cell → its anchor. */
  private spillOwner = new Map<string, string>()
  /** Exposed for the self-check: proves a formula filled down N rows parses once. */
  parses = 0
  /** Formula cells actually computed (not served from cache). The self-check asserts that an
   *  edit recomputes exactly the affected cells and leaves independent ones alone. */
  evals = 0

  /** Point the engine at the latest Workbook object and invalidate exactly what changed. */
  sync(wb: Workbook): this {
    const prev = this.wb
    this.wb = wb
    const structural =
      !prev ||
      prev.id !== wb.id ||
      prev.sheets.length !== wb.sheets.length ||
      wb.sheets.some((s, i) => prev.sheets[i]?.id !== s.id || prev.sheets[i]?.name !== s.name)

    this.byName = new Map(wb.sheets.map((s) => [s.name.toLowerCase(), s]))

    if (structural) this.reset()
    else {
      for (const key of this.changedCells(prev!, wb)) this.invalidate(key)
      for (const key of [...this.volatileCells]) this.invalidate(key)
    }
    this.recompute()
    return this
  }

  private reset() {
    this.cache.clear()
    this.reads.clear()
    this.index.clear()
    this.volatileCells.clear()
    this.spillRegion.clear()
    this.spillOwner.clear()
  }

  /** Changed cells, by object identity. Untouched sheets cost one pointer compare. */
  private changedCells(prev: Workbook, next: Workbook): string[] {
    const out: string[] = []
    for (let i = 0; i < next.sheets.length; i++) {
      const a = prev.sheets[i]
      const b = next.sheets[i]
      if (a === b || a.cells === b.cells) continue
      const seen = new Set<string>([...Object.keys(a.cells), ...Object.keys(b.cells)])
      for (const a1 of seen) if (a.cells[a1] !== b.cells[a1]) out.push(keyOf(b.name, a1))
    }
    return out
  }

  /** Drop a cell's cached value and edges, then everything that read it, transitively. */
  private invalidate(key: string, seen = new Set<string>()) {
    if (seen.has(key)) return
    seen.add(key)
    this.cache.delete(key)
    this.volatileCells.delete(key)

    const [sheet, a1] = splitKey(key)
    const rc = a1ToRC(a1)

    // withdraw this cell's own edges
    const mine = this.reads.get(key)
    if (mine) {
      this.reads.delete(key)
      for (const ref of mine) {
        const bucket = this.index.get((ref.sheet ?? sheet).toLowerCase())
        if (bucket) this.index.set((ref.sheet ?? sheet).toLowerCase(), bucket.filter((e) => e.key !== key))
      }
    }

    // release a spill region this cell owned
    const region = this.spillRegion.get(key)
    if (region) {
      this.spillRegion.delete(key)
      for (let r = 0; r < region.h; r++)
        for (let c = 0; c < region.w; c++) {
          const covered = keyOf(region.sheet, addr(region.c + c, region.r + r))
          if (this.spillOwner.get(covered) === key) {
            this.spillOwner.delete(covered)
            this.cache.delete(covered)
          }
        }
    }

    if (!rc) return
    for (const entry of this.index.get(sheet.toLowerCase()) ?? []) {
      if (inRef(entry.ref, sheet, rc.c, rc.r)) this.invalidate(entry.key, seen)
    }
  }

  /**
   * Evaluate every formula cell that has no cached value. This is eager rather than on-demand
   * because spill regions have to exist before any *other* cell reads into them; the dependency
   * graph is what keeps it cheap, since only invalidated cells lack a cached value.
   */
  private recompute() {
    const wb = this.wb
    if (!wb) return
    const before = this.spillRegion.size
    this.pass()
    // A newly-registered spill can change what a cell that read into the region sees.
    // ponytail: one extra pass, not a fixed point — a formula chain through two *new* spill
    // regions in one edit could still read stale. Iterate if that ever shows up in practice.
    if (this.spillRegion.size !== before) {
      for (const [covered] of this.spillOwner) this.invalidate(covered)
      this.pass()
    }
  }

  private pass() {
    const wb = this.wb!
    for (const sheet of wb.sheets) {
      for (const a1 of Object.keys(sheet.cells)) {
        if (!sheet.cells[a1]?.v.startsWith('=')) continue
        const key = keyOf(sheet.name, a1)
        if (!this.cache.has(key)) this.value(sheet.name, a1)
      }
    }
  }

  // ---- reading ------------------------------------------------------------------------------

  value(sheetName: string, a1: string, visiting: Set<string> = new Set()): Scalar {
    const sheet = this.byName.get(sheetName.toLowerCase())
    if (!sheet) return ERR.ref
    const key = keyOf(sheet.name, a1)

    const cached = this.cache.get(key)
    if (cached !== undefined) return isMatrix(cached) ? (cached.v[0] ?? '') : cached
    if (visiting.has(key)) return ERR.circ

    const raw = sheet.cells[a1]?.v ?? ''
    if (!raw.startsWith('=')) {
      // A blank cell may be covered by a neighbour's spilled array.
      const owner = this.spillOwner.get(key)
      if (owner && raw === '') {
        const region = this.spillRegion.get(owner)
        const m = this.cache.get(owner)
        if (region && m && isMatrix(m)) {
          const rc = a1ToRC(a1)!
          return at(m, rc.c - region.c, rc.r - region.r)
        }
      }
      return literal(raw)
    }

    visiting.add(key)
    this.evals++
    const rc = a1ToRC(a1) ?? { c: 0, r: 0 }
    const reads: RangeRef[] = []
    const ctx: Ctx = {
      sheet: sheet.name,
      here: rc,
      cell: (s, c, r) => this.value(s ?? sheet.name, addr(c, r), visiting),
      extent: (s) => {
        const target = s ? this.byName.get(s.toLowerCase()) : sheet
        return target ? { rows: target.rows, cols: target.cols } : null
      },
      dep: (ref) => reads.push({ ...ref, sheet: ref.sheet ?? sheet.name }),
    }

    let out: Value
    try {
      out = evaluate(this.ast(raw.slice(1)), ctx)
    } catch {
      out = ERR.error // a runaway recursion or similar is still a cell error, not a crash
    }
    visiting.delete(key)

    // Spill registration can add one more edge (see below), so it runs before edges are recorded.
    out = this.registerSpill(key, sheet, rc, out, reads)

    this.reads.set(key, reads)
    for (const ref of reads) {
      const bucket = (ref.sheet ?? sheet.name).toLowerCase()
      const list = this.index.get(bucket) ?? []
      list.push({ ref, key })
      this.index.set(bucket, list)
    }
    if (usesVolatile(this.ast(raw.slice(1)))) this.volatileCells.add(key)

    this.cache.set(key, out)
    return isMatrix(out) ? (out.v[0] ?? '') : out
  }

  /**
   * An array result occupies a region below/right of its anchor. Values are never written into
   * `sheet.cells` — a workbook saved by this engine and reopened by an older build shows the
   * anchor's first element, which is exactly what the old engine's `scalar(result)` did.
   */
  private registerSpill(
    key: string,
    sheet: Sheet,
    rc: { c: number; r: number },
    out: Value,
    reads: RangeRef[],
  ): Value {
    if (!isMatrix(out) || out.w * out.h <= 1) return out
    const m = asMatrix(out)
    // The anchor depends on its own output region: typing into a covered cell must re-run it
    // (producing #SPILL!), and clearing that cell again must restore the array. Registering the
    // edge on both paths is what makes it recover rather than stay stuck.
    reads.push({
      sheet: sheet.name,
      c0: rc.c, c1: rc.c + m.w - 1,
      r0: rc.r, r1: rc.r + m.h - 1,
    })
    for (let r = 0; r < m.h; r++)
      for (let c = 0; c < m.w; c++) {
        if (c === 0 && r === 0) continue
        const target = addr(rc.c + c, rc.r + r)
        if ((sheet.cells[target]?.v ?? '') !== '') return ERR.spill
      }
    this.spillRegion.set(key, { w: m.w, h: m.h, sheet: sheet.name, c: rc.c, r: rc.r })
    for (let r = 0; r < m.h; r++)
      for (let c = 0; c < m.w; c++) {
        this.spillOwner.set(keyOf(sheet.name, addr(rc.c + c, rc.r + r)), key)
      }
    return out
  }

  private ast(src: string): Node {
    const hit = this.asts.get(src)
    if (hit) return hit
    this.parses++
    const node = parse(src)
    this.asts.set(src, node)
    return node
  }

  /** True when this cell renders a value spilled from elsewhere (the grid greys these). */
  isSpilled(sheetName: string, a1: string): boolean {
    const owner = this.spillOwner.get(keyOf(sheetName, a1))
    return !!owner && owner !== keyOf(sheetName, a1)
  }

  /**
   * The used extent of a sheet. Replaces three independent re-derivations that each regexed
   * Object.keys(cells): dash/data.ts bounds(), SharePage.tsx and Grid.tsx lastUsedRow.
   */
  usedRange(sheetId: string): { rows: number; cols: number } {
    const sheet = this.wb?.sheets.find((s) => s.id === sheetId) ?? this.wb?.sheets[0]
    if (!sheet) return { rows: 0, cols: 0 }
    let rows = 0
    let cols = 0
    for (const a1 of Object.keys(sheet.cells)) {
      if ((sheet.cells[a1]?.v ?? '') === '') continue
      const rc = a1ToRC(a1)
      if (!rc) continue
      rows = Math.max(rows, rc.r + 1)
      cols = Math.max(cols, rc.c + 1)
    }
    for (const [covered] of this.spillOwner) {
      const [name, a1] = splitKey(covered)
      if (name !== sheet.name) continue
      const rc = a1ToRC(a1)
      if (!rc) continue
      rows = Math.max(rows, rc.r + 1)
      cols = Math.max(cols, rc.c + 1)
    }
    return { rows, cols }
  }
}

function splitKey(key: string): [string, string] {
  const i = key.lastIndexOf('!')
  return [key.slice(0, i), key.slice(i + 1)]
}

function literal(raw: string): Scalar {
  if (raw === '') return ''
  const n = Number(raw)
  return raw.trim() !== '' && !Number.isNaN(n) ? n : raw
}

function usesVolatile(node: Node): boolean {
  switch (node.k) {
    case 'fn': return VOLATILE.has(node.name) || node.args.some(usesVolatile)
    case 'bin': return usesVolatile(node.l) || usesVolatile(node.r)
    case 'neg':
    case 'pct': return usesVolatile(node.x)
    case 'arr': return node.rows.some((r) => r.some(usesVolatile))
    default: return false
  }
}

// One engine per workbook id, so the cache survives the new-Workbook-per-keystroke pattern.
const engines = new Map<string, Engine>()

export function getEngine(wb: Workbook): Engine {
  let e = engines.get(wb.id)
  if (!e) engines.set(wb.id, (e = new Engine()))
  e.sync(wb)
  return e
}

/** Drop a workbook's engine — call when a workbook is deleted or closed. */
export const dropEngine = (id: string) => void engines.delete(id)

export { addr, colToNum, numToCol }
