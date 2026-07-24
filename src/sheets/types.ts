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

export type Sheet = {
  id: string
  name: string
  rows: number
  cols: number
  cells: Record<string, Cell>
  colW?: Record<number, number>
  freeze?: { rows: number; cols: number }
  cf?: CondFormat[]
}
export type Workbook = {
  id: string
  name: string
  sheets: Sheet[]
  updatedAt: number
  fav?: boolean
}
