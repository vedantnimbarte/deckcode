// Dashboard chart marks — hand-built SVG, no chart lib. Follows the dataviz method:
//  · a single measure = one series = one hue (coral); cross-filter selection is shown by opacity,
//    never by repainting bars different colours (colour follows the entity, not its rank).
//  · pie is the one categorical form → the validated 8-hue palette (var(--cat-N)), folded to "Other"
//    past 8 slices, with a legend. Text stays in ink tokens.
//  · every mark carries a <title> hover tooltip; charts are clickable to cross-filter.
import { useState } from 'react'
import { aggregate, aggregateOne, applyFilters, distinct, fmtNum, type Row, type Table } from './data.ts'
import type { Tile } from './store.ts'

const W = 640
const trunc = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

export function TileChart({ tile, table, filters, onToggle, onReplace }: { tile: Tile; table: Table; filters: Record<string, string[]>; onToggle: (col: string, val: string) => void; onReplace: (col: string, vals: string[]) => void }) {
  const [drill, setDrill] = useState<string | null>(null)
  const needDim = tile.type !== 'kpi' && tile.type !== 'table'
  const needMeasure = tile.type === 'kpi' || tile.type === 'bar' || tile.type === 'line' || tile.type === 'area' || tile.type === 'pie'
  if ((needDim && !tile.dim) || (needMeasure && tile.type !== 'kpi' && !tile.measure && tile.agg !== 'count') || (tile.type === 'kpi' && !tile.measure && tile.agg !== 'count'))
    return <div className="tile-empty">Pick a field in this tile’s settings.</div>

  const agg = tile.agg || 'sum'
  const measure = tile.measure || ''

  if (tile.type === 'kpi') {
    const rows = applyFilters(table.rows, filters)
    return <Kpi value={aggregateOne(rows, measure, agg)} label={tile.title || `${agg} of ${measure || 'rows'}`} />
  }
  if (tile.type === 'table') {
    return <DataTable table={{ columns: table.columns, rows: applyFilters(table.rows, filters) }} />
  }
  if (tile.type === 'slicer') {
    const rows = applyFilters(table.rows, filters, tile.dim)
    const values = distinct(rows, tile.dim!)
    const sel = new Set(filters[tile.dim!] || [])
    return <Slicer values={values} rows={rows} field={tile.dim!} selected={sel} onToggle={(v) => onToggle(tile.dim!, v)} onReplace={(vals) => onReplace(tile.dim!, vals)} />
  }

  // Drill-down: with a secondary dimension set, clicking a category re-groups the SAME chart by
  // the drill dimension within that category. Otherwise a click cross-filters every other tile.
  const canDrill = !!tile.drill && (tile.type === 'bar' || tile.type === 'pie')
  if (canDrill && drill) {
    const scoped = applyFilters(table.rows.filter((r) => String(r[tile.dim!]) === drill), filters, tile.drill)
    const groups = aggregate(scoped, tile.drill!, measure, agg, 'desc', tile.type === 'pie' ? 7 : 12)
    const sel = new Set(filters[tile.drill!] || [])
    const pick = (label: string) => onToggle(tile.drill!, label)
    return (
      <div className="tile-drill">
        <button className="tile-drill-back" onClick={() => setDrill(null)}>← {tile.dim}: {trunc(drill, 18)}</button>
        {tile.type === 'pie' ? <Pie groups={groups} selected={sel} onPick={pick} /> : <HBar groups={groups} selected={sel} onPick={pick} />}
      </div>
    )
  }

  const rows = applyFilters(table.rows, filters, tile.dim)
  const selected = new Set(filters[tile.dim!] || [])
  const pick = canDrill ? (label: string) => setDrill(label) : (label: string) => onToggle(tile.dim!, label)

  if (tile.type === 'bar') return <HBar groups={aggregate(rows, tile.dim!, measure, agg, 'desc', 12)} selected={selected} onPick={pick} />
  if (tile.type === 'pie') return <Pie groups={aggregate(rows, tile.dim!, measure, agg, 'desc', 7)} selected={selected} onPick={pick} />
  return <LineArea groups={aggregate(rows, tile.dim!, measure, agg, 'label')} area={tile.type === 'area'} selected={selected} onPick={pick} />
}

// ---- KPI ----
function Kpi({ value, label }: { value: number; label: string }) {
  return (
    <div className="kpi">
      <span className="kpi-value">{fmtNum(value)}</span>
      <span className="kpi-label">{label}</span>
    </div>
  )
}

// ---- horizontal bar (single hue) ----
function HBar({ groups, selected, onPick }: { groups: { label: string; value: number }[]; selected: Set<string>; onPick: (l: string) => void }) {
  if (!groups.length) return <div className="tile-empty">No data.</div>
  const rowH = 30, padT = 6, labelW = 150, valueW = 62
  const plotW = W - labelW - valueW - 12
  const max = Math.max(...groups.map((g) => Math.abs(g.value)), 1)
  const H = groups.length * rowH + padT
  const active = selected.size > 0
  return (
    <svg className="viz" viewBox={`0 0 ${W} ${H}`} role="img" preserveAspectRatio="xMidYMin meet">
      {groups.map((g, i) => {
        const y = padT + i * rowH
        const bw = (Math.abs(g.value) / max) * plotW
        const on = selected.has(g.label)
        return (
          <g key={g.label} className="viz-row" onClick={() => onPick(g.label)} style={{ cursor: 'pointer', opacity: active && !on ? 0.34 : 1 }}>
            <title>{g.label}: {fmtNum(g.value)}</title>
            <text x={labelW - 8} y={y + rowH / 2} className="viz-cat" textAnchor="end" dominantBaseline="middle">{trunc(g.label || '—', 20)}</text>
            <rect x={labelW} y={y + rowH / 2 - 9} width={Math.max(bw, 2)} height={18} rx={4} fill="var(--c-primary)" />
            <text x={labelW + bw + 8} y={y + rowH / 2} className="viz-val" dominantBaseline="middle">{fmtNum(g.value)}</text>
          </g>
        )
      })}
    </svg>
  )
}

// ---- line / area (single hue, ordered) ----
function LineArea({ groups, area, selected, onPick }: { groups: { label: string; value: number }[]; area?: boolean; selected: Set<string>; onPick: (l: string) => void }) {
  if (!groups.length) return <div className="tile-empty">No data.</div>
  const padL = 46, padR = 16, padT = 12, plotH = 176
  const plotW = W - padL - padR
  const n = groups.length
  const max = Math.max(...groups.map((g) => g.value), 1)
  const baseline = padT + plotH
  const x = (i: number) => (n === 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW)
  const y = (v: number) => padT + (1 - v / max) * plotH
  const pts = groups.map((g, i) => `${x(i)},${y(g.value)}`).join(' ')
  const areaPath = `M ${x(0)},${baseline} L ${pts.split(' ').join(' L ')} L ${x(n - 1)},${baseline} Z`
  const active = selected.size > 0
  return (
    <svg className="viz" viewBox={`0 0 ${W} ${baseline + 26}`} role="img" preserveAspectRatio="xMidYMin meet">
      <line x1={padL} y1={baseline} x2={W - padR} y2={baseline} className="viz-axis" />
      <text x={padL - 8} y={padT} className="viz-tick" textAnchor="end">{fmtNum(max)}</text>
      <text x={padL - 8} y={baseline} className="viz-tick" textAnchor="end" dominantBaseline="middle">0</text>
      {area && <path d={areaPath} fill="var(--c-primary)" opacity={0.15} />}
      <polyline points={pts} fill="none" stroke="var(--c-primary)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      {groups.map((g, i) => (
        <g key={g.label} onClick={() => onPick(g.label)} style={{ cursor: 'pointer', opacity: active && !selected.has(g.label) ? 0.4 : 1 }}>
          <title>{g.label}: {fmtNum(g.value)}</title>
          <circle cx={x(i)} cy={y(g.value)} r={selected.has(g.label) ? 6 : 4} fill="var(--c-primary)" stroke="var(--c-canvas)" strokeWidth={2} />
          {(i === 0 || i === n - 1 || n <= 8) && <text x={x(i)} y={baseline + 16} className="viz-tick" textAnchor="middle">{trunc(g.label, 8)}</text>}
        </g>
      ))}
    </svg>
  )
}

// ---- pie (categorical palette) ----
function Pie({ groups, selected, onPick }: { groups: { label: string; value: number }[]; selected: Set<string>; onPick: (l: string) => void }) {
  const total = groups.reduce((s, g) => s + Math.abs(g.value), 0)
  if (!total) return <div className="tile-empty">No data.</div>
  const cx = 120, cy = 120, r = 108
  let a = -Math.PI / 2
  const active = selected.size > 0
  const slices = groups.map((g, i) => {
    const frac = Math.abs(g.value) / total
    const a0 = a, a1 = a + frac * Math.PI * 2
    a = a1
    const p = (ang: number) => [cx + r * Math.cos(ang), cy + r * Math.sin(ang)]
    const [x0, y0] = p(a0), [x1, y1] = p(a1)
    const large = a1 - a0 > Math.PI ? 1 : 0
    const d = frac >= 0.9999 ? `M ${cx - r},${cy} A ${r},${r} 0 1 1 ${cx + r},${cy} A ${r},${r} 0 1 1 ${cx - r},${cy} Z` : `M ${cx},${cy} L ${x0},${y0} A ${r},${r} 0 ${large} 1 ${x1},${y1} Z`
    return { d, g, i, frac }
  })
  return (
    <div className="pie-wrap">
      <svg className="viz-pie" viewBox="0 0 240 240" role="img" preserveAspectRatio="xMidYMid meet">
        {slices.map(({ d, g, i }) => (
          <path key={g.label} d={d} fill={`var(--cat-${(i % 8) + 1})`} stroke="var(--c-canvas)" strokeWidth={2} onClick={() => onPick(g.label)} style={{ cursor: 'pointer', opacity: active && !selected.has(g.label) ? 0.3 : 1 }}>
            <title>{g.label}: {fmtNum(g.value)} ({Math.round((Math.abs(g.value) / total) * 100)}%)</title>
          </path>
        ))}
      </svg>
      <ul className="pie-legend">
        {slices.map(({ g, i }) => (
          <li key={g.label} onClick={() => onPick(g.label)} style={{ cursor: 'pointer', opacity: active && !selected.has(g.label) ? 0.5 : 1 }}>
            <span className="pie-sw" style={{ background: `var(--cat-${(i % 8) + 1})` }} />
            <span className="pie-lab">{trunc(g.label || '—', 16)}</span>
            <span className="pie-num">{fmtNum(g.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

// ---- data table ----
function DataTable({ table }: { table: Table }) {
  return (
    <div className="dtable-wrap">
      <table className="dtable">
        <thead><tr>{table.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>
          {table.rows.slice(0, 500).map((r, i) => (
            <tr key={i}>{table.columns.map((c) => <td key={c} className={typeof r[c] === 'number' ? 'num' : ''}>{String(r[c] ?? '')}</td>)}</tr>
          ))}
        </tbody>
      </table>
      {table.rows.length > 500 && <p className="dtable-more">Showing 500 of {table.rows.length} rows.</p>}
    </div>
  )
}

// ---- slicer (with date-range mode) ----
function Slicer({ values, rows, field, selected, onToggle, onReplace }: { values: string[]; rows: Row[]; field: string; selected: Set<string>; onToggle: (v: string) => void; onReplace: (vals: string[]) => void }) {
  const [range, setRange] = useState<{ from: string; to: string }>({ from: '', to: '' })
  const count = (v: string) => rows.reduce((n, r) => n + (String(r[field]) === v ? 1 : 0), 0)
  const isDate = values.length > 0 && values.every((v) => !Number.isNaN(Date.parse(v)))

  const applyRange = (next: { from: string; to: string }) => {
    setRange(next)
    if (!next.from && !next.to) return onReplace([])
    const lo = next.from ? Date.parse(next.from) : -Infinity
    const hi = next.to ? Date.parse(next.to) : Infinity
    onReplace(values.filter((v) => { const t = Date.parse(v); return t >= lo && t <= hi }))
  }

  return (
    <div className="slicer">
      {isDate && (
        <div className="slicer-range">
          <input type="date" value={range.from} onChange={(e) => applyRange({ ...range, from: e.target.value })} />
          <span>→</span>
          <input type="date" value={range.to} onChange={(e) => applyRange({ ...range, to: e.target.value })} />
        </div>
      )}
      {values.map((v) => (
        <button key={v} className={`slicer-item${selected.has(v) ? ' on' : ''}`} onClick={() => onToggle(v)}>
          <span className="slicer-check">{selected.has(v) ? '☑' : '☐'}</span>
          <span className="slicer-lab">{trunc(v, 22)}</span>
          <span className="slicer-count">{count(v)}</span>
        </button>
      ))}
      {!values.length && <p className="tile-empty">No values.</p>}
    </div>
  )
}
