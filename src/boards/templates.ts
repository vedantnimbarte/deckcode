// Board templates — each returns fresh nodes placed relative to an origin (viewport center).
import type { AnyNode, ShapeKind } from './types.ts'
import type { XY } from './camera.ts'
import { uid } from './store.ts'

const sticky = (x: number, y: number, text: string, fill = '--c-amber'): AnyNode => ({ id: uid(), type: 'sticky', x, y, w: 160, h: 110, text, style: { fill } })
const label = (x: number, y: number, text: string): AnyNode => ({ id: uid(), type: 'text', x, y, w: 200, h: 34, text, style: { fontSize: 20, align: 'left' } })
const frame = (x: number, y: number, w: number, h: number, title: string): AnyNode => ({ id: uid(), type: 'frame', x, y, w, h, title })
const shape = (x: number, y: number, w: number, h: number, shape: ShapeKind, text: string): AnyNode => ({ id: uid(), type: 'shape', shape, x, y, w, h, text, style: { fill: '--c-surface-card', stroke: '--c-body' } })
const conn = (from: string, to: string): AnyNode => ({ id: uid(), type: 'connector', x: 0, y: 0, w: 0, h: 0, from: { nodeId: from, anchor: 'bottom' }, to: { nodeId: to, anchor: 'top' }, routing: 'elbow', arrow: { end: true }, style: { stroke: '--c-body', strokeWidth: 2 } })

function columns(o: XY, title: string, cols: string[], fill: string): AnyNode[] {
  const W = 240, gap = 24
  const out: AnyNode[] = [label(o.x, o.y - 40, title)]
  cols.forEach((c, i) => {
    const x = o.x + i * (W + gap)
    out.push(frame(x, o.y, W, 420, c), sticky(x + 20, o.y + 44, '', fill), sticky(x + 20, o.y + 170, '', fill))
  })
  return out
}

export type TemplateDef = { id: string; name: string; make: (o: XY) => AnyNode[] }

export const TEMPLATES: TemplateDef[] = [
  { id: 'retro', name: 'Retrospective', make: (o) => columns(o, 'Retrospective', ['What went well', 'To improve', 'Action items'], '--c-amber') },
  { id: 'kanban', name: 'Kanban board', make: (o) => columns(o, 'Kanban', ['To do', 'In progress', 'Done'], '--cat-3') },
  { id: 'story', name: 'User story map', make: (o) => columns(o, 'Story map', ['Activity', 'Steps', 'Details'], '--cat-1') },
  {
    id: 'mindmap', name: 'Mind map', make: (o) => {
      const root = sticky(o.x, o.y, 'Central idea', '--c-primary')
      const kids = [[-260, -140], [260, -140], [-260, 140], [260, 140]].map(([dx, dy], i) => sticky(o.x + dx, o.y + dy, `Idea ${i + 1}`, '--c-surface-card'))
      return [root, ...kids, ...kids.map((k) => conn(root.id, k.id))]
    },
  },
  {
    id: 'flow', name: 'Flowchart', make: (o) => {
      const a = shape(o.x, o.y, 160, 60, 'roundrect', 'Start')
      const b = shape(o.x, o.y + 120, 160, 70, 'rect', 'Process')
      const c = shape(o.x, o.y + 250, 180, 100, 'diamond', 'Decision?')
      const d = shape(o.x + 260, o.y + 265, 160, 60, 'roundrect', 'End')
      return [a, b, c, d, conn(a.id, b.id), conn(b.id, c.id), { ...conn(c.id, d.id), from: { nodeId: c.id, anchor: 'right' }, to: { nodeId: d.id, anchor: 'left' } } as AnyNode]
    },
  },
]
