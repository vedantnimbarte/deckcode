import { useEffect, useRef, useState } from 'react'
import { cameraTransform, panBy, toWorld, visibleRect, bboxIntersects, zoomAt, type Camera } from './camera.ts'
import { resolveColor, type AnyNode, type Board } from './types.ts'
import { uid } from './store.ts'

// Phase 1 canvas: infinite pan/zoom over a dot grid with viewport culling. Objects/tools land in
// later phases; for now double-click drops a sticky so the camera + culling are exercisable.
export function Canvas({ board, onChange }: { board: Board; onChange: (b: Board) => void }) {
  const [cam, setCam] = useState<Camera>({ x: -400, y: -300, zoom: 1 })
  const [size, setSize] = useState({ w: 1200, h: 800 })
  const wrap = useRef<HTMLDivElement>(null)
  const space = useRef(false)
  const raf = useRef<number>()

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    setSize({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    const down = (e: KeyboardEvent) => { if (e.code === 'Space' && !isField(e.target)) { space.current = true } }
    const up = (e: KeyboardEvent) => { if (e.code === 'Space') space.current = false }
    addEventListener('keydown', down); addEventListener('keyup', up)
    return () => { removeEventListener('keydown', down); removeEventListener('keyup', up) }
  }, [])

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault()
    const r = wrap.current!.getBoundingClientRect()
    const sx = e.clientX - r.left, sy = e.clientY - r.top
    if (e.ctrlKey) setCam((c) => zoomAt(c, sx, sy, Math.exp(-e.deltaY * 0.0015)))
    else setCam((c) => ({ ...c, x: c.x + e.deltaX / c.zoom, y: c.y + e.deltaY / c.zoom }))
  }

  // Space / middle-button drag = pan.
  const onPointerDown = (e: React.PointerEvent) => {
    if (!(space.current || e.button === 1)) return
    e.preventDefault()
    const sx0 = e.clientX, sy0 = e.clientY
    let last = { x: sx0, y: sy0 }
    const move = (ev: PointerEvent) => {
      if (raf.current) cancelAnimationFrame(raf.current)
      raf.current = requestAnimationFrame(() => { setCam((c) => panBy(c, ev.clientX - last.x, ev.clientY - last.y)); last = { x: ev.clientX, y: ev.clientY } })
    }
    const upl = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', upl) }
    addEventListener('pointermove', move); addEventListener('pointerup', upl)
  }

  const addSticky = (e: React.MouseEvent) => {
    const r = wrap.current!.getBoundingClientRect()
    const w = toWorld(cam, e.clientX - r.left, e.clientY - r.top)
    const node: AnyNode = { id: uid(), type: 'sticky', x: w.x - 90, y: w.y - 60, w: 180, h: 120, text: '', style: { fill: '--c-amber' } }
    onChange({ ...board, nodes: [...board.nodes, node] })
  }

  const vis = visibleRect(cam, size.w, size.h)
  const shown = board.nodes.filter((n) => bboxIntersects(vis, n))

  return (
    <div className="bc-wrap" ref={wrap} onWheel={onWheel} onPointerDown={onPointerDown} onDoubleClick={addSticky}>
      <svg className="bc-svg" width={size.w} height={size.h}>
        <defs>
          <pattern id="bc-dots" width={28} height={28} patternUnits="userSpaceOnUse" patternTransform={cameraTransform(cam)}>
            <circle cx={1} cy={1} r={1} className="bc-dot" />
          </pattern>
        </defs>
        <rect width={size.w} height={size.h} fill="url(#bc-dots)" />
        <g transform={cameraTransform(cam)}>
          {shown.map((n) => <MiniNode key={n.id} n={n} />)}
        </g>
      </svg>
      <div className="bc-zoom">{Math.round(cam.zoom * 100)}%</div>
    </div>
  )
}

// Minimal placeholder render — replaced by the full Node renderer in phase 2.
function MiniNode({ n }: { n: AnyNode }) {
  if (n.type === 'sticky' || n.type === 'shape') {
    return (
      <g>
        <rect x={n.x} y={n.y} width={n.w} height={n.h} rx={8} fill={resolveColor(n.style?.fill, 'var(--c-surface-card)')} stroke="var(--c-hairline)" />
        {'text' in n && n.text && <text x={n.x + 12} y={n.y + 28} className="bc-text">{n.text}</text>}
      </g>
    )
  }
  if (n.type === 'text' && 'text' in n) return <text x={n.x} y={n.y + 18} className="bc-text">{n.text}</text>
  return <rect x={n.x} y={n.y} width={n.w} height={n.h} fill="none" stroke="var(--c-hairline)" strokeDasharray="4 4" />
}

const isField = (t: EventTarget | null) => t instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)
