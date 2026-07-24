import { useMemo, useRef, useState } from 'react'
import { Icon } from '../deck/icons.tsx'
import { loadIndex, getWorkbook } from '../sheets/store.ts'
import { readTable, isNumericCol, type Table } from './data.ts'
import { TileChart } from './charts.tsx'
import {
  editedLabel, loadDashboards, newDashboard, newTile, removeDashboard, saveDashboard,
  type Dashboard, type Tile, type TileType,
} from './store.ts'
import type { Agg } from './data.ts'
import { ShareButton } from '../shell/ShareButton.tsx'

const TILE_KINDS: { type: TileType; label: string }[] = [
  { type: 'kpi', label: 'KPI' }, { type: 'bar', label: 'Bar' }, { type: 'line', label: 'Line' },
  { type: 'area', label: 'Area' }, { type: 'pie', label: 'Pie' }, { type: 'slicer', label: 'Slicer' }, { type: 'table', label: 'Table' },
]
const AGGS: Agg[] = ['sum', 'avg', 'count', 'min', 'max']

// Dashboards workspace — Power BI-style. Tiles bind to a Sheets range; slicers and clicking a
// mark cross-filter every other tile through one shared filter state (not persisted — it's a view).
export function DashApp() {
  const [list, setList] = useState<Dashboard[]>(loadDashboards)
  const [db, setDb] = useState<Dashboard | undefined>(() => {
    const id = new URLSearchParams(location.search).get('dash')
    return id ? loadDashboards().find((d) => d.id === id) : undefined
  })
  const [filters, setFilters] = useState<Record<string, string[]>>({})
  const [adding, setAdding] = useState(false)
  const saveTimer = useRef<ReturnType<typeof setTimeout>>()
  const drag = useRef<number | null>(null)

  const wbIndex = loadIndex()
  // Memoise the localStorage read + parse so filter clicks don't re-parse the whole workbook.
  const wb = useMemo(() => (db?.wbId ? getWorkbook(db.wbId) : undefined), [db?.wbId])
  const table: Table = useMemo(() => (wb && db?.sheetId ? readTable(wb, db.sheetId) : { columns: [], rows: [] }), [wb, db?.sheetId])
  const numericCols = useMemo(() => table.columns.filter((c) => isNumericCol(table.rows, c)), [table])

  const refresh = () => setList(loadDashboards())
  const open = (d: Dashboard | undefined) => {
    setDb(d); setFilters({})
    history.pushState({ v: 'dashboards', dash: d?.id }, '', d ? `?view=dashboards&dash=${d.id}` : '?view=dashboards')
  }
  const edit = (next: Dashboard) => {
    setDb(next)
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => { saveDashboard(next); refresh() }, 500)
  }

  const toggleFilter = (col: string, val: string) =>
    setFilters((f) => {
      const cur = f[col] || []
      const next = cur.includes(val) ? cur.filter((v) => v !== val) : [...cur, val]
      const out = { ...f, [col]: next }
      if (!next.length) delete out[col]
      return out
    })
  const replaceFilter = (col: string, vals: string[]) =>
    setFilters((f) => { const out = { ...f }; if (vals.length) out[col] = vals; else delete out[col]; return out })
  const activeChips = Object.entries(filters).flatMap(([col, vals]) => vals.map((v) => ({ col, v })))

  const addTile = (type: TileType) => { setAdding(false); if (db) edit({ ...db, tiles: [...db.tiles, autoConfig(newTile(type), table, numericCols)] }) }
  const patchTile = (id: string, patch: Partial<Tile>) => db && edit({ ...db, tiles: db.tiles.map((t) => (t.id === id ? { ...t, ...patch } : t)) })
  const removeTile = (id: string) => db && edit({ ...db, tiles: db.tiles.filter((t) => t.id !== id) })
  const reorder = (from: number, to: number) => {
    if (!db || from === to) return
    const tiles = [...db.tiles]
    const [m] = tiles.splice(from, 1)
    tiles.splice(to, 0, m)
    edit({ ...db, tiles })
  }

  if (!db) return <DashboardList list={list} onOpen={(id) => open(loadDashboards().find((d) => d.id === id))} onNew={() => { const d = newDashboard(); refresh(); open(d) }} onDelete={(id) => { removeDashboard(id); refresh() }} />

  return (
    <div className="dash-workspace">
      <header className="dash-bar">
        <button className="dash-back" onClick={() => open(undefined)} title="All dashboards"><Icon name="arrowRight" /></button>
        <input className="dash-name" value={db.name} onChange={(e) => edit({ ...db, name: e.target.value })} />
        <div className="dash-source">
          <select value={db.wbId || ''} onChange={(e) => { const w = getWorkbook(e.target.value); edit({ ...db, wbId: e.target.value || undefined, sheetId: w?.sheets[0]?.id }); setFilters({}) }}>
            <option value="">Choose workbook…</option>
            {wbIndex.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          {wb && (
            <select value={db.sheetId || ''} onChange={(e) => { edit({ ...db, sheetId: e.target.value }); setFilters({}) }}>
              {wb.sheets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
        </div>
        <div className="dash-actions">
          <ShareButton kind="dashboard" id={db.id} />
          <button className="btn-ghost" disabled={!db.tiles.length} onClick={() => window.print()} title="Export / print to PDF"><Icon name="download" /><span>Export</span></button>
          <button className="btn-ghost" disabled={!db.wbId} onClick={() => setAdding((a) => !a)}><Icon name="plus" /><span>Add tile</span></button>
        </div>
        {adding && (
          <div className="dash-addmenu">
            {TILE_KINDS.map((k) => <button key={k.type} onClick={() => addTile(k.type)}>{k.label}</button>)}
          </div>
        )}
      </header>

      {activeChips.length > 0 && (
        <div className="dash-filters">
          <span className="dash-filters-label">Filtered:</span>
          {activeChips.map(({ col, v }) => (
            <button key={col + v} className="dash-chip" onClick={() => toggleFilter(col, v)}>{col}: {v} <span className="dash-chip-x">×</span></button>
          ))}
          <button className="dash-clear" onClick={() => setFilters({})}>Clear all</button>
        </div>
      )}

      {!db.wbId ? (
        <DashEmpty hasBooks={wbIndex.length > 0} />
      ) : (
        <div className="dash-grid">
          {db.tiles.map((tile, i) => (
            <TileCard
              key={tile.id}
              tile={tile}
              table={table}
              numericCols={numericCols}
              filters={filters}
              onToggle={toggleFilter}
              onReplace={replaceFilter}
              onPatch={(p) => patchTile(tile.id, p)}
              onRemove={() => removeTile(tile.id)}
              onDragStart={() => (drag.current = i)}
              onDrop={() => { if (drag.current != null) reorder(drag.current, i); drag.current = null }}
            />
          ))}
          {db.tiles.length === 0 && <p className="dash-hint">Add a tile to start — a KPI or a bar chart is a good opener.</p>}
        </div>
      )}
    </div>
  )
}

// give a fresh tile sensible default fields so it renders immediately
function autoConfig(tile: Tile, table: Table, numericCols: string[]): Tile {
  const dim = table.columns.find((c) => !numericCols.includes(c)) || table.columns[0]
  const measure = numericCols[0]
  if (tile.type === 'kpi') return { ...tile, measure, agg: measure ? 'sum' : 'count' }
  if (tile.type === 'table') return tile
  if (tile.type === 'slicer') return { ...tile, dim }
  return { ...tile, dim, measure, agg: measure ? 'sum' : 'count' }
}

function TileCard({
  tile, table, numericCols, filters, onToggle, onReplace, onPatch, onRemove, onDragStart, onDrop,
}: {
  tile: Tile; table: Table; numericCols: string[]; filters: Record<string, string[]>
  onToggle: (c: string, v: string) => void; onReplace: (c: string, vals: string[]) => void; onPatch: (p: Partial<Tile>) => void; onRemove: () => void
  onDragStart: () => void; onDrop: () => void
}) {
  const [cfg, setCfg] = useState(false)
  const needsDim = tile.type !== 'kpi' && tile.type !== 'table'
  const needsMeasure = tile.type !== 'table' && tile.type !== 'slicer'
  return (
    <section
      className="tile"
      style={{ gridColumn: `span ${tile.w}`, gridRow: `span ${tile.h}` }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
    >
      <header className="tile-head" draggable onDragStart={onDragStart}>
        <span className="tile-title">{tile.title || defaultTitle(tile)}</span>
        <div className="tile-tools">
          <button title="Settings" onClick={() => setCfg((c) => !c)}><Icon name="gear2" /></button>
          <button title="Remove" onClick={onRemove}><Icon name="trash" /></button>
        </div>
      </header>
      {cfg ? (
        <div className="tile-cfg">
          <label>Title<input value={tile.title || ''} placeholder={defaultTitle(tile)} onChange={(e) => onPatch({ title: e.target.value })} /></label>
          {needsDim && (
            <label>Group by
              <select value={tile.dim || ''} onChange={(e) => onPatch({ dim: e.target.value })}>
                <option value="">—</option>
                {table.columns.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
          )}
          {needsMeasure && (
            <>
              <label>Measure
                <select value={tile.measure || ''} onChange={(e) => onPatch({ measure: e.target.value })}>
                  <option value="">Count of rows</option>
                  {numericCols.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label>Aggregate
                <select value={tile.agg || 'sum'} onChange={(e) => onPatch({ agg: e.target.value as Agg })}>
                  {AGGS.map((a) => <option key={a} value={a}>{a}</option>)}
                </select>
              </label>
            </>
          )}
          {(tile.type === 'bar' || tile.type === 'pie') && (
            <label>Drill into
              <select value={tile.drill || ''} onChange={(e) => onPatch({ drill: e.target.value || undefined })}>
                <option value="">No drill-down</option>
                {table.columns.filter((c) => c !== tile.dim).map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
          )}
          <label>Width
            <select value={tile.w} onChange={(e) => onPatch({ w: Number(e.target.value) })}>
              {[3, 4, 6, 8, 12].map((n) => <option key={n} value={n}>{n} / 12</option>)}
            </select>
          </label>
          <label>Height
            <select value={tile.h} onChange={(e) => onPatch({ h: Number(e.target.value) })}>
              {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        </div>
      ) : (
        <div className="tile-body">
          <TileChart tile={tile} table={table} filters={filters} onToggle={onToggle} onReplace={onReplace} />
        </div>
      )}
    </section>
  )
}

const defaultTitle = (t: Tile): string => {
  if (t.type === 'table') return 'Table'
  if (t.type === 'slicer') return t.dim || 'Slicer'
  if (t.type === 'kpi') return `${t.agg || 'sum'} of ${t.measure || 'rows'}`
  return `${t.measure || 'count'} by ${t.dim || '…'}`
}

function DashboardList({ list, onOpen, onNew, onDelete }: { list: Dashboard[]; onOpen: (id: string) => void; onNew: () => void; onDelete: (id: string) => void }) {
  return (
    <div className="page">
      <div className="page-head">
        <div><p className="page-eyebrow">Dashboards</p><h1 className="page-title">See the whole picture</h1></div>
        <div className="page-actions"><button className="btn-primary" onClick={onNew}><Icon name="plus" /><span>New dashboard</span></button></div>
      </div>
      {list.length === 0 ? (
        <div className="dash-empty">
          <h2 className="dash-empty-title">Every chart, filtering every other.</h2>
          <p className="dash-empty-sub">Point a dashboard at a workbook, drop in KPIs and charts, then click any bar or slice — the rest of the board follows.</p>
          <button className="btn-primary" onClick={onNew}><Icon name="plus" /><span>New dashboard</span></button>
        </div>
      ) : (
        <div className="dash-list">
          {list.map((d) => (
            <div key={d.id} className="dashcard" onClick={() => onOpen(d.id)}>
              <span className="dashcard-icon"><Icon name="chart" /></span>
              <span className="dashcard-name">{d.name}</span>
              <span className="dashcard-meta">{d.tiles.length} tile{d.tiles.length === 1 ? '' : 's'} · edited {editedLabel(d.updatedAt)}</span>
              <button className="dashcard-x" title="Delete" onClick={(e) => { e.stopPropagation(); onDelete(d.id) }}><Icon name="trash" /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

const DashEmpty = ({ hasBooks }: { hasBooks: boolean }) => (
  <div className="dash-hint dash-hint-lg">
    {hasBooks ? 'Choose a workbook above to bind this dashboard to your data.' : 'No workbooks yet — create one in Sheets (or import a CSV/Excel file), then come back and choose it here.'}
  </div>
)
