import { useEffect, useRef, useState } from 'react'
import { Icon } from '../deck/icons.tsx'
import { Grid } from './Grid.tsx'
import { importFile } from './import.ts'
import {
  addSheet, editedLabel, getWorkbook, loadIndex, newWorkbook, removeSheet, removeWorkbook,
  renameSheet, saveWorkbook, type WorkbookMeta,
} from './store.ts'
import type { Workbook } from './formula.ts'
import { ShareButton } from '../shell/ShareButton.tsx'

// Sheets workspace — the ledger. A workbook list, then a full-bleed grid with sheet tabs.
export function SheetsApp() {
  const [index, setIndex] = useState<WorkbookMeta[]>(loadIndex)
  const [wb, setWb] = useState<Workbook | undefined>(() => {
    const id = new URLSearchParams(location.search).get('wb')
    return id ? getWorkbook(id) : undefined
  })
  const [activeSheet, setActiveSheet] = useState<string>(() => wb?.sheets[0]?.id || '')
  const [importErr, setImportErr] = useState('')
  const saveTimer = useRef<ReturnType<typeof setTimeout>>()
  const fileInput = useRef<HTMLInputElement>(null)
  const undoStack = useRef<Workbook[]>([])
  const redoStack = useRef<Workbook[]>([])

  const refresh = () => setIndex(loadIndex())
  const open = (w: Workbook | undefined) => {
    setWb(w)
    setActiveSheet(w?.sheets[0]?.id || '')
    history.pushState({ v: 'sheets', wb: w?.id }, '', w ? `?view=sheets&wb=${w.id}` : '?view=sheets')
  }

  // Grid edits arrive as whole new workbooks; keep them local, persist debounced.
  const edit = (next: Workbook) => {
    setWb((prev) => {
      if (prev) { undoStack.current.push(prev); if (undoStack.current.length > 50) undoStack.current.shift() }
      redoStack.current.length = 0
      return next
    })
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => { saveWorkbook(next); refresh() }, 500)
  }
  useEffect(() => () => clearTimeout(saveTimer.current), [])

  // Undo/redo is two arrays of Workbook references. Structural sharing means an undo level costs
  // only the cells that actually changed, so 50 of them are nearly free — and paste and fill-drag
  // are bulk destructive writes that need a way back.
  const step = (from: React.MutableRefObject<Workbook[]>, to: React.MutableRefObject<Workbook[]>) => {
    const prev = from.current.pop()
    if (!prev) return
    setWb((cur) => { if (cur) to.current.push(cur); return prev })
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => { saveWorkbook(prev); refresh() }, 500)
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return
      const el = e.target as HTMLElement | null
      if (el && /^(INPUT|TEXTAREA)$/.test(el.tagName)) return // let the cell editor undo its own text
      e.preventDefault()
      if (e.shiftKey) step(redoStack, undoStack)
      else step(undoStack, redoStack)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  const createBlank = () => { const w = newWorkbook(); refresh(); open(w) }
  const doImport = async (file: File) => {
    setImportErr('')
    try {
      const sheets = await importFile(file)
      const w = newWorkbook(file.name.replace(/\.[^.]+$/, '') || 'Imported', sheets)
      refresh(); open(w)
    } catch (err) {
      setImportErr(err instanceof Error ? err.message : 'Import failed.')
    }
  }

  if (!wb) return (
    <WorkbookList
      index={index}
      onOpen={(id) => open(getWorkbook(id))}
      onNew={createBlank}
      onImport={() => fileInput.current?.click()}
      onDelete={(id) => { removeWorkbook(id); refresh() }}
      importErr={importErr}
      fileRef={fileInput}
      onFile={doImport}
    />
  )

  const sheet = wb.sheets.find((s) => s.id === activeSheet) || wb.sheets[0]

  return (
    <div className="sheets-workspace">
      <header className="sheets-bar">
        <button className="sheets-back" onClick={() => open(undefined)} title="All workbooks"><Icon name="arrowRight" /></button>
        <input
          className="sheets-name"
          value={wb.name}
          onChange={(e) => edit({ ...wb, name: e.target.value })}
        />
        <span className="sheets-meta">edited {editedLabel(wb.updatedAt)}</span>
        <ShareButton kind="sheet" id={wb.id} className="sheets-share" />
      </header>

      <Grid wb={wb} sheetId={sheet.id} onChange={edit} />

      <div className="sheet-tabs">
        {wb.sheets.map((s) => (
          <div key={s.id} className={`sheet-tab${s.id === activeSheet ? ' on' : ''}`}>
            <button
              className="sheet-tab-name"
              onClick={() => setActiveSheet(s.id)}
              onDoubleClick={() => { const n = window.prompt('Rename sheet', s.name); if (n) edit(renameSheet(wb, s.id, n)) }}
            >
              {s.name}
            </button>
            {wb.sheets.length > 1 && (
              <button className="sheet-tab-x" title="Delete sheet" onClick={() => {
                const next = removeSheet(wb, s.id); edit(next)
                if (s.id === activeSheet) setActiveSheet(next.sheets[0].id)
              }}>×</button>
            )}
          </div>
        ))}
        <button className="sheet-tab-add" title="Add sheet" onClick={() => { const next = addSheet(wb); edit(next); setActiveSheet(next.sheets[next.sheets.length - 1].id) }}>+</button>
      </div>
    </div>
  )
}

function WorkbookList({
  index, onOpen, onNew, onImport, onDelete, importErr, fileRef, onFile,
}: {
  index: WorkbookMeta[]
  onOpen: (id: string) => void; onNew: () => void; onImport: () => void; onDelete: (id: string) => void
  importErr: string; fileRef: React.RefObject<HTMLInputElement>; onFile: (f: File) => void
}) {
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="page-eyebrow">Sheets</p>
          <h1 className="page-title">The ledger</h1>
        </div>
        <div className="page-actions">
          <button className="btn-ghost" onClick={onImport}><Icon name="download" /><span>Import CSV / Excel</span></button>
          <button className="btn-primary" onClick={onNew}><Icon name="plus" /><span>New workbook</span></button>
        </div>
      </div>
      <input ref={fileRef} type="file" accept=".csv,.tsv,.txt,.xlsx,.xls,.xlsm" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = '' }} />
      {importErr && <p className="sheets-import-err">{importErr}</p>}

      {index.length === 0 ? (
        <div className="sheets-empty">
          <h2 className="sheets-empty-title">Numbers, ruled and totalled.</h2>
          <p className="sheets-empty-sub">Start a blank workbook or drop in a CSV or Excel file. Every cell reads in tabular figures, so columns line up the way a ledger should.</p>
          <div className="sheets-empty-cards">
            <button className="sheets-empty-card" onClick={onNew}><span className="sheets-empty-glyph">▦</span><span className="sheets-empty-ct">New workbook</span><span className="sheets-empty-cd">A blank grid with formulas and formatting.</span></button>
            <button className="sheets-empty-card" onClick={onImport}><span className="sheets-empty-glyph">⇩</span><span className="sheets-empty-ct">Import a file</span><span className="sheets-empty-cd">CSV or .xlsx — each tab becomes a sheet.</span></button>
          </div>
        </div>
      ) : (
        <div className="sheets-list">
          {index.map((m) => (
            <div key={m.id} className="wb-card" onClick={() => onOpen(m.id)}>
              <span className="wb-card-icon"><Icon name="table" /></span>
              <span className="wb-card-name">{m.name}</span>
              <span className="wb-card-meta">{m.sheets} sheet{m.sheets === 1 ? '' : 's'} · edited {editedLabel(m.updatedAt)}</span>
              <button className="wb-card-x" title="Delete workbook" onClick={(e) => { e.stopPropagation(); onDelete(m.id) }}><Icon name="trash" /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
