import { useEffect, useMemo, useRef, useState } from 'react'
import { getDoc, loadDocs, patchDoc, newRowId, newColId, type DbCell, type DbColType, type DbColumn, type DbData, type DbFilter, type DbFilterOp, type DbRow, type DbSort, type DbView, type DocRecord, type RollupAgg } from './store.ts'
import {
  activeView, asText, backRelations, cellText, groupRows, newView, relatedRows, rollupValue,
  viewRows, withLegacyMirror, EMPTY_GROUP,
} from './db.ts'

const TYPES: DbColType[] = ['text', 'select', 'checkbox', 'number', 'date', 'relation', 'rollup']
const KINDS: DbView['kind'][] = ['table', 'board', 'calendar', 'gallery', 'timeline']
const OPS: DbFilterOp[] = ['is', 'isnot', 'contains', 'empty', 'notempty', 'gt', 'lt', 'before', 'after']
const AGGS: RollupAgg[] = ['count', 'sum', 'avg', 'min', 'max', 'list']

// A database doc (kind === 'db'). The row title lives in cells.name (the implicit "Name"
// property, like Notion); `columns` holds the extra properties. Views are additive: a legacy
// {view, groupBy} database is migrated on read and mirrored back on write.
export function Database({ doc, onChange }: { doc: DocRecord; onChange: () => void }) {
  const [db, setDb] = useState<DbData>(() => doc.db as DbData)
  const [title, setTitle] = useState(doc.title)
  const timer = useRef<ReturnType<typeof setTimeout>>()

  // Debounced write-through: any db/title edit persists 400ms later.
  useEffect(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { patchDoc(doc.id, { db: withLegacyMirror(db), title }); onChange() }, 400)
    return () => clearTimeout(timer.current)
  }, [db, title]) // eslint-disable-line react-hooks/exhaustive-deps

  const view = activeView(db)
  const rows = useMemo(() => viewRows(db, view), [db, view])

  // Databases this one relates to, loaded once per render pass.
  const targets = useMemo(() => {
    const out = new Map<string, DbData | undefined>()
    for (const c of db.columns) if (c.relDocId && !out.has(c.relDocId)) out.set(c.relDocId, getDoc(c.relDocId)?.db)
    return out
  }, [db.columns])
  const targetOf = (c: DbColumn | undefined): DbData | undefined => {
    if (!c) return undefined
    const relCol = c.type === 'rollup' ? db.columns.find((x) => x.id === c.rollupRel) : c
    return relCol?.relDocId ? targets.get(relCol.relDocId) : undefined
  }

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
    if (col.type === 'relation') {
      const dbs = loadDocs().filter((d) => d.kind === 'db' && d.id !== doc.id)
      const pick = window.prompt(`Relate to which database?\n${dbs.map((d, i) => `${i + 1}. ${d.title || 'Untitled'}`).join('\n')}`, '1')
      col.relDocId = dbs[Number(pick) - 1]?.id
      if (!col.relDocId) return
    }
    if (col.type === 'rollup') {
      const rel = db.columns.find((c) => c.type === 'relation')
      if (!rel) { window.alert('Add a relation property first — a rollup follows one.'); return }
      col.rollupRel = rel.id
      col.rollupAgg = 'count'
    }
    setDb((d) => ({ ...d, columns: [...d.columns, col] }))
  }
  const patchColumn = (colId: string, patch: Partial<DbColumn>) =>
    setDb((d) => ({ ...d, columns: d.columns.map((c) => (c.id === colId ? { ...c, ...patch } : c)) }))
  const delColumn = (colId: string) =>
    setDb((d) => ({ ...d, columns: d.columns.filter((c) => c.id !== colId), groupBy: d.groupBy === colId ? undefined : d.groupBy }))

  const patchView = (patch: Partial<DbView>) =>
    setDb((d) => ({ ...d, views: (d.views ?? []).map((v) => (v.id === view.id ? { ...v, ...patch } : v)) }))
  const addView = (kind: DbView['kind']) =>
    setDb((d) => { const v = newView(kind); return { ...d, views: [...(d.views ?? []), v], viewId: v.id } })
  const delView = (id: string) =>
    setDb((d) => {
      const left = (d.views ?? []).filter((v) => v.id !== id)
      return left.length ? { ...d, views: left, viewId: left[0].id } : d
    })

  const common = { db, view, rows, targetOf, setCell, addRow, delRow }

  return (
    <div className="db-page">
      <div className="db-head">
        <input className="doc-title-input" value={title} placeholder="Untitled database" onChange={(e) => setTitle(e.target.value)} />
        <div className="db-tabs">
          {(db.views ?? []).map((v) => (
            <span key={v.id} className={`db-tab${v.id === view.id ? ' on' : ''}`}>
              <button onClick={() => setDb((d) => ({ ...d, viewId: v.id }))} onDoubleClick={() => {
                const n = window.prompt('View name', v.name)
                if (n) setDb((d) => ({ ...d, views: (d.views ?? []).map((x) => (x.id === v.id ? { ...x, name: n } : x)) }))
              }}>{v.name}</button>
              {(db.views ?? []).length > 1 && <button className="db-tab-x" onClick={() => delView(v.id)} title="Delete view">×</button>}
            </span>
          ))}
          <select className="db-tab-add" value="" onChange={(e) => e.target.value && addView(e.target.value as DbView['kind'])} title="Add view">
            <option value="">+</option>
            {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </div>
      </div>

      <ViewBar db={db} view={view} patchView={patchView} />

      {view.kind === 'table' && <TableView {...common} addColumn={addColumn} patchColumn={patchColumn} delColumn={delColumn} docId={doc.id} />}
      {view.kind === 'board' && <BoardView {...common} patchColumn={patchColumn} />}
      {view.kind === 'calendar' && <CalendarView {...common} />}
      {view.kind === 'gallery' && <GalleryView {...common} />}
      {view.kind === 'timeline' && <TimelineView {...common} />}
    </div>
  )
}

type ViewProps = {
  db: DbData
  view: DbView
  rows: DbRow[]
  targetOf: (c: DbColumn | undefined) => DbData | undefined
  setCell: (rowId: string, colId: string, v: DbCell) => void
  addRow: (preset?: Record<string, DbCell>) => void
  delRow: (id: string) => void
}

// ---------- view configuration: filters, sorts, and the per-kind column pickers ----------
function ViewBar({ db, view, patchView }: { db: DbData; view: DbView; patchView: (p: Partial<DbView>) => void }) {
  const cols = db.columns
  const dateCols = cols.filter((c) => c.type === 'date')
  const selectCols = cols.filter((c) => c.type === 'select')
  const setFilter = (i: number, patch: Partial<DbFilter>) =>
    patchView({ filters: (view.filters ?? []).map((f, j) => (j === i ? { ...f, ...patch } : f)) })

  return (
    <div className="db-viewbar">
      {view.kind === 'board' && (
        <label>Group by
          <select value={view.groupBy ?? ''} onChange={(e) => patchView({ groupBy: e.target.value || undefined })}>
            <option value="">—</option>
            {selectCols.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      )}
      {(view.kind === 'calendar' || view.kind === 'timeline') && (
        <label>{view.kind === 'timeline' ? 'Start' : 'Date'}
          <select value={view.dateCol ?? ''} onChange={(e) => patchView({ dateCol: e.target.value || undefined })}>
            <option value="">—</option>
            {dateCols.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      )}
      {view.kind === 'timeline' && (
        <label>End
          <select value={view.endCol ?? ''} onChange={(e) => patchView({ endCol: e.target.value || undefined })}>
            <option value="">—</option>
            {dateCols.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      )}
      {view.kind === 'gallery' && (
        <label>Cover
          <select value={view.coverCol ?? ''} onChange={(e) => patchView({ coverCol: e.target.value || undefined })}>
            <option value="">—</option>
            {cols.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      )}

      {/* Saved filters are simply this view's filters — persisted with it, no separate entity. */}
      {(view.filters ?? []).map((f, i) => (
        <span key={i} className="db-filter">
          <select value={f.colId} onChange={(e) => setFilter(i, { colId: e.target.value })}>
            <option value="name">Name</option>
            {cols.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select value={f.op} onChange={(e) => setFilter(i, { op: e.target.value as DbFilterOp })}>
            {OPS.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
          {!['empty', 'notempty'].includes(f.op) && (
            <input value={asText(f.v)} onChange={(e) => setFilter(i, { v: e.target.value })} />
          )}
          <button className="db-col-x" onClick={() => patchView({ filters: (view.filters ?? []).filter((_, j) => j !== i) })}>×</button>
        </span>
      ))}
      <button className="db-viewbar-add" onClick={() => patchView({ filters: [...(view.filters ?? []), { colId: 'name', op: 'contains', v: '' }] })}>+ Filter</button>

      {(view.sorts ?? []).map((s, i) => (
        <span key={i} className="db-filter">
          <select value={s.colId} onChange={(e) => patchView({ sorts: (view.sorts ?? []).map((x, j) => (j === i ? { ...x, colId: e.target.value } : x)) })}>
            <option value="name">Name</option>
            {cols.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select value={s.dir} onChange={(e) => patchView({ sorts: (view.sorts ?? []).map((x, j) => (j === i ? { ...x, dir: e.target.value as DbSort['dir'] } : x)) })}>
            <option value="asc">asc</option><option value="desc">desc</option>
          </select>
          <button className="db-col-x" onClick={() => patchView({ sorts: (view.sorts ?? []).filter((_, j) => j !== i) })}>×</button>
        </span>
      ))}
      <button className="db-viewbar-add" onClick={() => patchView({ sorts: [...(view.sorts ?? []), { colId: 'name', dir: 'asc' }] })}>+ Sort</button>
    </div>
  )
}

// ---------- cells ----------
function RelationCell({ col, row, target, onChange }: { col: DbColumn; row: DbRow; target: DbData | undefined; onChange: (v: DbCell) => void }) {
  const ids = Array.isArray(row.cells[col.id]) ? (row.cells[col.id] as string[]) : []
  const linked = relatedRows(row, col.id, target)
  if (!target) return <span className="db-hint-inline">missing database</span>
  return (
    <span className="db-rel">
      {linked.map((r) => (
        <span key={r.id} className="db-chip">
          {asText(r.cells.name) || 'Untitled'}
          <button onClick={() => onChange(ids.filter((x) => x !== r.id))} title="Unlink">×</button>
        </span>
      ))}
      <select value="" onChange={(e) => e.target.value && onChange([...ids, e.target.value])}>
        <option value="">+</option>
        {target.rows.filter((r) => !ids.includes(r.id)).map((r) => (
          <option key={r.id} value={r.id}>{asText(r.cells.name) || 'Untitled'}</option>
        ))}
      </select>
    </span>
  )
}

function CellInput({ col, row, target, onChange }: { col: DbColumn; row: DbRow; target: DbData | undefined; onChange: (v: DbCell) => void }) {
  const value = row.cells[col.id]
  // Rollups are computed at render and never stored, so they are read-only by construction.
  if (col.type === 'rollup') return <span className="db-rollup">{rollupValue(col, row, target)}</span>
  if (col.type === 'relation') return <RelationCell col={col} row={row} target={target} onChange={onChange} />
  if (col.type === 'checkbox') return <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />
  if (col.type === 'date') return <input type="date" className="db-cell-input" value={asText(value)} onChange={(e) => onChange(e.target.value)} />
  if (col.type === 'number') return <input type="number" className="db-cell-input" value={asText(value)} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} />
  if (col.type === 'select')
    return (
      <select className="db-cell-input db-select" value={asText(value)} onChange={(e) => onChange(e.target.value)}>
        <option value="">—</option>
        {(col.options || []).map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    )
  return <input className="db-cell-input" value={asText(value)} placeholder="Empty" onChange={(e) => onChange(e.target.value)} />
}

// ---------- table ----------
function TableView({
  db, view, rows, targetOf, setCell, addRow, delRow, addColumn, patchColumn, delColumn, docId,
}: ViewProps & {
  addColumn: () => void
  patchColumn: (colId: string, patch: Partial<DbColumn>) => void
  delColumn: (colId: string) => void
  docId: string
}) {
  const shown = db.columns.filter((c) => !view.hidden?.includes(c.id))
  // One-way relations with a computed inverse: any other database pointing at this one.
  const inbound = useMemo(
    () => loadDocs().filter((d) => d.kind === 'db' && d.id !== docId && d.db?.columns.some((c) => c.type === 'relation' && c.relDocId === docId)),
    [docId],
  )
  return (
    <div className="db-table-wrap">
      <table className="db-table">
        <thead>
          <tr>
            <th className="db-th-name">Name</th>
            {shown.map((c) => (
              <th key={c.id}>
                <span>{c.name}</span>
                {c.type === 'rollup' && (
                  <select className="db-rollup-agg" value={c.rollupAgg ?? 'count'} onChange={(e) => patchColumn(c.id, { rollupAgg: e.target.value as RollupAgg })}>
                    {AGGS.map((a) => <option key={a} value={a}>{a}</option>)}
                  </select>
                )}
                {c.type === 'rollup' && (
                  <select className="db-rollup-agg" value={c.rollupCol ?? ''} onChange={(e) => patchColumn(c.id, { rollupCol: e.target.value })}>
                    <option value="">field…</option>
                    <option value="name">Name</option>
                    {(targetOf(c)?.columns ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                )}
                <button className="db-col-x" title="Delete property" onClick={() => delColumn(c.id)}>×</button>
              </th>
            ))}
            <th className="db-th-add"><button onClick={addColumn} title="Add property">+</button></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="db-td-name">
                <input className="db-cell-input db-name-input" value={asText(r.cells.name)} placeholder="Untitled" onChange={(e) => setCell(r.id, 'name', e.target.value)} />
                <button className="db-row-x" title="Delete row" onClick={() => delRow(r.id)}>×</button>
              </td>
              {shown.map((c) => (
                <td key={c.id}><CellInput col={c} row={r} target={targetOf(c)} onChange={(v) => setCell(r.id, c.id, v)} /></td>
              ))}
              <td />
            </tr>
          ))}
        </tbody>
      </table>
      <button className="db-add-row" onClick={() => addRow()}>+ New</button>
      {!!inbound.length && (
        <div className="db-backlinks">
          <h4>Related</h4>
          {inbound.map((src) => (
            <div key={src.id} className="db-backlink-src">
              <span className="db-backlink-name">{src.title || 'Untitled'}</span>
              {rows.map((r) => {
                const back = backRelations(src.db, docId, r.id)
                return back.length ? (
                  <span key={r.id} className="db-chip">{asText(r.cells.name) || 'Untitled'} ← {back.length}</span>
                ) : null
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ---------- board ----------
function BoardView({ db, view, rows, targetOf, setCell, addRow, patchColumn }: ViewProps & { patchColumn: (colId: string, patch: Partial<DbColumn>) => void }) {
  const groupCol = db.columns.find((c) => c.id === view.groupBy && c.type === 'select')
  if (!groupCol)
    return <p className="db-hint">Board view needs a <b>select</b> property to group by — pick one in the bar above.</p>
  const groups = groupRows(rows, groupCol)
  const move = (rowId: string, g: string) => setCell(rowId, groupCol.id, g === EMPTY_GROUP ? '' : g)
  const addGroup = () => {
    const name = window.prompt('New group')
    if (name) patchColumn(groupCol.id, { options: [...(groupCol.options || []), name] })
  }
  return (
    <div className="db-board">
      {[...groups].map(([g, list]) => (
        <div key={g} className="db-lane" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const id = e.dataTransfer.getData('text/plain'); if (id) move(id, g) }}>
          <div className="db-lane-head"><span>{g}</span><span className="db-lane-count">{list.length}</span></div>
          {list.map((r) => (
            <div key={r.id} className="db-card" draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', r.id)}>
              <div className="db-card-title">{asText(r.cells.name) || 'Untitled'}</div>
              <div className="db-card-props">
                {db.columns.filter((c) => c.id !== groupCol.id).map((c) => {
                  const t = cellText(c, r, targetOf(c))
                  return t ? <span key={c.id} className="db-chip">{c.type === 'checkbox' ? c.name : t}</span> : null
                })}
              </div>
            </div>
          ))}
          <button className="db-lane-add" onClick={() => addRow(g === EMPTY_GROUP ? {} : { [groupCol.id]: g })}>+ New</button>
        </div>
      ))}
      <button className="db-lane-new" onClick={addGroup}>+ Group</button>
    </div>
  )
}

// ---------- calendar ----------
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

function CalendarView({ view, rows, addRow }: ViewProps) {
  const dateCol = view.dateCol
  const first = rows.map((r) => asText(r.cells[dateCol ?? ''])).filter(Boolean).sort()[0]
  const [month, setMonth] = useState(() => (first ? first.slice(0, 7) : ymd(new Date()).slice(0, 7)))
  if (!dateCol) return <p className="db-hint">Calendar view needs a <b>date</b> property — pick one in the bar above.</p>

  const [y, m] = month.split('-').map(Number)
  const start = new Date(y, m - 1, 1)
  const lead = start.getDay()
  const days = new Date(y, m, 0).getDate()
  const byDay = new Map<string, DbRow[]>()
  for (const r of rows) {
    const k = asText(r.cells[dateCol]).slice(0, 10)
    if (k) byDay.set(k, [...(byDay.get(k) ?? []), r])
  }
  const shift = (d: number) => { const nd = new Date(y, m - 1 + d, 1); setMonth(`${nd.getFullYear()}-${String(nd.getMonth() + 1).padStart(2, '0')}`) }

  return (
    <div className="db-cal">
      <div className="db-cal-bar">
        <button onClick={() => shift(-1)}>‹</button>
        <span>{start.toLocaleString('en-US', { month: 'long', year: 'numeric' })}</span>
        <button onClick={() => shift(1)}>›</button>
      </div>
      <div className="db-cal-grid">
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <div key={d} className="db-cal-dow">{d}</div>)}
        {Array.from({ length: lead }, (_, i) => <div key={`p${i}`} className="db-cal-cell db-cal-pad" />)}
        {Array.from({ length: days }, (_, i) => {
          const key = `${month}-${String(i + 1).padStart(2, '0')}`
          return (
            <div key={key} className="db-cal-cell" onDoubleClick={() => addRow({ [dateCol]: key })}>
              <span className="db-cal-num">{i + 1}</span>
              {(byDay.get(key) ?? []).map((r) => <span key={r.id} className="db-chip">{asText(r.cells.name) || 'Untitled'}</span>)}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ---------- gallery ----------
function GalleryView({ db, view, rows, targetOf }: ViewProps) {
  return (
    <div className="db-gallery">
      {rows.map((r) => {
        const cover = view.coverCol ? asText(r.cells[view.coverCol]) : ''
        return (
          <div key={r.id} className="db-gcard">
            {/^https?:\/\//.test(cover) ? <img src={cover} alt="" className="db-gcard-img" /> : <div className="db-gcard-img db-gcard-blank">{cover || ''}</div>}
            <div className="db-gcard-title">{asText(r.cells.name) || 'Untitled'}</div>
            <div className="db-card-props">
              {db.columns.filter((c) => c.id !== view.coverCol).map((c) => {
                const t = cellText(c, r, targetOf(c))
                return t ? <span key={c.id} className="db-chip">{c.type === 'checkbox' ? c.name : t}</span> : null
              })}
            </div>
          </div>
        )
      })}
      {!rows.length && <p className="db-hint">No rows yet.</p>}
    </div>
  )
}

// ---------- timeline ----------
const DAY_MS = 86400000

function TimelineView({ view, rows }: ViewProps) {
  const startCol = view.dateCol
  if (!startCol) return <p className="db-hint">Timeline view needs a <b>date</b> property for the start — pick one in the bar above.</p>
  const endCol = view.endCol || startCol

  const dated = rows
    .map((r) => ({ r, s: asText(r.cells[startCol]).slice(0, 10), e: asText(r.cells[endCol]).slice(0, 10) }))
    .filter((x) => x.s)
  if (!dated.length) return <p className="db-hint">No rows with a start date yet.</p>

  const min = dated.reduce((a, x) => (x.s < a ? x.s : a), dated[0].s)
  const max = dated.reduce((a, x) => { const end = x.e || x.s; return end > a ? end : a }, dated[0].s)
  const t0 = Date.parse(min)
  const span = Math.max(1, Math.round((Date.parse(max) - t0) / DAY_MS) + 1)
  const pct = (d: string) => ((Date.parse(d) - t0) / DAY_MS / span) * 100

  return (
    <div className="db-timeline">
      <div className="db-tl-head"><span>{min}</span><span>{max}</span></div>
      {dated.map(({ r, s, e }) => {
        const left = pct(s)
        const width = Math.max(((Date.parse(e || s) - Date.parse(s)) / DAY_MS + 1) / span * 100, 1.5)
        return (
          <div key={r.id} className="db-tl-row">
            <span className="db-tl-name">{asText(r.cells.name) || 'Untitled'}</span>
            <span className="db-tl-track">
              <span className="db-tl-bar" style={{ left: `${left}%`, width: `${width}%` }} title={`${s}${e && e !== s ? ` → ${e}` : ''}`} />
            </span>
          </div>
        )
      })}
    </div>
  )
}
