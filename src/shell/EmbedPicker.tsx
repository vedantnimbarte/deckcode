import { useMemo, useState } from 'react'
import { getWorkbook, loadIndex } from '../sheets/store.ts'
import { isNumericCol, readTable } from '../dash/data.ts'
import type { Agg } from '../dash/data.ts'
import type { EmbedSpec, EmbedType } from './embed.ts'

const TYPES: { id: EmbedType; label: string }[] = [
  { id: 'kpi', label: 'KPI number' }, { id: 'bar', label: 'Bar' }, { id: 'line', label: 'Line' }, { id: 'pie', label: 'Pie' },
]
const AGGS: Agg[] = ['sum', 'avg', 'count', 'min', 'max']

// A compact form for binding a chart to a Sheets range. Shared by the Docs embed node and the
// slide editor's "insert chart from sheet" button.
export function EmbedPicker({ initial, onPick, onCancel }: { initial?: Partial<EmbedSpec>; onPick: (spec: EmbedSpec) => void; onCancel: () => void }) {
  const index = loadIndex()
  const [wbId, setWbId] = useState(initial?.wbId || index[0]?.id || '')
  const wb = useMemo(() => (wbId ? getWorkbook(wbId) : undefined), [wbId])
  const [sheetId, setSheetId] = useState(initial?.sheetId || wb?.sheets[0]?.id || '')
  const [type, setType] = useState<EmbedType>(initial?.type || 'bar')
  const table = useMemo(() => (wb && sheetId ? readTable(wb, sheetId) : { columns: [], rows: [] }), [wb, sheetId])
  const numeric = useMemo(() => table.columns.filter((c) => isNumericCol(table.rows, c)), [table])
  const [dim, setDim] = useState(initial?.dim || table.columns.find((c) => !numeric.includes(c)) || table.columns[0] || '')
  const [measure, setMeasure] = useState(initial?.measure || numeric[0] || '')
  const [agg, setAgg] = useState<Agg>(initial?.agg || 'sum')

  const ready = !!wbId && !!sheetId && (type === 'kpi' || !!dim)
  const submit = () => onPick({ wbId, sheetId, type, dim: type === 'kpi' ? undefined : dim, measure: measure || undefined, agg })

  if (!index.length) return (
    <div className="embed-picker">
      <p className="embed-picker-empty">No workbooks yet. Create one in Sheets (or import a file), then insert a chart here.</p>
      <div className="embed-picker-foot"><button onClick={onCancel}>Close</button></div>
    </div>
  )

  return (
    <div className="embed-picker">
      <div className="embed-picker-grid">
        <label>Workbook<select value={wbId} onChange={(e) => { setWbId(e.target.value); const w = getWorkbook(e.target.value); setSheetId(w?.sheets[0]?.id || '') }}>
          {index.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select></label>
        <label>Sheet<select value={sheetId} onChange={(e) => setSheetId(e.target.value)}>
          {wb?.sheets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select></label>
        <label>Chart<select value={type} onChange={(e) => setType(e.target.value as EmbedType)}>
          {TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select></label>
        {type !== 'kpi' && (
          <label>Group by<select value={dim} onChange={(e) => setDim(e.target.value)}>
            <option value="">—</option>
            {table.columns.map((c) => <option key={c} value={c}>{c}</option>)}
          </select></label>
        )}
        <label>Measure<select value={measure} onChange={(e) => setMeasure(e.target.value)}>
          <option value="">Count of rows</option>
          {numeric.map((c) => <option key={c} value={c}>{c}</option>)}
        </select></label>
        <label>Aggregate<select value={agg} onChange={(e) => setAgg(e.target.value as Agg)}>
          {AGGS.map((a) => <option key={a} value={a}>{a}</option>)}
        </select></label>
      </div>
      <div className="embed-picker-foot">
        <button onClick={onCancel}>Cancel</button>
        <button className="embed-picker-go" disabled={!ready} onClick={submit}>Insert</button>
      </div>
    </div>
  )
}
