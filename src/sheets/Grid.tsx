import { useEffect, useMemo, useRef, useState } from 'react'
import { addr, cellDisplay, colToNum, getEngine, numToCol, isNumeric, type CellFormat, type NumFmt, type Sheet, type Workbook } from './formula.ts'
import { setCell, setCells, setFormat, setFreeze, setCF, setPivots, setCharts, mapSheet } from './store.ts'
import { cfFormat, newRule } from './condFormat.ts'
import { computePivot, newPivot } from './pivot.ts'
import { readTable } from '../dash/data.ts'
import { renderEmbedSVG } from '../shell/embed.ts'
import { EmbedPicker } from '../shell/EmbedPicker.tsx'
import type { Agg } from '../dash/data.ts'
import type { CondFormat, CondOp, Pivot, SheetChartBox } from './types.ts'
import { fillEntries } from './fill.ts'
import { parseTSV, toHTML, toTSV } from './clipboard.ts'

const ROW_H = 30
const COL_W = 108
const GUTTER = 52
const HEAD_H = 30
const OVERSCAN = 6

type Sel = { ar: number; ac: number; fr: number; fc: number } // anchor + focus
const rect = (s: Sel) => ({ r0: Math.min(s.ar, s.fr), r1: Math.max(s.ar, s.fr), c0: Math.min(s.ac, s.fc), c1: Math.max(s.ac, s.fc) })
const inRect = (s: Sel, r: number, c: number) => { const R = rect(s); return r >= R.r0 && r <= R.r1 && c >= R.c0 && c <= R.c1 }

const NUM_FMTS: { id: NumFmt; label: string }[] = [
  { id: 'gen', label: 'General' }, { id: 'comma', label: '1,000' }, { id: 'int', label: 'Integer' },
  { id: '2dp', label: '0.00' }, { id: 'usd', label: '$ USD' }, { id: 'pct', label: '% Percent' },
]
const FILLS = ['', '#f5e9e2', '#e9efe6', '#eae6f0', '#f0ece0', '#e4e9f0']
const OP_LABEL: Record<CondOp, string> = {
  gt: 'greater than', lt: 'less than', eq: 'equals', ne: 'not equal', between: 'between',
  contains: 'contains', empty: 'is empty', notempty: 'is not empty', formula: 'formula',
}

export function Grid({ wb, sheetId, onChange }: { wb: Workbook; sheetId: string; onChange: (wb: Workbook) => void }) {
  const sheet = wb.sheets.find((s) => s.id === sheetId)!
  // No useMemo: the engine is keyed on wb.id and diffs the incoming Workbook itself, so its
  // cache survives the new-Workbook-per-keystroke pattern that used to discard the whole memo.
  const ev = getEngine(wb)
  const [sel, setSel] = useState<Sel>({ ar: 0, ac: 0, fr: 0, fc: 0 })
  const [edit, setEdit] = useState<{ a1: string; text: string; src: 'grid' | 'bar' } | null>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [scrollLeft, setScrollLeft] = useState(0)
  const [viewH, setViewH] = useState(600)
  const [filter, setFilter] = useState('')
  const [find, setFind] = useState<{ q: string; repl: string } | null>(null)
  const [resizing, setResizing] = useState<{ c: number; w: number } | null>(null)
  const [dragFill, setDragFill] = useState<{ r: number; c: number } | null>(null)
  const [rulesOpen, setRulesOpen] = useState(false)
  const [pivotsOpen, setPivotsOpen] = useState(false)
  const [chartEdit, setChartEdit] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const raf = useRef<number>()

  const cw = (c: number) => (resizing?.c === c ? resizing.w : sheet.colW?.[c] ?? COL_W)
  const colX = (c: number) => { let x = 0; for (let i = 0; i < c; i++) x += cw(i); return x }
  const totalW = colX(sheet.cols)
  const freeze = sheet.freeze
  const startResize = (c: number, e: React.MouseEvent) => {
    e.preventDefault(); e.stopPropagation()
    const startX = e.clientX, startW = cw(c)
    const onMove = (ev: MouseEvent) => setResizing({ c, w: Math.max(48, startW + ev.clientX - startX) })
    const onUp = (ev: MouseEvent) => {
      removeEventListener('mousemove', onMove); removeEventListener('mouseup', onUp)
      const w = Math.max(48, startW + ev.clientX - startX)
      onChange(mapSheet(wb, sheetId, (s) => ({ ...s, colW: { ...s.colW, [c]: w } })))
      setResizing(null)
    }
    addEventListener('mousemove', onMove); addEventListener('mouseup', onUp)
  }

  useEffect(() => { const el = scroller.current; if (el) setViewH(el.clientHeight) }, [])
  const onScroll = () => {
    if (raf.current) cancelAnimationFrame(raf.current)
    raf.current = requestAnimationFrame(() => {
      setScrollTop(scroller.current?.scrollTop || 0)
      setScrollLeft(scroller.current?.scrollLeft || 0)
    })
  }

  // Visual, non-destructive filter. Rows are laid out by their position in `visible`, not by
  // their absolute index — the old code kept each surviving row at its original `top`, which
  // left holes in the grid wherever a row was filtered out.
  const activeCol = sel.fc
  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase()
    const out: number[] = []
    for (let r = 0; r < sheet.rows; r++) {
      if (!q || r === 0 || cellDisplay(ev, sheet, addr(activeCol, r)).toLowerCase().includes(q)) out.push(r)
    }
    return out
  }, [filter, activeCol, sheet, ev])
  const visualOf = useMemo(() => {
    if (!filter.trim()) return (r: number) => r
    const map = new Map(visible.map((r, i) => [r, i]))
    return (r: number) => map.get(r) ?? 0
  }, [visible, filter])

  // Pivot output is computed here and never written to cells — the grid consults this map exactly
  // like the engine's spill overlay. ponytail: recomputed whenever the workbook object changes
  // rather than through the dependency graph, which keeps pivot.ts out of the engine's import
  // cycle; fine because an edit always produces a new Workbook, so it can never be stale.
  const pivotMap = useMemo(() => {
    const out = new Map<string, string>()
    for (const p of sheet.pivots ?? []) {
      const anchor = a1RC(p.anchor)
      if (!anchor) continue
      const res = computePivot(readTable(wb, sheetId, p.src), p)
      for (const [rel, v] of res.cells) {
        const rc = a1RC(rel)
        if (rc) out.set(addr(anchor.c + rc.c, anchor.r + rc.r), v)
      }
    }
    return out
  }, [wb, sheet.pivots, sheetId])

  // Columns available to a pivot, read from its own source range.
  const pivotFields = (p: Pivot): string[] => readTable(wb, sheetId, p.src).columns

  const firstV = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN)
  const lastV = Math.min(visible.length, Math.ceil((scrollTop + viewH) / ROW_H) + OVERSCAN)

  const commit = (a1: string, text: string) => onChange(setCell(wb, sheetId, a1, { v: text }))
  const move = (dr: number, dc: number, extend = false) =>
    setSel((s) => {
      const fr = Math.max(0, Math.min(sheet.rows - 1, s.fr + dr))
      const fc = Math.max(0, Math.min(sheet.cols - 1, s.fc + dc))
      const next = { ar: extend ? s.ar : fr, ac: extend ? s.ac : fc, fr, fc }
      ensureVisible(fr, fc)
      return next
    })
  const ensureVisible = (r: number, c: number) => {
    const el = scroller.current; if (!el) return
    const top = visualOf(r) * ROW_H, bottom = top + ROW_H
    if (top < el.scrollTop) el.scrollTop = top
    else if (bottom > el.scrollTop + el.clientHeight - HEAD_H) el.scrollTop = bottom - el.clientHeight + HEAD_H
    const left = colX(c), right = left + cw(c)
    if (left < el.scrollLeft) el.scrollLeft = left
    else if (right > el.scrollLeft + el.clientWidth - GUTTER) el.scrollLeft = right - el.clientWidth + GUTTER
  }
  // Find next cell whose display contains the query, scanning from the current focus.
  const findNext = (q: string) => {
    if (!q) return
    const needle = q.toLowerCase()
    const total = sheet.rows * sheet.cols
    const start = sel.fr * sheet.cols + sel.fc
    for (let k = 1; k <= total; k++) {
      const idx = (start + k) % total
      const r = Math.floor(idx / sheet.cols), c = idx % sheet.cols
      if (cellDisplay(ev, sheet, addr(c, r)).toLowerCase().includes(needle)) { setSel({ ar: r, ac: c, fr: r, fc: c }); ensureVisible(r, c); return }
    }
  }
  // One setCells write rather than one per hit — replace-all used to copy the whole cells
  // record per replacement.
  const replaceAll = (q: string, repl: string) => {
    if (!q) return
    const entries = Object.entries(sheet.cells)
      .filter(([, cell]) => cell.v.includes(q))
      .map(([a1, cell]) => [a1, { v: cell.v.split(q).join(repl) }] as [string, { v: string }])
    if (entries.length) onChange(setCells(wb, sheetId, entries))
  }

  const startEdit = (seed?: string, src: 'grid' | 'bar' = 'grid') => {
    const a1 = addr(sel.fc, sel.fr)
    setEdit({ a1, text: seed ?? (sheet.cells[a1]?.v ?? ''), src })
  }
  const endEdit = (commitIt: boolean, dr = 0, dc = 0) => {
    if (edit && commitIt) commit(edit.a1, edit.text)
    setEdit(null)
    if (dr || dc) move(dr, dc)
    scroller.current?.focus()
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (edit) return
    const k = e.key
    const mod = e.ctrlKey || e.metaKey
    if (k === 'ArrowUp') { e.preventDefault(); move(-1, 0, e.shiftKey) }
    else if (k === 'ArrowDown') { e.preventDefault(); move(1, 0, e.shiftKey) }
    else if (k === 'ArrowLeft') { e.preventDefault(); move(0, -1, e.shiftKey) }
    else if (k === 'ArrowRight') { e.preventDefault(); move(0, 1, e.shiftKey) }
    else if (k === 'Tab') { e.preventDefault(); move(0, e.shiftKey ? -1 : 1) }
    else if (k === 'Enter') { e.preventDefault(); startEdit() }
    else if (k === 'F2') { e.preventDefault(); startEdit() }
    else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); clearSel() }
    else if (k === 'Home') { e.preventDefault(); setSel({ ar: sel.fr, ac: 0, fr: sel.fr, fc: 0 }); ensureVisible(sel.fr, 0) }
    else if (k.length === 1 && !mod) { e.preventDefault(); startEdit(k) }
  }
  const clearSel = () => {
    const R = rect(sel)
    const entries: [string, undefined][] = []
    for (let r = R.r0; r <= R.r1; r++) for (let c = R.c0; c <= R.c1; c++) entries.push([addr(c, r), undefined])
    onChange(setCells(wb, sheetId, entries))
  }

  // ---- clipboard: TSV in text/plain, an HTML table in text/html — what every spreadsheet reads.
  const selRows = (): string[][] => {
    const R = rect(sel)
    const out: string[][] = []
    for (let r = R.r0; r <= R.r1; r++) {
      const row: string[] = []
      for (let c = R.c0; c <= R.c1; c++) row.push(cellDisplay(ev, sheet, addr(c, r)))
      out.push(row)
    }
    return out
  }
  const onCopy = (e: React.ClipboardEvent, cut = false) => {
    if (edit) return
    const rows = selRows()
    e.clipboardData.setData('text/plain', toTSV(rows))
    e.clipboardData.setData('text/html', toHTML(rows))
    e.preventDefault()
    if (cut) clearSel()
  }
  const onPaste = (e: React.ClipboardEvent) => {
    if (edit) return
    const text = e.clipboardData.getData('text/plain')
    if (!text) return
    e.preventDefault()
    const rows = parseTSV(text)
    const entries: [string, { v: string }][] = []
    rows.forEach((row, dr) =>
      row.forEach((v, dc) => entries.push([addr(sel.fc + dc, sel.fr + dr), { v }])),
    )
    if (!entries.length) return
    onChange(setCells(wb, sheetId, entries))
    setSel({ ar: sel.fr, ac: sel.fc, fr: sel.fr + rows.length - 1, fc: sel.fc + (rows[0]?.length ?? 1) - 1 })
  }

  // ---- fill handle: drag the selection's bottom-right corner
  const beginFill = (e: React.MouseEvent) => {
    e.preventDefault(); e.stopPropagation()
    const R = rect(sel)
    const onMove = (ev: MouseEvent) => {
      const box = scroller.current?.getBoundingClientRect()
      if (!box) return
      const y = ev.clientY - box.top + (scroller.current?.scrollTop ?? 0) - HEAD_H
      const x = ev.clientX - box.left + (scroller.current?.scrollLeft ?? 0) - GUTTER
      const vr = Math.max(0, Math.min(visible.length - 1, Math.floor(y / ROW_H)))
      let c = 0
      let acc = 0
      while (c < sheet.cols - 1 && acc + cw(c) < x) { acc += cw(c); c++ }
      setDragFill({ r: visible[vr] ?? R.r1, c })
    }
    const onUp = () => {
      removeEventListener('mousemove', onMove); removeEventListener('mouseup', onUp)
      setDragFill((d) => {
        if (d) {
          const dst = { c0: R.c0, r0: R.r0, c1: Math.max(R.c1, d.c), r1: Math.max(R.r1, d.r) }
          const entries = fillEntries(sheet, R, dst)
          if (entries.length) onChange(setCells(wb, sheetId, entries))
        }
        return null
      })
    }
    addEventListener('mousemove', onMove); addEventListener('mouseup', onUp)
  }

  const selA1s = () => { const R = rect(sel); const out: string[] = []; for (let r = R.r0; r <= R.r1; r++) for (let c = R.c0; c <= R.c1; c++) out.push(addr(c, r)); return out }
  const applyFmt = (patch: Parameters<typeof setFormat>[3]) => onChange(setFormat(wb, sheetId, selA1s(), patch))
  const focusCell = sheet.cells[addr(sel.fc, sel.fr)]

  const sortByActive = (dir: 1 | -1) => {
    const R = rect(sel)
    // Sort the used rows below a header (row 0) by the active column, moving whole rows.
    const c = sel.fc
    const r0 = R.r0 === R.r1 ? 1 : R.r0 // no range → sort all data under header
    const r1 = R.r0 === R.r1 ? ev.usedRange(sheetId).rows - 1 : R.r1
    const order: number[] = []
    for (let r = r0; r <= r1; r++) order.push(r)
    order.sort((a, b) => cmpCells(cellDisplay(ev, sheet, addr(c, a)), cellDisplay(ev, sheet, addr(c, b))) * dir)
    onChange(mapSheet(wb, sheetId, (s) => {
      const cells = { ...s.cells }
      const snapshot: Record<number, Record<string, typeof s.cells[string]>> = {}
      for (const r of order) { snapshot[r] = {}; for (let cc = 0; cc < s.cols; cc++) { const k = addr(cc, r); if (cells[k]) { snapshot[r][addr(cc, 0)] = cells[k]; delete cells[k] } } }
      order.forEach((srcR, i) => { const destR = r0 + i; const snap = snapshot[srcR]; for (const [k, v] of Object.entries(snap)) cells[addr(colToNum(/[A-Z]+/.exec(k)![0]), destR)] = v })
      return { ...s, cells }
    }))
  }

  // ---- pivots and charts
  const addPivot = () => {
    const R = rect(sel)
    const src = `${addr(R.c0, R.r0)}:${addr(R.c1, R.r1)}`
    const anchor = addr(R.c1 + 2, R.r0)
    const cols = readTable(wb, sheetId, src).columns
    const p = newPivot(src, anchor)
    // Seed something useful: first column groups the rows, first numeric-looking column sums.
    if (cols.length) p.rows = [cols[0]]
    if (cols.length > 1) p.vals = [{ field: cols[cols.length - 1], agg: 'sum' }]
    onChange(setPivots(wb, sheetId, [...(sheet.pivots ?? []), p]))
    setPivotsOpen(true)
  }
  const patchPivot = (id: string, patch: Partial<Pivot>) =>
    onChange(setPivots(wb, sheetId, (sheet.pivots ?? []).map((p) => (p.id === id ? { ...p, ...patch } : p))))
  const dropPivot = (id: string) => onChange(setPivots(wb, sheetId, (sheet.pivots ?? []).filter((p) => p.id !== id)))

  const addChart = () => {
    const R = rect(sel)
    const id = `ch${Math.random().toString(36).slice(2, 8)}`
    onChange(setCharts(wb, sheetId, [
      ...(sheet.charts ?? []),
      { id, spec: { wbId: wb.id, sheetId, type: 'bar' }, at: { a1: addr(R.c0, R.r1 + 1), w: 420, h: 240 } },
    ]))
    setChartEdit(id)
  }
  const patchChart = (id: string, patch: Partial<SheetChartBox>) =>
    onChange(setCharts(wb, sheetId, (sheet.charts ?? []).map((c) => (c.id === id ? { ...c, ...patch } : c))))
  const dropChart = (id: string) => onChange(setCharts(wb, sheetId, (sheet.charts ?? []).filter((c) => c.id !== id)))
  const dragChart = (id: string, e: React.MouseEvent) => {
    e.preventDefault()
    const box = sheet.charts?.find((c) => c.id === id)
    if (!box) return
    const start = a1RC(box.at.a1) ?? { c: 0, r: 0 }
    const x0 = e.clientX
    const y0 = e.clientY
    const onMove = (ev: MouseEvent) => {
      const dc = Math.round((ev.clientX - x0) / COL_W)
      const dr = Math.round((ev.clientY - y0) / ROW_H)
      patchChart(id, { at: { ...box.at, a1: addr(Math.max(0, start.c + dc), Math.max(0, start.r + dr)) } })
    }
    const onUp = () => { removeEventListener('mousemove', onMove); removeEventListener('mouseup', onUp) }
    addEventListener('mousemove', onMove); addEventListener('mouseup', onUp)
  }

  const addRule = () => {
    const R = rect(sel)
    const range = `${addr(R.c0, R.r0)}:${addr(R.c1, R.r1)}`
    onChange(setCF(wb, sheetId, [...(sheet.cf ?? []), newRule(range)]))
  }
  const patchRule = (id: string, patch: Partial<CondFormat>) =>
    onChange(setCF(wb, sheetId, (sheet.cf ?? []).map((r) => (r.id === id ? { ...r, ...patch } : r))))
  const dropRule = (id: string) => onChange(setCF(wb, sheetId, (sheet.cf ?? []).filter((r) => r.id !== id)))

  const toggleFreeze = () => {
    const R = rect(sel)
    const next = { rows: R.r1 + 1, cols: R.c1 + 1 }
    const same = freeze?.rows === next.rows && freeze?.cols === next.cols
    onChange(setFreeze(wb, sheetId, same ? { rows: 0, cols: 0 } : next))
  }

  // One cell, shared by the normal flow and the frozen overlays so there is a single renderer.
  const CellBox = ({ r, c }: { r: number; c: number }) => {
    const a1 = addr(c, r)
    const cell = sheet.cells[a1]
    const editing = edit?.a1 === a1
    // A pivot's output shows through wherever the user has not typed something themselves.
    const pv = pivotMap.get(a1)
    const disp = editing ? '' : (cell?.v ?? '') === '' && pv !== undefined ? pv : cellDisplay(ev, sheet, a1)
    const numeric = !!disp && (cell?.v.startsWith('=') || !cell ? isNumeric(String(disp).replace(/[$,%\s]/g, '')) : isNumeric(cell.v))
    // Conditional rules sit under the cell's own format, so an explicit user choice always wins.
    const cf = cfFormat(sheet, c, r, disp)
    const f: CellFormat | undefined = cf || cell?.f ? { ...cf, ...cell?.f } : undefined
    const align = f?.a || (numeric ? 'r' : 'l')
    const err = disp.startsWith('#') && (disp.endsWith('!') || disp.endsWith('?') || disp === '#N/A')
    const inFill = dragFill && c >= rect(sel).c0 && c <= Math.max(rect(sel).c1, dragFill.c) && r >= rect(sel).r0 && r <= Math.max(rect(sel).r1, dragFill.r)
    const isFocus = sel.fr === r && sel.fc === c
    return (
      <div
        className={`sheet-cell${inRect(sel, r, c) ? ' sel' : ''}${isFocus ? ' focus' : ''}${err ? ' err' : ''}${inFill ? ' filling' : ''}${ev.isSpilled(sheet.name, a1) ? ' spilled' : ''}${pv !== undefined ? ' pivot' : ''}`}
        style={{ width: cw(c), textAlign: align === 'r' ? 'right' : align === 'c' ? 'center' : 'left', fontWeight: f?.b ? 600 : undefined, fontStyle: f?.i ? 'italic' : undefined, background: f?.fill, color: f?.color }}
        onMouseDown={(e) => { scroller.current?.focus(); if (edit && edit.a1 !== a1) endEdit(true); if (e.shiftKey) setSel((s) => ({ ...s, fr: r, fc: c })); else setSel({ ar: r, ac: c, fr: r, fc: c }) }}
        onDoubleClick={() => { setSel({ ar: r, ac: c, fr: r, fc: c }); setEdit({ a1, text: cell?.v ?? '', src: 'grid' }) }}
      >
        {editing ? (
          <input
            autoFocus={edit.src === 'grid'}
            className="sheet-editor"
            value={edit.text}
            onChange={(e) => setEdit((p) => (p ? { ...p, text: e.target.value } : p))}
            onBlur={() => endEdit(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); endEdit(true, 1, 0) }
              else if (e.key === 'Tab') { e.preventDefault(); endEdit(true, 0, e.shiftKey ? -1 : 1) }
              else if (e.key === 'Escape') { e.preventDefault(); endEdit(false) }
            }}
          />
        ) : (
          <span className="sheet-val">{disp}</span>
        )}
        {isFocus && !editing && <span className="sheet-fill-handle" onMouseDown={beginFill} />}
      </div>
    )
  }

  const Row = ({ r, top }: { r: number; top: number }) => (
    <div className="sheet-row" style={{ top, height: ROW_H }}>
      <div className={`sheet-rowhead${r >= rect(sel).r0 && r <= rect(sel).r1 ? ' on' : ''}`} style={{ width: GUTTER }}>{r + 1}</div>
      {Array.from({ length: sheet.cols }, (_, c) => <CellBox key={c} r={r} c={c} />)}
    </div>
  )

  return (
    <div className="sheet-grid-wrap">
      <FormulaBar
        ref-a1={addr(sel.fc, sel.fr)}
        raw={edit ? edit.text : focusCell?.v ?? ''}
        editing={!!edit}
        onChange={(v) => setEdit((e) => ({ a1: e?.a1 ?? addr(sel.fc, sel.fr), text: v, src: e?.src ?? 'bar' }))}
        onFocusInput={() => !edit && startEdit(undefined, 'bar')}
        onCommit={() => endEdit(true, 1, 0)}
      />
      <Toolbar
        fmt={focusCell?.f}
        onBold={() => applyFmt({ b: !focusCell?.f?.b })}
        onItalic={() => applyFmt({ i: !focusCell?.f?.i })}
        onAlign={(a) => applyFmt({ a })}
        onNum={(num) => applyFmt({ num: num === 'gen' ? undefined : num })}
        onFill={(fill) => applyFmt({ fill: fill || undefined })}
        onSort={sortByActive}
        onAddRows={() => onChange(mapSheet(wb, sheetId, (s) => ({ ...s, rows: s.rows + 50 })))}
        onAddCols={() => onChange(mapSheet(wb, sheetId, (s) => ({ ...s, cols: s.cols + 10 })))}
        filter={filter}
        onFilter={setFilter}
        onFind={() => setFind((f) => (f ? null : { q: '', repl: '' }))}
        frozen={!!(freeze?.rows || freeze?.cols)}
        onFreeze={toggleFreeze}
        rules={sheet.cf?.length ?? 0}
        onRules={() => setRulesOpen((o) => !o)}
        pivots={sheet.pivots?.length ?? 0}
        onPivots={() => setPivotsOpen((o) => !o)}
        onChart={addChart}
      />
      {pivotsOpen && (
        <div className="sheet-rules">
          <button onClick={addPivot}>+ Pivot from {addr(rect(sel).c0, rect(sel).r0)}:{addr(rect(sel).c1, rect(sel).r1)}</button>
          {(sheet.pivots ?? []).map((p) => {
            const fields = pivotFields(p)
            return (
              <span key={p.id} className="sheet-rule">
                <input className="sheet-rule-range" value={p.src} onChange={(e) => patchPivot(p.id, { src: e.target.value })} title="Source range" />
                <span className="sheet-rule-at">→</span>
                <input className="sheet-rule-at-in" value={p.anchor} onChange={(e) => patchPivot(p.id, { anchor: e.target.value })} title="Output anchor" />
                <select value={p.rows[0] ?? ''} onChange={(e) => patchPivot(p.id, { rows: e.target.value ? [e.target.value] : [] })} title="Rows">
                  <option value="">rows…</option>
                  {fields.map((f) => <option key={f} value={f}>{f}</option>)}
                </select>
                <select value={p.cols[0] ?? ''} onChange={(e) => patchPivot(p.id, { cols: e.target.value ? [e.target.value] : [] })} title="Columns">
                  <option value="">columns…</option>
                  {fields.map((f) => <option key={f} value={f}>{f}</option>)}
                </select>
                <select value={p.vals[0]?.field ?? ''} onChange={(e) => patchPivot(p.id, { vals: e.target.value ? [{ field: e.target.value, agg: p.vals[0]?.agg ?? 'sum' }] : [] })} title="Values">
                  <option value="">count</option>
                  {fields.map((f) => <option key={f} value={f}>{f}</option>)}
                </select>
                <select value={p.vals[0]?.agg ?? 'sum'} onChange={(e) => patchPivot(p.id, { vals: [{ field: p.vals[0]?.field ?? '', agg: e.target.value as Agg }] })} title="Aggregate">
                  {(['sum', 'avg', 'count', 'min', 'max'] as Agg[]).map((a) => <option key={a} value={a}>{a}</option>)}
                </select>
                <button className="sheet-rule-x" onClick={() => dropPivot(p.id)} title="Delete pivot">×</button>
              </span>
            )
          })}
          <button className="sheet-find-x" onClick={() => setPivotsOpen(false)}>×</button>
        </div>
      )}
      {chartEdit && (
        <div className="sheet-chart-editor">
          <EmbedPicker
            initial={sheet.charts?.find((c) => c.id === chartEdit)?.spec}
            onPick={(spec) => { patchChart(chartEdit, { spec }); setChartEdit(null) }}
            onCancel={() => setChartEdit(null)}
          />
        </div>
      )}
      {rulesOpen && (
        <div className="sheet-rules">
          <button onClick={addRule}>+ Rule for {addr(rect(sel).c0, rect(sel).r0)}:{addr(rect(sel).c1, rect(sel).r1)}</button>
          {(sheet.cf ?? []).map((r) => (
            <span key={r.id} className="sheet-rule">
              <input className="sheet-rule-range" value={r.range} onChange={(e) => patchRule(r.id, { range: e.target.value })} />
              <select value={r.when.op} onChange={(e) => patchRule(r.id, { when: { ...r.when, op: e.target.value as CondOp } })}>
                {(['gt', 'lt', 'eq', 'ne', 'between', 'contains', 'empty', 'notempty'] as CondOp[]).map((op) => (
                  <option key={op} value={op}>{OP_LABEL[op]}</option>
                ))}
              </select>
              {!['empty', 'notempty'].includes(r.when.op) && (
                <input className="sheet-rule-v" value={r.when.v ?? ''} onChange={(e) => patchRule(r.id, { when: { ...r.when, v: e.target.value } })} />
              )}
              {r.when.op === 'between' && (
                <input className="sheet-rule-v" value={r.when.v2 ?? ''} onChange={(e) => patchRule(r.id, { when: { ...r.when, v2: e.target.value } })} />
              )}
              {FILLS.filter(Boolean).map((f) => (
                <button key={f} className={`sheet-fill${r.then.fill === f ? ' on' : ''}`} style={{ background: f }} onClick={() => patchRule(r.id, { then: { ...r.then, fill: f } })} title="Fill" />
              ))}
              <button className="sheet-rule-x" onClick={() => dropRule(r.id)} title="Delete rule">×</button>
            </span>
          ))}
          <button className="sheet-find-x" onClick={() => setRulesOpen(false)}>×</button>
        </div>
      )}
      {find && (
        <div className="sheet-find">
          <input autoFocus placeholder="Find" value={find.q} onChange={(e) => setFind({ ...find, q: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') findNext(find.q); if (e.key === 'Escape') setFind(null) }} />
          <button onClick={() => findNext(find.q)}>Find next</button>
          <input placeholder="Replace with" value={find.repl} onChange={(e) => setFind({ ...find, repl: e.target.value })} />
          <button onClick={() => replaceAll(find.q, find.repl)}>Replace all</button>
          <button className="sheet-find-x" onClick={() => setFind(null)}>×</button>
        </div>
      )}
      <div className="sheet-scroll" ref={scroller} tabIndex={0} onScroll={onScroll} onKeyDown={onKeyDown} onCopy={onCopy} onCut={(e) => onCopy(e, true)} onPaste={onPaste}>
        <div className="sheet-inner" style={{ width: GUTTER + totalW, height: HEAD_H + visible.length * ROW_H }}>
          {/* header */}
          <div className="sheet-head-row" style={{ height: HEAD_H }}>
            <div className="sheet-corner" style={{ width: GUTTER }} />
            {Array.from({ length: sheet.cols }, (_, c) => (
              <div key={c} className={`sheet-colhead${c >= rect(sel).c0 && c <= rect(sel).c1 ? ' on' : ''}`} style={{ width: cw(c) }}>
                {numToCol(c)}
                <span className="sheet-colresize" onMouseDown={(e) => startResize(c, e)} />
              </div>
            ))}
          </div>
          {/* rows, laid out by visual position so a filter leaves no gaps */}
          {visible.slice(firstV, lastV).map((r, i) => (
            <Row key={r} r={r} top={HEAD_H + (firstV + i) * ROW_H} />
          ))}

          {/* Frozen panes. Rows here are absolutely positioned, so `position: sticky` cannot
              apply; instead the frozen bands are overlays offset by the current scroll. */}
          {!!freeze?.rows && (
            <div className="sheet-frozen-rows" style={{ top: HEAD_H + scrollTop, width: GUTTER + totalW }}>
              {visible.slice(0, freeze.rows).map((r, i) => <Row key={r} r={r} top={i * ROW_H} />)}
            </div>
          )}
          {/* Charts are objects, not cells: absolutely positioned over the grid and rendered from
              the LIVE workbook so an unsaved edit shows immediately rather than 500ms stale. */}
          {(sheet.charts ?? []).map((ch) => {
            const rc = a1RC(ch.at.a1) ?? { c: 0, r: 0 }
            return (
              <div
                key={ch.id}
                className="sheet-chart"
                style={{ left: GUTTER + colX(rc.c), top: HEAD_H + visualOf(rc.r) * ROW_H, width: ch.at.w, height: ch.at.h }}
              >
                <div className="sheet-chart-bar" onMouseDown={(e) => dragChart(ch.id, e)}>
                  <span className="sheet-chart-grip">⠿</span>
                  <button onClick={() => setChartEdit(ch.id)}>Edit</button>
                  <button onClick={() => dropChart(ch.id)} title="Remove chart">×</button>
                </div>
                <div className="sheet-chart-body" dangerouslySetInnerHTML={{ __html: renderEmbedSVG(ch.spec, wb) }} />
              </div>
            )
          })}

          {!!freeze?.cols && (
            <div className="sheet-frozen-cols" style={{ left: scrollLeft, top: HEAD_H, width: GUTTER + colX(freeze.cols) }}>
              {visible.slice(firstV, lastV).map((r, i) => (
                <div key={r} className="sheet-row" style={{ top: (firstV + i) * ROW_H, height: ROW_H }}>
                  <div className={`sheet-rowhead${r >= rect(sel).r0 && r <= rect(sel).r1 ? ' on' : ''}`} style={{ width: GUTTER }}>{r + 1}</div>
                  {Array.from({ length: freeze.cols }, (_, c) => <CellBox key={c} r={r} c={c} />)}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

const A1_RE = /^([A-Za-z]{1,3})(\d+)$/
function a1RC(a1: string): { c: number; r: number } | null {
  const m = A1_RE.exec(a1.trim())
  return m ? { c: colToNum(m[1]), r: Number(m[2]) - 1 } : null
}

function cmpCells(a: string, b: string): number {
  const na = Number(a), nb = Number(b)
  if (a !== '' && b !== '' && !Number.isNaN(na) && !Number.isNaN(nb)) return na - nb
  if (a === '') return 1; if (b === '') return -1
  return a.localeCompare(b)
}

// ---- formula bar ----
function FormulaBar({ raw, editing, onChange, onCommit, onFocusInput, ...p }: { raw: string; editing: boolean; onChange: (v: string) => void; onCommit: () => void; onFocusInput: () => void; 'ref-a1': string }) {
  return (
    <div className="sheet-fbar">
      <span className="sheet-fbar-ref">{p['ref-a1']}</span>
      <span className="sheet-fbar-fx">fx</span>
      <input
        className="sheet-fbar-input"
        value={raw}
        placeholder="Enter a value or =formula"
        onFocus={onFocusInput}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onCommit() } }}
      />
    </div>
  )
}

// ---- toolbar ----
function Toolbar({
  fmt, onBold, onItalic, onAlign, onNum, onFill, onSort, onAddRows, onAddCols, filter, onFilter, onFind,
  frozen, onFreeze, rules, onRules, pivots, onPivots, onChart,
}: {
  fmt?: Sheet['cells'][string]['f']
  onBold: () => void; onItalic: () => void; onAlign: (a: 'l' | 'c' | 'r') => void; onNum: (n: NumFmt) => void
  onFill: (hex: string) => void; onSort: (dir: 1 | -1) => void; onAddRows: () => void; onAddCols: () => void
  filter: string; onFilter: (v: string) => void; onFind: () => void
  frozen: boolean; onFreeze: () => void
  rules: number; onRules: () => void
  pivots: number; onPivots: () => void; onChart: () => void
}) {
  return (
    <div className="sheet-toolbar">
      <button className={fmt?.b ? 'on' : ''} onClick={onBold} title="Bold"><b>B</b></button>
      <button className={fmt?.i ? 'on' : ''} onClick={onItalic} title="Italic"><i>I</i></button>
      <span className="sheet-tsep" />
      <button className={fmt?.a === 'l' ? 'on' : ''} onClick={() => onAlign('l')} title="Align left">⇤</button>
      <button className={fmt?.a === 'c' ? 'on' : ''} onClick={() => onAlign('c')} title="Center">⇔</button>
      <button className={fmt?.a === 'r' ? 'on' : ''} onClick={() => onAlign('r')} title="Align right">⇥</button>
      <span className="sheet-tsep" />
      <select className="sheet-numsel" value={fmt?.num || 'gen'} onChange={(e) => onNum(e.target.value as NumFmt)} title="Number format">
        {NUM_FMTS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
      </select>
      <span className="sheet-fills">
        {FILLS.map((f) => (
          <button key={f || 'none'} className="sheet-fill" style={{ background: f || 'transparent' }} onClick={() => onFill(f)} title={f ? 'Fill' : 'No fill'}>{f ? '' : '⌀'}</button>
        ))}
      </span>
      <span className="sheet-tsep" />
      <button onClick={() => onSort(1)} title="Sort ascending">A→Z</button>
      <button onClick={() => onSort(-1)} title="Sort descending">Z→A</button>
      <button className={frozen ? 'on' : ''} onClick={onFreeze} title="Freeze up to the selection">Freeze</button>
      <button className={rules ? 'on' : ''} onClick={onRules} title="Conditional formatting">Rules{rules ? ` (${rules})` : ''}</button>
      <span className="sheet-tsep" />
      <button className={pivots ? 'on' : ''} onClick={onPivots} title="Pivot tables">Pivot{pivots ? ` (${pivots})` : ''}</button>
      <button onClick={onChart} title="Insert a chart over the grid">Chart</button>
      <span className="sheet-tsep" />
      <button onClick={onAddRows} title="Add 50 rows">+ Rows</button>
      <button onClick={onAddCols} title="Add 10 columns">+ Cols</button>
      <span className="sheet-tsep" />
      <button onClick={onFind} title="Find & replace">Find</button>
      <label className="sheet-filter">
        <input value={filter} placeholder="Filter column…" onChange={(e) => onFilter(e.target.value)} />
      </label>
    </div>
  )
}
