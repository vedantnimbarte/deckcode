// Clipboard interchange. Native `copy`/`cut`/`paste` events with TSV in text/plain and an HTML
// table in text/html — that pair is what Excel, Google Sheets and Numbers all read and write, so
// round-tripping works with no dependency.

/** Serialise a grid to TSV, quoting only fields that would otherwise break the format. */
export function toTSV(rows: string[][]): string {
  return rows
    .map((row) =>
      row
        .map((cell) => (/[\t\n\r"]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell))
        .join('\t'),
    )
    .join('\n')
}

/** Parse TSV, honouring quoted fields that contain tabs or newlines. */
export function parseTSV(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const src = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++ }
        else quoted = false
      } else field += ch
      continue
    }
    if (ch === '"' && field === '') { quoted = true; continue }
    if (ch === '\t') { row.push(field); field = ''; continue }
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue }
    field += ch
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  // A trailing newline should not produce a phantom row.
  return rows.filter((r, i) => i < rows.length - 1 || r.some((c) => c !== ''))
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** An HTML table, so pasting into Sheets/Excel keeps the grid shape rather than one long line. */
export const toHTML = (rows: string[][]): string =>
  `<table>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`
