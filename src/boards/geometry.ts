// Pure canvas geometry: bounding boxes, anchor points, hit-testing, resize, snapping, and the
// ink simplify/smooth + connector-path builders used by later phases. No React, no DOM.
import type { AnyNode, Anchor, Endpoint } from './types.ts'
import type { XY } from './camera.ts'

export type BBox = { x: number; y: number; w: number; h: number }
export const bbox = (n: AnyNode): BBox => ({ x: n.x, y: n.y, w: n.w, h: n.h })
export const center = (b: BBox): XY => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })

export function unionBBox(nodes: { x: number; y: number; w: number; h: number }[]): BBox {
  if (!nodes.length) return { x: 0, y: 0, w: 0, h: 0 }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const n of nodes) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x + n.w); y1 = Math.max(y1, n.y + n.h) }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

// A point on a node's bbox border, respecting rotation about its center.
export function anchorPoint(n: AnyNode, a: Anchor): XY {
  const cx = n.x + n.w / 2, cy = n.y + n.h / 2
  const map: Record<Anchor, [number, number]> = {
    center: [cx, cy], top: [cx, n.y], bottom: [cx, n.y + n.h], left: [n.x, cy], right: [n.x + n.w, cy],
  }
  const [px, py] = map[a]
  if (!n.rot) return { x: px, y: py }
  const dx = px - cx, dy = py - cy, c = Math.cos(n.rot), s = Math.sin(n.rot)
  return { x: cx + dx * c - dy * s, y: cy + dx * s + dy * c }
}

export const pointInBBox = (b: BBox, wx: number, wy: number): boolean => wx >= b.x && wx <= b.x + b.w && wy >= b.y && wy <= b.y + b.h
// Topmost node under a world point (array end = top). Rotation ignored for hit-test in v1.
export function hitTest(nodes: AnyNode[], wx: number, wy: number): AnyNode | undefined {
  for (let i = nodes.length - 1; i >= 0; i--) if (pointInBBox(bbox(nodes[i]), wx, wy)) return nodes[i]
  return undefined
}

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'
export const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
// Handle position in world coords (before rotation) — center of the handle for a bbox.
export function handlePos(b: BBox, h: Handle): XY {
  const x = h.includes('w') ? b.x : h.includes('e') ? b.x + b.w : b.x + b.w / 2
  const y = h.includes('n') ? b.y : h.includes('s') ? b.y + b.h : b.y + b.h / 2
  return { x, y }
}

const MIN = 8
// Resize a bbox by dragging `h` with a world-space delta from the drag start.
export function resize(start: BBox, h: Handle, dxw: number, dyw: number, aspect = false): BBox {
  let { x, y, w, hh } = { x: start.x, y: start.y, w: start.w, hh: start.h }
  if (h.includes('w')) { x = start.x + dxw; w = start.w - dxw }
  if (h.includes('e')) { w = start.w + dxw }
  if (h.includes('n')) { y = start.y + dyw; hh = start.h - dyw }
  if (h.includes('s')) { hh = start.h + dyw }
  if (aspect && start.w && start.h) {
    const r = start.h / start.w
    if (h === 'e' || h === 'w') hh = w * r
    else if (h === 'n' || h === 's') w = hh / r
    else hh = w * r
  }
  if (w < MIN) { if (h.includes('w')) x = start.x + start.w - MIN; w = MIN }
  if (hh < MIN) { if (h.includes('n')) y = start.y + start.h - MIN; hh = MIN }
  return { x, y, w, h: hh }
}

export const rotateAngle = (cx: number, cy: number, px: number, py: number): number => Math.atan2(py - cy, px - cx) + Math.PI / 2

// Snap a moving bbox to nearby nodes' edges/centers (world tol). Returns adjusted delta + guide lines.
export type SnapResult = { dx: number; dy: number; vx: number[]; hy: number[] }
export function snap(moving: BBox, others: BBox[], tol: number): SnapResult {
  const mx = [moving.x, moving.x + moving.w / 2, moving.x + moving.w]
  const my = [moving.y, moving.y + moving.h / 2, moving.y + moving.h]
  let bestX = { d: tol + 1, adj: 0, at: 0 }, bestY = { d: tol + 1, adj: 0, at: 0 }
  for (const o of others) {
    const ox = [o.x, o.x + o.w / 2, o.x + o.w], oy = [o.y, o.y + o.h / 2, o.y + o.h]
    for (const a of mx) for (const b of ox) { const d = Math.abs(a - b); if (d < bestX.d) bestX = { d, adj: b - a, at: b } }
    for (const a of my) for (const b of oy) { const d = Math.abs(a - b); if (d < bestY.d) bestY = { d, adj: b - a, at: b } }
  }
  return { dx: bestX.d <= tol ? bestX.adj : 0, dy: bestY.d <= tol ? bestY.adj : 0, vx: bestX.d <= tol ? [bestX.at] : [], hy: bestY.d <= tol ? [bestY.at] : [] }
}

// ---- ink (phase 3) ----
export function simplify(pts: number[], eps = 1.5): number[] {
  const n = pts.length / 2
  if (n < 3) return pts.slice()
  const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1
  const stack: [number, number][] = [[0, n - 1]]
  const px = (i: number) => pts[i * 2], py = (i: number) => pts[i * 2 + 1]
  while (stack.length) {
    const [a, b] = stack.pop()!
    let maxD = 0, idx = -1
    const ax = px(a), ay = py(a), bx = px(b), by = py(b)
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((px(i) - ax) * dy - (py(i) - ay) * dx) / len
      if (d > maxD) { maxD = d; idx = i }
    }
    if (maxD > eps && idx > 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]) }
  }
  const out: number[] = []
  for (let i = 0; i < n; i++) if (keep[i]) out.push(px(i), py(i))
  return out
}

// Catmull-Rom → cubic Bézier path through the (local) points.
export function smoothPath(pts: number[]): string {
  const n = pts.length / 2
  if (n < 2) return ''
  const p = (i: number) => ({ x: pts[Math.max(0, Math.min(n - 1, i)) * 2], y: pts[Math.max(0, Math.min(n - 1, i)) * 2 + 1] })
  let d = `M ${p(0).x} ${p(0).y}`
  for (let i = 0; i < n - 1; i++) {
    const p0 = p(i - 1), p1 = p(i), p2 = p(i + 1), p3 = p(i + 2)
    const c1x = p1.x + (p2.x - p0.x) / 6, c1y = p1.y + (p2.y - p0.y) / 6
    const c2x = p2.x - (p3.x - p1.x) / 6, c2y = p2.y - (p3.y - p1.y) / 6
    d += ` C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`
  }
  return d
}

// ---- connector paths (phase 3) ----
export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}
// Nearest anchor of a node to a world point, and its distance.
export function nearestAnchor(n: AnyNode, wx: number, wy: number): { anchor: Anchor; dist: number } {
  let best: { anchor: Anchor; dist: number } = { anchor: 'center', dist: Infinity }
  for (const a of ['top', 'right', 'bottom', 'left', 'center'] as Anchor[]) {
    const p = anchorPoint(n, a), d = Math.hypot(p.x - wx, p.y - wy)
    if (d < best.dist) best = { anchor: a, dist: d }
  }
  return best
}
export function endpointXY(ep: Endpoint, nodes: AnyNode[]): XY {
  if ('nodeId' in ep) { const n = nodes.find((x) => x.id === ep.nodeId); return n ? anchorPoint(n, ep.anchor) : { x: 0, y: 0 } }
  return { x: ep.x, y: ep.y }
}
export function connectorPath(a: XY, b: XY, routing: 'straight' | 'elbow' | 'curved'): string {
  if (routing === 'straight') return `M ${a.x} ${a.y} L ${b.x} ${b.y}`
  if (routing === 'elbow') {
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2
    return Math.abs(b.x - a.x) > Math.abs(b.y - a.y)
      ? `M ${a.x} ${a.y} H ${mx} V ${b.y} H ${b.x}`
      : `M ${a.x} ${a.y} V ${my} H ${b.x} V ${b.y}`
  }
  const k = 0.4 * Math.hypot(b.x - a.x, b.y - a.y)
  return `M ${a.x} ${a.y} C ${a.x + k} ${a.y}, ${b.x - k} ${b.y}, ${b.x} ${b.y}`
}
// Topmost connector whose path passes within `tol` of a world point.
export function hitConnector(nodes: AnyNode[], wx: number, wy: number, tol: number): AnyNode | undefined {
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i]
    if (n.type !== 'connector') continue
    const a = endpointXY(n.from, nodes), b = endpointXY(n.to, nodes)
    if (distToSegment(wx, wy, a.x, a.y, b.x, b.y) <= tol) return n
  }
  return undefined
}
