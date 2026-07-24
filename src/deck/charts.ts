// Minimal dependency-free bar chart for ```chart fenced blocks.
// Spec: { type?, title?, data?: [label, value][], src?: string, refresh?: seconds }
export interface ChartSpec {
  type?: string
  title?: string
  data?: [string, number][]
  src?: string
  refresh?: number
}

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!))

function normalize(j: unknown): [string, number][] {
  if (Array.isArray(j)) {
    if (j.length && Array.isArray(j[0])) return j as [string, number][]
    return (j as number[]).map((v, i) => [String(i + 1), v])
  }
  const o = j as { labels?: string[]; values?: number[] }
  if (o?.labels && o?.values) return o.labels.map((l, i) => [l, o.values![i]])
  return []
}

function svg(spec: ChartSpec, data: [string, number][]): string {
  if (!data.length) return '<div class="chart-err">No data</div>'
  const W = 800, H = 380, pad = 44, gap = 14
  const max = Math.max(...data.map((d) => d[1]), 1)
  const bw = (W - pad * 2 - gap * (data.length - 1)) / data.length
  const bars = data.map((d, i) => {
    const h = (H - pad * 2) * (d[1] / max)
    const x = pad + i * (bw + gap), y = H - pad - h
    return `<rect class="chart-bar" x="${x}" y="${y}" width="${bw}" height="${h}" rx="5"/>`
      + `<text class="chart-val" x="${x + bw / 2}" y="${y - 8}" text-anchor="middle">${d[1]}</text>`
      + `<text class="chart-label" x="${x + bw / 2}" y="${H - pad + 20}" text-anchor="middle">${esc(String(d[0]))}</text>`
  }).join('')
  const title = spec.title ? `<text class="chart-title" x="${pad}" y="26">${esc(spec.title)}</text>` : ''
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(spec.title || 'chart')}">${title}${bars}</svg>`
}

/** Pure SVG string for a spec's inline data — used by the static HTML export. */
export function chartSVG(spec: ChartSpec): string {
  return svg(spec, spec.data ?? [])
}

export async function renderChart(el: HTMLElement, spec: ChartSpec): Promise<void> {
  let data = spec.data ?? []
  if (spec.src) {
    try { data = normalize(await (await fetch(spec.src)).json()) }
    catch { el.innerHTML = '<div class="chart-err">Failed to load data</div>'; return }
  }
  el.innerHTML = svg(spec, data)
}
