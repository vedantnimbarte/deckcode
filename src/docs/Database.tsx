import { useEffect, useRef, useState } from 'react'
import { patchDoc, newRowId, newColId, type DbCell, type DbColType, type DbColumn, type DbData, type DocRecord } from './store.ts'

const TYPES: DbColType[] = ['text', 'select', 'checkbox', 'number', 'date']
const EMPTY = '—' // board group label for rows with no group value

// A database doc (kind === 'db') rendered as a table or kanban board. The row title lives in
// cells.name (the implicit "Name" property, like Notion); `columns` holds the extra properties.
export function Database({ doc, onChange }: { doc: DocRecord; onChange: () => void }) {
  const [db, setDb] = useState<DbData>(() => doc.db as DbData)
  const [title, setTitle] = useState(doc.title)
  const timer = useRef<ReturnType<typeof setTimeout>>()

  // Debounced write-through: any db/title edit persists 400ms later.
  useEffect(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { patchDoc(doc.id, { db, title }); onChange() }, 400)
    return () => clearTimeout(timer.current)
  }, [db, title]) // eslint-disable-line react-hooks/exhaustive-deps

  const cellVal = (id: string, colId: string): DbCell | undefined => db.rows.find((r) => r.id === id)?.cells[colId]
  const setCell = (rowId: string, colId: string, v: DbCell) =>
    setDb((d) => ({ ...d, rows: d.rows.map((r) => (r.id === rowId ? { ...r, cells: { ...r.cells, [colId]: v } } : r)) }))

  const addRow = (preset?: Record<string, DbCell>) =>
    setDb((d) => ({ ...d, rows: [...d.rows, { id: newRowId(), cells: { name: '', ...preset } }] }))
  const delRow = (id: string) => setDb((d) => ({ ...d, rows: d.rows.filter((r) => r.id !== id) }))

  const addColumn = () => {
    const name = window.prompt('Property name')
    if (!name) return
    const type = (window.prompt(`Type: ${TYPES.join(', ')}`, 'text') || 'text').trim() as DbColType
    const col: DbColumn = { id: newColId(), name, type: TYPES.includes(type) ? type : 'text' }
    if (col.type === 'select') col.options = ['Option 1']
    setDb((d) => ({ ...d, columns: [...d.columns, col] }))
  }
  const delColumn = (colId: string) =>
    setDb((d) => ({ ...d, columns: d.columns.filter((c) => c.id !== colId), groupBy: d.groupBy === colId ? undefined : d.groupBy }))

  return (
    <div className="db-page">
      <div className="db-head">
        <input className="doc-title-input" value={title} placeholder="Untitled database" onChange={(e) => setTitle(e.target.value)} />
        <div className="db-tabs">
          <button className={db.view === 'table' ? 'on' : ''} onClick={() => setDb((d) => ({ ...d, view: 'table' }))}>Table</button>
          <button className={db.view === 'board' ? 'on' : ''} onClick={() => setDb((d) => ({ ...d, view: 'board' }))}>Board</button>
        </div>
      </div>

      {db.view === 'table' ? (
        <TableView db={db} setCell={setCell} addRow={addRow} delRow={delRow} addColumn={addColumn} delColumn={delColumn} />
      ) : (
        <BoardView db={db} setDb={setDb} addRow={addRow} cellVal={cellVal} />
      )}
    </div>
  )
}

// ---------- table ----------
function CellInput({ col, value, onChange }: { col: DbColumn; value: DbCell | undefined; onChange: (v: DbCell) => void }) {
  if (col.type === 'checkbox') return <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />
  if (col.type === 'date') return <input type="date" className="db-cell-input" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />
  if (col.type === 'number') return <input type="number" className="db-cell-input" value={String(value ?? '')} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} />
  if (col.type === 'select')
    return (
      <select className="db-cell-input db-select" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
        <option value="">—</option>
        {(col.options || []).map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
      </select>
    )
  return <input className="db-cell-input" value={String(value ?? '')} placeholder="Empty" onChange={(e) => onChange(e.target.value)} />
}

function TableView({
  db, setCell, addRow, delRow, addColumn, delColumn,
}: {
  db: DbData
  setCell: (rowId: string, colId: string, v: DbCell) => void
  addRow: () => void
  delRow: (id: string) => void
  addColumn: () => void
  delColumn: (colId: string) => void
}) {
  return (
    <div className="db-table-wrap">
      <table className="db-table">
        <thead>
          <tr>
            <th className="db-th-name">Name</th>
            {db.columns.map((c) => (
              <th key={c.id}>
                <span>{c.name}</span>
                <button className="db-col-x" title="Delete property" onClick={() => delColumn(c.id)}>×</button>
              </th>
            ))}
            <th className="db-th-add"><button onClick={addColumn} title="Add property">+</button></th>
          </tr>
        </thead>
        <tbody>
          {db.rows.map((r) => (
            <tr key={r.id}>
              <td className="db-td-name">
                <input className="db-cell-input db-name-input" value={String(r.cells.name ?? '')} placeholder="Untitled" onChange={(e) => setCell(r.id, 'name', e.target.value)} />
                <button className="db-row-x" title="Delete row" onClick={() => delRow(r.id)}>×</button>
              </td>
              {db.columns.map((c) => (
                <td key={c.id}><CellInput col={c} value={r.cells[c.id]} onChange={(v) => setCell(r.id, c.id, v)} /></td>
              ))}
              <td />
            </tr>
          ))}
        </tbody>
      </table>
      <button className="db-add-row" onClick={addRow}>+ New</button>
    </div>
  )
}

// ---------- board ----------
function BoardView({
  db, setDb, addRow, cellVal,
}: {
  db: DbData
  setDb: (fn: (d: DbData) => DbData) => void
  addRow: (preset?: Record<string, DbCell>) => void
  cellVal: (rowId: string, colId: string) => DbCell | undefined
}) {
  const groupCol = db.columns.find((c) => c.id === db.groupBy && c.type === 'select')
  if (!groupCol)
    return (
      <p className="db-hint">
        Board view needs a <b>select</b> property to group by. Add one in the table view (e.g. “Status”), then reopen the board.
      </p>
    )
  const groups = [...(groupCol.options || []), EMPTY]
  const rowsIn = (g: string) => db.rows.filter((r) => (String(r.cells[groupCol.id] || '') || EMPTY) === g)
  const move = (rowId: string, g: string) =>
    setDb((d) => ({ ...d, rows: d.rows.map((r) => (r.id === rowId ? { ...r, cells: { ...r.cells, [groupCol.id]: g === EMPTY ? '' : g } } : r)) }))
  const addGroup = () => {
    const name = window.prompt('New group')
    if (name) setDb((d) => ({ ...d, columns: d.columns.map((c) => (c.id === groupCol.id ? { ...c, options: [...(c.options || []), name] } : c)) }))
  }

  return (
    <div className="db-board">
      {groups.map((g) => (
        <div
          key={g}
          className="db-lane"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { const id = e.dataTransfer.getData('text/plain'); if (id) move(id, g) }}
        >
          <div className="db-lane-head"><span>{g}</span><span className="db-lane-count">{rowsIn(g).length}</span></div>
          {rowsIn(g).map((r) => (
            <div key={r.id} className="db-card" draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', r.id)}>
              <div className="db-card-title">{String(r.cells.name || 'Untitled')}</div>
              <div className="db-card-props">
                {db.columns.filter((c) => c.id !== groupCol.id).map((c) => {
                  const v = cellVal(r.id, c.id)
                  return v === '' || v == null || v === false ? null : (
                    <span key={c.id} className="db-chip">{c.type === 'checkbox' ? c.name : String(v)}</span>
                  )
                })}
              </div>
            </div>
          ))}
          <button className="db-lane-add" onClick={() => addRow(g === EMPTY ? {} : { [groupCol.id]: g })}>+ New</button>
        </div>
      ))}
      <button className="db-lane-new" onClick={addGroup}>+ Group</button>
    </div>
  )
}
