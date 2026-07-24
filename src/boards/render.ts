// Pure board → SVG string renderer (no React, no interaction). Used by read-only share and by
// frame→image export. Embeds resolve from a pre-rendered map when given (self-contained shares),
// else live via renderEmbedSVG.
import { resolveColor, type AnyNode, type Board, type EmbedNode, type ShapeKind } from './types.ts'
import { unionBBox, connectorPath, endpointXY, smoothPath } from './geometry.ts'
import { renderEmbedSVG } from '../shell/embed.ts'

const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
const rotAttr = (n: AnyNode) => (n.rot ? ` transform="rotate(${(n.rot * 180) / Math.PI} ${n.x + n.w / 2} ${n.y + n.h / 2})"` : '')

function shapePath(n: AnyNode & { shape: ShapeKind }, attrs: string): string {
  const { x, y, w, h } = n
  switch (n.shape) {
    case 'ellipse': return `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}" ${attrs}/>`
    case 'roundrect': return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(w, h) * 0.14}" ${attrs}/>`
    case 'diamond': return `<path d="M ${x + w / 2} ${y} L ${x + w} ${y + h / 2} L ${x + w / 2} ${y + h} L ${x} ${y + h / 2} Z" ${attrs}/>`
    case 'triangle': return `<path d="M ${x + w / 2} ${y} L ${x + w} ${y + h} L ${x} ${y + h} Z" ${attrs}/>`
    case 'parallelogram': return `<path d="M ${x + w * 0.2} ${y} L ${x + w} ${y} L ${x + w * 0.8} ${y + h} L ${x} ${y + h} Z" ${attrs}/>`
    case 'hexagon': return `<path d="M ${x + w * 0.25} ${y} L ${x + w * 0.75} ${y} L ${x + w} ${y + h / 2} L ${x + w * 0.75} ${y + h} L ${x + w * 0.25} ${y + h} L ${x} ${y + h / 2} Z" ${attrs}/>`
    default: return `<rect x="${x}" y="${y}" width="${w}" height="${h}" ${attrs}/>`
  }
}

function labelFO(n: AnyNode & { text: string }): string {
  const st = n.style || {}
  const align = st.align || 'left', justify = n.type === 'text' ? 'flex-start' : 'center'
  return `<foreignObject x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}"><div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;display:flex;align-items:center;justify-content:${justify};text-align:${align};padding:8px 12px;box-sizing:border-box;font-family:var(--c-sans);color:${resolveColor(st.color, 'var(--c-ink)')};font-size:${st.fontSize || 15}px;white-space:pre-wrap;word-break:break-word;overflow:hidden">${esc(n.text)}</div></foreignObject>`
}

export function nodeSVG(n: AnyNode, nodes: AnyNode[], embeds?: Record<string, string>): string {
  const st = n.style || {}
  const stroke = resolveColor(st.stroke, 'var(--c-hairline)')
  const dash = st.dash === 'dashed' ? 'stroke-dasharray="6 4"' : st.dash === 'dotted' ? 'stroke-dasharray="2 4"' : ''
  const attrs = `fill="${resolveColor(st.fill, n.type === 'shape' ? 'none' : 'transparent')}" stroke="${stroke}" stroke-width="${st.strokeWidth ?? 1.5}" ${dash}`
  const text = 'text' in n && n.text ? labelFO(n as AnyNode & { text: string }) : ''
  let body = ''
  if (n.type === 'sticky') body = `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="4" fill="${resolveColor(st.fill, 'var(--c-amber)')}"/>`
  else if (n.type === 'image') body = `<image href="${esc((n as { src: string }).src)}" x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" preserveAspectRatio="xMidYMid slice"/>`
  else if (n.type === 'ink') body = `<path d="${smoothPath((n as { pts: number[] }).pts)}" transform="translate(${n.x} ${n.y})" fill="none" stroke="${resolveColor(st.stroke, 'var(--c-ink)')}" stroke-width="${st.strokeWidth ?? 2}" stroke-linecap="round" stroke-linejoin="round"/>`
  else if (n.type === 'frame') body = `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" fill="var(--c-surface-soft)" fill-opacity="0.4" stroke="var(--c-muted)" stroke-width="1.5" rx="4"/><text x="${n.x + 4}" y="${n.y - 7}" font-family="var(--c-sans)" font-size="12" fill="var(--c-muted)">${esc((n as { title: string }).title)}</text>`
  else if (n.type === 'shape') body = shapePath(n as AnyNode & { shape: ShapeKind }, attrs)
  else if (n.type === 'connector') { const a = endpointXY(n.from, nodes), b = endpointXY(n.to, nodes); return `<path d="${connectorPath(a, b, n.routing)}" fill="none" stroke="${resolveColor(st.stroke, 'var(--c-body)')}" stroke-width="${st.strokeWidth ?? 2}" ${n.arrow?.end ? 'marker-end="url(#bc-arrow)"' : ''}/>` }
  else if (n.type === 'embed') { const html = embeds?.[n.id] ?? renderEmbedSVG((n as EmbedNode).spec); return `<foreignObject x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}"><div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;background:var(--c-surface-soft);border:1px solid var(--c-hairline);border-radius:8px;padding:8px;box-sizing:border-box;overflow:hidden">${html}</div></foreignObject>` }
  return `<g${rotAttr(n)}>${body}${text}</g>`
}

// Whole board → standalone <svg> string, fit to content (frames drawn behind).
export function boardToSVG(board: Board, embeds?: Record<string, string>, pad = 40): string {
  if (!board.nodes.length) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"></svg>`
  const b = unionBBox(board.nodes)
  const vb = `${b.x - pad} ${b.y - pad} ${b.w + pad * 2} ${b.h + pad * 2}`
  const order = [
    ...board.nodes.filter((n) => n.type === 'frame'),
    ...board.nodes.filter((n) => n.type === 'connector'),
    ...board.nodes.filter((n) => n.type !== 'frame' && n.type !== 'connector'),
  ]
  const marker = `<defs><marker id="bc-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="var(--c-body)"/></marker></defs>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" class="board-svg">${marker}${order.map((n) => nodeSVG(n, board.nodes, embeds)).join('')}</svg>`
}
