// Workbook shape. Extracted from formula.ts so the engine can import it without a cycle back
// through the barrel. Every field added since the original is optional, so existing
// dc:sheet:<id> blobs and sheets/<id>.json files parse unchanged.

export type NumFmt = 'gen' | 'int' | '1dp' | '2dp' | 'usd' | 'pct' | 'comma' | 'date'
export type CellFormat = {
  b?: boolean
  i?: boolean
  a?: 'l' | 'c' | 'r'
  num?: NumFmt
  fill?: string
  color?: string
}
export type Cell = { v: string; f?: CellFormat }

export type CondOp =
  | 'gt' | 'lt' | 'eq' | 'ne' | 'between' | 'contains' | 'empty' | 'notempty' | 'formula'
export type CondRule = { op: CondOp; v?: string; v2?: string }
/** `then` is deliberately a CellFormat — the same type the toolbar writes, so the grid's
 *  existing inline style object renders a conditional rule with no new rendering code. */
export type CondFormat = { id: string; range: string; when: CondRule; then: CellFormat }

// Type-only imports — erased at build time, so this file stays free of runtime dependencies.
import type { Agg } from '../dash/data.ts'
import type { EmbedSpec } from '../shell/embed.ts'

/** A pivot definition. Its OUTPUT is never stored — see pivot.ts. */
export type Pivot = {
  id: string
  src: string // source range, e.g. 'A1:D100' (row 0 = headers)
  anchor: string // top-left cell of the computed output
  rows: string[] // row fields
  cols: string[] // column fields
  vals: { field: string; agg: Agg }[]
}

/** A chart floating over the grid — an object, not a cell. */
export type SheetChartBox = { id: string; spec: EmbedSpec; at: { a1: string; w: number; h: number } }

export type Sheet = {
  id: string
  name: string
  rows: number
  cols: number
  cells: Record<string, Cell>
  colW?: Record<number, number>
  freeze?: { rows: number; cols: number }
  cf?: CondFormat[]
  pivots?: Pivot[]
  charts?: SheetChartBox[]
}
export type Workbook = {
  id: string
  name: string
  sheets: Sheet[]
  updatedAt: number
  fav?: boolean
}
