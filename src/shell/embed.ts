// Live cross-embed: turn a Sheets range into a self-contained chart string, reused by both the
// slide `sheetchart` fence and the Docs embed node. Reads the workbook live from the sheet store
// and aggregates via the dashboard data layer, so an embed reflects the latest data on render.
import { getWorkbook } from '../sheets/store.ts'
import { readTable, aggregate, aggregateOne, fmtNum } from './../dash/data.ts'
import type { Agg } from '../dash/data.ts'
import type { Workbook } from '../sheets/types.ts'

export type EmbedType = 'bar' | 'line' | 'pie' | 'kpi'
export type EmbedSpec = {
  wbId: string
  sheetId: string
  type: EmbedType
  dim?: string
  measure?: string
  agg?: Agg
  title?: string
  /** Optional source range, e.g. 'B2:D40'. Without it the sheet's used extent is charted —
   *  the original behaviour, so existing specs are unaffected. */
  range?: string
}

const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
const trunc = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const box = (title: string | undefined, body: string) =>
  `<div class="embed">${title ? `<div class="embed-title">${esc(title)}</div>` : ''}${body}</div>`
const note = (msg: string) => `<div class="embed embed-note">${esc(msg)}</div>`

/**
 * `live` is an in-memory workbook to chart instead of the saved one. Without it this reads the
 * store, which is 500ms-debounced behind the grid — fine for a slide or a doc embed, wrong for a
 * chart sitting on the sheet you are editing. Existing callers pass nothing and are unaffected.
 */
export function renderEmbedSVG(spec: EmbedSpec, live?: Workbook): string {
  const wb = live ?? (spec.wbId ? getWorkbook(spec.wbId) : undefined)
  if (!wb) return note('This chart’s workbook is no longer available.')
  const sheet = wb.sheets.find((s) => s.id === spec.sheetId) || wb.sheets[0]
  if (!sheet) return note('Sheet not found.')
  const table = readTable(wb, sheet.id, spec.range)
  const agg: Agg = spec.agg || 'sum'
  const measure = spec.measure || ''
  const title = spec.title || autoTitle(spec)

  if (spec.type === 'kpi') {
    const v = aggregateOne(table.rows, measure, agg)
    return box(undefined, `<div class="embed-kpi"><span class="embed-kpi-val">${esc(fmtNum(v))}</span><span class="embed-kpi-label">${esc(title)}</span></div>`)
  }
  if (!spec.dim) return note('Pick a “group by” field for this chart.')
  if (spec.type === 'pie') return box(title, pieSVG(aggregate(table.rows, spec.dim, measure, agg, 'desc', 7)))
  if (spec.type === 'line') return box(title, lineSVG(aggregate(table.rows, spec.dim, measure, agg, 'label')))
  return box(title, barSVG(aggregate(table.rows, spec.dim, measure, agg, 'desc', 10)))
}

const autoTitle = (s: EmbedSpec) =>
  s.type === 'kpi' ? `${s.agg || 'sum'} of ${s.measure || 'rows'}` : `${s.measure || 'count'} by ${s.dim || '…'}`

type G = { label: string; value: number }

function barSVG(groups: G[]): string {
  if (!groups.length) return note('No data.')
  const W = 640, rowH = 30, padT = 4, labelW = 150, valueW = 60
  const plotW = W - labelW - valueW - 12
  const max = Math.max(...groups.map((g) => Math.abs(g.value)), 1)
  const H = groups.length * rowH + padT
  const rows = groups.map((g, i) => {
    const y = padT + i * rowH
    const bw = Math.max((Math.abs(g.value) / max) * plotW, 2)
    return `<text x="${labelW - 8}" y="${y + rowH / 2}" class="viz-cat" text-anchor="end" dominant-baseline="middle">${esc(trunc(g.label || '—', 20))}</text>` +
      `<rect x="${labelW}" y="${y + rowH / 2 - 9}" width="${bw}" height="18" rx="4" fill="var(--c-primary)"><title>${esc(g.label)}: ${esc(fmtNum(g.value))}</title></rect>` +
      `<text x="${labelW + bw + 8}" y="${y + rowH / 2}" class="viz-val" dominant-baseline="middle">${esc(fmtNum(g.value))}</text>`
  }).join('')
  return `<svg class="viz" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMin meet" role="img">${rows}</svg>`
}

function lineSVG(groups: G[]): string {
  if (!groups.length) return note('No data.')
  const W = 640, padL = 46, padR = 16, padT = 12, plotH = 176
  const plotW = W - padL - padR, n = groups.length
  const max = Math.max(...groups.map((g) => g.value), 1), baseline = padT + plotH
  const x = (i: number) => (n === 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW)
  const y = (v: number) => padT + (1 - v / max) * plotH
  const pts = groups.map((g, i) => `${x(i)},${y(g.value)}`).join(' ')
  const dots = groups.map((g, i) => `<circle cx="${x(i)}" cy="${y(g.value)}" r="4" fill="var(--c-primary)" stroke="var(--c-canvas)" stroke-width="2"><title>${esc(g.label)}: ${esc(fmtNum(g.value))}</title></circle>` +
    (i === 0 || i === n - 1 || n <= 8 ? `<text x="${x(i)}" y="${baseline + 16}" class="viz-tick" text-anchor="middle">${esc(trunc(g.label, 8))}</text>` : '')).join('')
  return `<svg class="viz" viewBox="0 0 ${W} ${baseline + 26}" preserveAspectRatio="xMidYMin meet" role="img">` +
    `<line x1="${padL}" y1="${baseline}" x2="${W - padR}" y2="${baseline}" class="viz-axis" />` +
    `<text x="${padL - 8}" y="${padT}" class="viz-tick" text-anchor="end">${esc(fmtNum(max))}</text>` +
    `<polyline points="${pts}" fill="none" stroke="var(--c-primary)" stroke-width="2" stroke-linejoin="round" />${dots}</svg>`
}

function pieSVG(groups: G[]): string {
  const total = groups.reduce((s, g) => s + Math.abs(g.value), 0)
  if (!total) return note('No data.')
  const cx = 120, cy = 120, r = 108
  let a = -Math.PI / 2
  const paths = groups.map((g, i) => {
    const frac = Math.abs(g.value) / total, a0 = a, a1 = a + frac * Math.PI * 2
    a = a1
    const p = (ang: number) => [cx + r * Math.cos(ang), cy + r * Math.sin(ang)]
    const [x0, y0] = p(a0), [x1, y1] = p(a1), large = a1 - a0 > Math.PI ? 1 : 0
    const d = frac >= 0.9999 ? `M ${cx - r},${cy} A ${r},${r} 0 1 1 ${cx + r},${cy} A ${r},${r} 0 1 1 ${cx - r},${cy} Z` : `M ${cx},${cy} L ${x0},${y0} A ${r},${r} 0 ${large} 1 ${x1},${y1} Z`
    return `<path d="${d}" fill="var(--cat-${(i % 8) + 1})" stroke="var(--c-canvas)" stroke-width="2"><title>${esc(g.label)}: ${esc(fmtNum(g.value))}</title></path>`
  }).join('')
  const legend = groups.map((g, i) => `<li><span class="pie-sw" style="background:var(--cat-${(i % 8) + 1})"></span><span class="pie-lab">${esc(trunc(g.label || '—', 16))}</span><span class="pie-num">${esc(fmtNum(g.value))}</span></li>`).join('')
  return `<div class="pie-wrap"><svg class="viz-pie" viewBox="0 0 240 240" role="img">${paths}</svg><ul class="pie-legend">${legend}</ul></div>`
}
