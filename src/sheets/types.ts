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
export type Sheet = {
  id: string
  name: string
  rows: number
  cols: number
  cells: Record<string, Cell>
  colW?: Record<number, number>
}
export type Workbook = {
  id: string
  name: string
  sheets: Sheet[]
  updatedAt: number
  fav?: boolean
}
