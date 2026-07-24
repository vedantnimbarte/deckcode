// File import → sheets. CSV is hand-rolled (RFC-4180-ish: quotes, escaped quotes, embedded
// newlines). XLSX/XLS go through SheetJS, dynamically imported so the ~1MB lib stays out of the
// main bundle and only loads when someone actually imports a spreadsheet.
import { addr, type Cell, type Sheet } from './formula.ts'

const uid = () => (crypto.randomUUID?.() || `s${Math.random().toString(36).slice(2)}${Date.now()}`)

export function parseCSV(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cur = ''
  let quoted = false
  const t = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]
    if (quoted) {
      if (ch === '"') { if (t[i + 1] === '"') { cur += '"'; i++ } else quoted = false }
      else cur += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(cur); cur = '' }
    else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = '' }
    else cur += ch
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row) }
  return rows
}

// Rows (string matrix) → a sparse Sheet. Empty cells are skipped.
export function rowsToSheet(name: string, rows: string[][]): Sheet {
  const cols = Math.max(1, ...rows.map((r) => r.length))
  const cells: Record<string, Cell> = {}
  rows.forEach((r, ri) => r.forEach((v, ci) => { if (v !== '' && v != null) cells[addr(ci, ri)] = { v: String(v) } }))
  return { id: uid(), name: name.slice(0, 31) || 'Sheet1', rows: Math.max(100, rows.length + 10), cols: Math.max(26, cols + 2), cells }
}

// Parse a File into one or more sheets. Throws with a plain message on unsupported/failed files.
export async function importFile(file: File): Promise<Sheet[]> {
  const ext = file.name.toLowerCase().split('.').pop() || ''
  if (ext === 'csv' || ext === 'tsv' || ext === 'txt') {
    const text = await file.text()
    const rows = parseCSV(text)
    if (!rows.length) throw new Error('That file looks empty.')
    return [rowsToSheet(file.name.replace(/\.[^.]+$/, ''), rows)]
  }
  if (ext === 'xlsx' || ext === 'xls' || ext === 'xlsm') {
    const XLSX = await import('xlsx')
    const buf = await file.arrayBuffer()
    const wb = XLSX.read(buf, { type: 'array' })
    const sheets = wb.SheetNames.map((sn) => {
      const rows = XLSX.utils.sheet_to_json<string[]>(wb.Sheets[sn], { header: 1, raw: false, defval: '' }) as unknown as string[][]
      return rowsToSheet(sn, rows)
    })
    if (!sheets.length) throw new Error('No sheets found in that workbook.')
    return sheets
  }
  throw new Error(`Can't import .${ext} — use CSV or XLSX.`)
}
