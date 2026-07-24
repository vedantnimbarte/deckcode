import { useEffect, useMemo, useRef, useState } from 'react'
import { addr, cellDisplay, colToNum, getEngine, numToCol, isNumeric, type NumFmt, type Sheet, type Workbook } from './formula.ts'
import { setCell, setFormat, mapSheet } from './store.ts'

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

export function Grid({ wb, sheetId, onChange }: { wb: Workbook; sheetId: string; onChange: (wb: Workbook) => void }) {
  const sheet = wb.sheets.find((s) => s.id === sheetId)!
  // No useMemo: the engine is keyed on wb.id and diffs the incoming Workbook itself, so its
  // cache survives the new-Workbook-per-keystroke pattern that used to discard the whole memo.
  const ev = getEngine(wb)
  const [sel, setSel] = useState<Sel>({ ar: 0, ac: 0, fr: 0, fc: 0 })
  const [edit, setEdit] = useState<{ a1: string; text: string; src: 'grid' | 'bar' } | null>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewH, setViewH] = useState(600)
  const [filter, setFilter] = useState('')
  const [find, setFind] = useState<{ q: string; repl: string } | null>(null)
  const [resizing, setResizing] = useState<{ c: number; w: number } | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const raf = useRef<number>()

  const cw = (c: number) => (resizing?.c === c ? resizing.w : sheet.colW?.[c] ?? COL_W)
  const colX = (c: number) => { let x = 0; for (let i = 0; i < c; i++) x += cw(i); return x }
  const totalW = colX(sheet.cols)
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
    raf.current = requestAnimationFrame(() => setScrollTop(scroller.current?.scrollTop || 0))
  }

  // visual, non-destructive filter: hide rows whose active-column cell doesn't match.
  const activeCol = sel.fc
  const hidden = useMemo(() => {
    if (!filter.trim()) return null
    const q = filter.toLowerCase()
    const set = new Set<number>()
    for (let r = 0; r < sheet.rows; r++) {
      const disp = cellDisplay(ev, sheet, addr(activeCol, r)).toLowerCase()
      if (r > 0 && !disp.includes(q)) set.add(r) // keep row 0 (header)
    }
    return set
  }, [filter, activeCol, sheet, ev])

  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN)
  const last = Math.min(sheet.rows, Math.ceil((scrollTop + viewH) / ROW_H) + OVERSCAN)
  const rowsIdx: number[] = []
  for (let r = first; r < last; r++) if (!hidden?.has(r)) rowsIdx.push(r)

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
    const top = r * ROW_H, bottom = top + ROW_H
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
  const replaceAll = (q: string, repl: string) => {
    if (!q) return
    let next = wb
    let n = 0
    for (const [a1, cell] of Object.entries(sheet.cells)) {
      if (cell.v.includes(q)) { next = setCell(next, sheetId, a1, { v: cell.v.split(q).join(repl) }); n++ }
    }
    if (n) onChange(next)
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
    if (k === 'ArrowUp') { e.preventDefault(); move(-1, 0, e.shiftKey) }
    else if (k === 'ArrowDown') { e.preventDefault(); move(1, 0, e.shiftKey) }
    else if (k === 'ArrowLeft') { e.preventDefault(); move(0, -1, e.shiftKey) }
    else if (k === 'ArrowRight') { e.preventDefault(); move(0, 1, e.shiftKey) }
    else if (k === 'Tab') { e.preventDefault(); move(0, e.shiftKey ? -1 : 1) }
    else if (k === 'Enter') { e.preventDefault(); startEdit() }
    else if (k === 'F2') { e.preventDefault(); startEdit() }
    else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); clearSel() }
    else if (k.length === 1 && !e.ctrlKey && !e.metaKey) { e.preventDefault(); startEdit(k) }
  }
  const clearSel = () => {
    const R = rect(sel)
    let next = wb
    for (let r = R.r0; r <= R.r1; r++) for (let c = R.c0; c <= R.c1; c++) next = setCell(next, sheetId, addr(c, r), { v: '' })
    onChange(next)
  }

  const selA1s = () => { const R = rect(sel); const out: string[] = []; for (let r = R.r0; r <= R.r1; r++) for (let c = R.c0; c <= R.c1; c++) out.push(addr(c, r)); return out }
  const applyFmt = (patch: Parameters<typeof setFormat>[3]) => onChange(setFormat(wb, sheetId, selA1s(), patch))
  const focusCell = sheet.cells[addr(sel.fc, sel.fr)]

  const sortByActive = (dir: 1 | -1) => {
    const R = rect(sel)
    // Sort the used rows below a header (row 0) by the active column, moving whole rows.
    const c = sel.fc
    const r0 = R.r0 === R.r1 ? 1 : R.r0 // no range → sort all data under header
    const r1 = R.r0 === R.r1 ? lastUsedRow(sheet) : R.r1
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
      />
      {find && (
        <div className="sheet-find">
          <input autoFocus placeholder="Find" value={find.q} onChange={(e) => setFind({ ...find, q: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') findNext(find.q); if (e.key === 'Escape') setFind(null) }} />
          <button onClick={() => findNext(find.q)}>Find next</button>
          <input placeholder="Replace with" value={find.repl} onChange={(e) => setFind({ ...find, repl: e.target.value })} />
          <button onClick={() => replaceAll(find.q, find.repl)}>Replace all</button>
          <button className="sheet-find-x" onClick={() => setFind(null)}>×</button>
        </div>
      )}
      <div className="sheet-scroll" ref={scroller} tabIndex={0} onScroll={onScroll} onKeyDown={onKeyDown}>
        <div className="sheet-inner" style={{ width: GUTTER + totalW, height: HEAD_H + sheet.rows * ROW_H }}>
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
          {/* rows */}
          {rowsIdx.map((r) => (
            <div key={r} className="sheet-row" style={{ top: HEAD_H + r * ROW_H, height: ROW_H }}>
              <div className={`sheet-rowhead${r >= rect(sel).r0 && r <= rect(sel).r1 ? ' on' : ''}`} style={{ width: GUTTER }}>{r + 1}</div>
              {Array.from({ length: sheet.cols }, (_, c) => {
                const a1 = addr(c, r)
                const cell = sheet.cells[a1]
                const editing = edit?.a1 === a1
                const disp = editing ? '' : cellDisplay(ev, sheet, a1)
                const numeric = !!cell && (cell.v.startsWith('=') ? isNumeric(String(disp).replace(/[$,%\s]/g, '')) : isNumeric(cell.v))
                const align = cell?.f?.a || (numeric ? 'r' : 'l')
                const err = disp.startsWith('#') && disp.endsWith('!')
                return (
                  <div
                    key={c}
                    className={`sheet-cell${inRect(sel, r, c) ? ' sel' : ''}${sel.fr === r && sel.fc === c ? ' focus' : ''}${err ? ' err' : ''}`}
                    style={{ width: cw(c), textAlign: align === 'r' ? 'right' : align === 'c' ? 'center' : 'left', fontWeight: cell?.f?.b ? 600 : undefined, fontStyle: cell?.f?.i ? 'italic' : undefined, background: cell?.f?.fill, color: cell?.f?.color }}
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
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

const lastUsedRow = (s: Sheet) => Object.keys(s.cells).reduce((m, k) => Math.max(m, Number(/\d+/.exec(k)![0]) - 1), 0)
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
}: {
  fmt?: Sheet['cells'][string]['f']
  onBold: () => void; onItalic: () => void; onAlign: (a: 'l' | 'c' | 'r') => void; onNum: (n: NumFmt) => void
  onFill: (hex: string) => void; onSort: (dir: 1 | -1) => void; onAddRows: () => void; onAddCols: () => void
  filter: string; onFilter: (v: string) => void; onFind: () => void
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
