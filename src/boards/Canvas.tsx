import { useEffect, useRef, useState } from 'react'
import { cameraTransform, panBy, toScreen, toWorld, visibleRect, bboxIntersects, zoomAt, type Camera, type XY } from './camera.ts'
import { resolveColor, type AnyNode, type Board, type ShapeKind } from './types.ts'
import { uid } from './store.ts'
import { bbox, unionBBox, hitTest, hitConnector, nearestAnchor, endpointXY, connectorPath, simplify, smoothPath, handlePos, resize, rotateAngle, snap, HANDLES, type Handle, type BBox } from './geometry.ts'
import type { Endpoint } from './types.ts'
import { Toolbar } from './Toolbar.tsx'
import type { Tool } from './tools.ts'
import { EmbedPicker } from '../shell/EmbedPicker.tsx'
import { renderEmbedSVG, type EmbedSpec } from '../shell/embed.ts'
import { fitRect, lerpCamera } from './camera.ts'
import { TEMPLATES } from './templates.ts'
import { boardToDeckMarkdown } from './boardToDeck.ts'
import { upsertDeck } from '../deck/library.ts'
import { parseDeck } from '../deck/parse.ts'
import { connectBoard, makeMe, type Collab } from './collab.ts'
import type { Presence } from './types.ts'

const isField = (t: EventTarget | null) => t instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)
const NUDGE = 1

type Gesture =
  | { k: 'pan'; lx: number; ly: number }
  | { k: 'move'; start: XY; before: AnyNode[]; origin: Map<string, XY>; moved: boolean }
  | { k: 'resize'; id: string; handle: Handle; box: BBox; start: XY; before: AnyNode[]; moved: boolean }
  | { k: 'rotate'; id: string; cx: number; cy: number; before: AnyNode[]; moved: boolean }
  | { k: 'marquee'; a: XY; add: Set<string> }
  | { k: 'create'; id: string; start: XY; before: AnyNode[] }
  | { k: 'ink'; pts: number[] }
  | { k: 'connect'; from: Endpoint; toEp: Endpoint; before: AnyNode[] }
  | null

export function Canvas({ board, onChange }: { board: Board; onChange: (b: Board) => void }) {
  const [cam, setCam] = useState<Camera>({ x: -400, y: -300, zoom: 1 })
  const [size, setSize] = useState({ w: 1200, h: 800 })
  const [tool, setTool] = useState<Tool>('select')
  const [shapeKind, setShapeKind] = useState<ShapeKind>('rect')
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<string | null>(null)
  const [marquee, setMarquee] = useState<{ a: XY; b: XY } | null>(null)
  const [guides, setGuides] = useState<{ vx: number[]; hy: number[] }>({ vx: [], hy: [] })
  const [penPts, setPenPts] = useState<number[] | null>(null)
  const [connectDraft, setConnectDraft] = useState<{ a: XY; b: XY } | null>(null)
  const [embedConfig, setEmbedConfig] = useState<string | null>(null)
  const [present, setPresent] = useState(false)
  const [presentIdx, setPresentIdx] = useState(0)
  const [timerEnd, setTimerEnd] = useState<number | null>(null)
  const [extrasOpen, setExtrasOpen] = useState(false)
  const userId = useRef(uid()).current
  const presentRef = useRef(false); presentRef.current = present
  const frames = board.nodes.filter((n) => n.type === 'frame').sort((a, b) => ((a as { order?: number }).order ?? 0) - ((b as { order?: number }).order ?? 0))
  const [hist, setHist] = useState<{ past: AnyNode[][]; future: AnyNode[][] }>({ past: [], future: [] })

  const wrap = useRef<HTMLDivElement>(null)
  const space = useRef(false)
  const gesture = useRef<Gesture>(null)
  const raf = useRef<number>()
  const fileInput = useRef<HTMLInputElement>(null)
  const boardRef = useRef(board); boardRef.current = board
  const camRef = useRef(cam); camRef.current = cam
  const selRef = useRef(sel); selRef.current = sel
  const onChangeRef = useRef(onChange); onChangeRef.current = onChange
  const collab = useRef<Collab | null>(null)
  const [presence, setPresence] = useState<Presence[]>([])
  const cursorAt = useRef(0)

  // Live multiplayer (only if VITE_COLLAB_URL is set; otherwise solo).
  useEffect(() => {
    const c = connectBoard(board.id, makeMe())
    collab.current = c
    if (c) {
      c.seed(boardRef.current.nodes)
      c.onNodes((nodes) => onChangeRef.current({ ...boardRef.current, nodes }))
      c.onPresence(setPresence)
    }
    return () => { c?.destroy(); collab.current = null; setPresence([]) }
  }, [board.id])

  useEffect(() => {
    const el = wrap.current; if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el); setSize({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [])

  // --- mutation + history ---
  const setNodes = (nodes: AnyNode[]) => { onChangeRef.current({ ...boardRef.current, nodes }); collab.current?.push(nodes) }
  const record = (before: AnyNode[]) => setHist((h) => ({ past: [...h.past.slice(-49), before], future: [] }))
  const commit = (nodes: AnyNode[]) => { record(boardRef.current.nodes); setNodes(nodes) }
  const undo = () => setHist((h) => { if (!h.past.length) return h; const before = h.past[h.past.length - 1]; setNodes(before); return { past: h.past.slice(0, -1), future: [boardRef.current.nodes, ...h.future] } })
  const redo = () => setHist((h) => { if (!h.future.length) return h; const next = h.future[0]; setNodes(next); return { past: [...h.past, boardRef.current.nodes], future: h.future.slice(1) } })

  const nodeById = (id: string) => boardRef.current.nodes.find((n) => n.id === id)
  const updateNodes = (fn: (n: AnyNode) => AnyNode | null) => setNodes(boardRef.current.nodes.map((n) => fn(n) ?? n))

  // --- create tools ---
  const worldAt = (clientX: number, clientY: number): XY => { const r = wrap.current!.getBoundingClientRect(); return toWorld(camRef.current, clientX - r.left, clientY - r.top) }
  const create = (node: AnyNode, edit = false) => { commit([...boardRef.current.nodes, node]); setSel(new Set([node.id])); setTool('select'); if (edit) setEditing(node.id) }

  const startCreate = (w: XY): Gesture | null => {
    const id = uid()
    if (tool === 'sticky') { create({ id, type: 'sticky', x: w.x - 90, y: w.y - 60, w: 180, h: 120, text: '', style: { fill: '--c-amber' } }, true); return null }
    if (tool === 'text') { create({ id, type: 'text', x: w.x, y: w.y - 14, w: 220, h: 40, text: '', style: { fontSize: 20 } }, true); return null }
    if (tool === 'shape') {
      const before = boardRef.current.nodes
      setNodes([...before, { id, type: 'shape', shape: shapeKind, x: w.x, y: w.y, w: 4, h: 4, style: { fill: '--c-surface-card', stroke: '--c-body' } }])
      return { k: 'create', id, start: w, before }
    }
    if (tool === 'frame') {
      const before = boardRef.current.nodes
      setNodes([...before, { id, type: 'frame', title: 'Frame', x: w.x, y: w.y, w: 4, h: 4 }])
      return { k: 'create', id, start: w, before }
    }
    if (tool === 'embed') { create({ id, type: 'embed', x: w.x - 160, y: w.y - 110, w: 320, h: 220, spec: {} as EmbedSpec }); setEmbedConfig(id); return null }
    return null
  }

  // --- pointer ---
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button === 1 || space.current || tool === 'hand') { gesture.current = { k: 'pan', lx: e.clientX, ly: e.clientY }; return }
    if (e.button !== 0) return
    const w = worldAt(e.clientX, e.clientY)
    if (tool === 'sticky' || tool === 'text' || tool === 'shape' || tool === 'frame' || tool === 'embed') { gesture.current = startCreate(w); return }
    if (tool === 'image') { fileInput.current?.click(); setTool('select'); return }
    if (tool === 'comment') { // vote tool
      const on = hitTest(boardRef.current.nodes, w.x, w.y)
      if (on) commit(boardRef.current.nodes.map((n) => n.id === on.id ? { ...n, votes: (n.votes || []).includes(userId) ? n.votes!.filter((v) => v !== userId) : [...(n.votes || []), userId] } : n))
      return
    }
    if (tool === 'pen') { gesture.current = { k: 'ink', pts: [w.x, w.y] }; setPenPts([w.x, w.y]); return }
    if (tool === 'connector') {
      const on = hitTest(boardRef.current.nodes, w.x, w.y)
      const from: Endpoint = on ? { nodeId: on.id, anchor: nearestAnchor(on, w.x, w.y).anchor } : { x: w.x, y: w.y }
      gesture.current = { k: 'connect', from, toEp: { x: w.x, y: w.y }, before: boardRef.current.nodes }
      setConnectDraft({ a: endpointXY(from, boardRef.current.nodes), b: w })
      return
    }
    // select tool
    const hit = hitTest(boardRef.current.nodes, w.x, w.y) || hitConnector(boardRef.current.nodes, w.x, w.y, 6 / camRef.current.zoom)
    if (hit) {
      const cur = new Set(selRef.current)
      if (e.shiftKey) { cur.has(hit.id) ? cur.delete(hit.id) : cur.add(hit.id) } else if (!cur.has(hit.id)) { cur.clear(); cur.add(hit.id) }
      setSel(cur)
      const origin = new Map<string, XY>()
      boardRef.current.nodes.forEach((n) => { if (cur.has(n.id)) origin.set(n.id, { x: n.x, y: n.y }) })
      gesture.current = { k: 'move', start: w, before: boardRef.current.nodes, origin, moved: false }
    } else {
      if (!e.shiftKey) setSel(new Set())
      gesture.current = { k: 'marquee', a: w, add: new Set(e.shiftKey ? selRef.current : []) }
    }
  }

  const startResize = (id: string, handle: Handle, e: React.PointerEvent) => {
    e.stopPropagation(); e.preventDefault()
    const n = nodeById(id); if (!n) return
    gesture.current = { k: 'resize', id, handle, box: bbox(n), start: worldAt(e.clientX, e.clientY), before: boardRef.current.nodes, moved: false }
  }
  const startRotate = (id: string, e: React.PointerEvent) => {
    e.stopPropagation(); e.preventDefault()
    const n = nodeById(id); if (!n) return
    gesture.current = { k: 'rotate', id, cx: n.x + n.w / 2, cy: n.y + n.h / 2, before: boardRef.current.nodes, moved: false }
  }

  // global move/up dispatch (reads gesture.current)
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const g = gesture.current; if (!g) return
      if (raf.current) cancelAnimationFrame(raf.current)
      raf.current = requestAnimationFrame(() => {
        const w = worldAt(e.clientX, e.clientY)
        if (g.k === 'pan') { setCam((c) => panBy(c, e.clientX - g.lx, e.clientY - g.ly)); g.lx = e.clientX; g.ly = e.clientY; return }
        if (g.k === 'marquee') { setMarquee({ a: g.a, b: w }); selectInRect(g.a, w, g.add); return }
        if (g.k === 'ink') { g.pts.push(w.x, w.y); setPenPts([...g.pts]); return }
        if (g.k === 'connect') {
          const on = hitTest(boardRef.current.nodes, w.x, w.y)
          g.toEp = on ? { nodeId: on.id, anchor: nearestAnchor(on, w.x, w.y).anchor } : { x: w.x, y: w.y }
          setConnectDraft({ a: endpointXY(g.from, boardRef.current.nodes), b: endpointXY(g.toEp, boardRef.current.nodes) })
          return
        }
        if (g.k === 'create') { const n = nodeById(g.id); if (n) updateNodes((x) => x.id === g.id ? { ...x, w: Math.max(4, w.x - g.start.x), h: Math.max(4, w.y - g.start.y) } : x); return }
        if (g.k === 'move') {
          let dx = w.x - g.start.x, dy = w.y - g.start.y
          const selNodes = boardRef.current.nodes.filter((n) => g.origin.has(n.id))
          const u = unionBBox(selNodes.map((n) => ({ ...bbox(n), x: g.origin.get(n.id)!.x, y: g.origin.get(n.id)!.y })))
          const others = boardRef.current.nodes.filter((n) => !g.origin.has(n.id)).map(bbox)
          const sr = snap({ ...u, x: u.x + dx, y: u.y + dy }, others, 6 / camRef.current.zoom)
          dx += sr.dx; dy += sr.dy; setGuides({ vx: sr.vx, hy: sr.hy })
          setNodes(boardRef.current.nodes.map((n) => g.origin.has(n.id) ? { ...n, x: g.origin.get(n.id)!.x + dx, y: g.origin.get(n.id)!.y + dy } : n))
          g.moved = true
          return
        }
        if (g.k === 'resize') {
          const nb = resize(g.box, g.handle, w.x - g.start.x, w.y - g.start.y, e.shiftKey)
          updateNodes((x) => x.id === g.id ? { ...x, x: nb.x, y: nb.y, w: nb.w, h: nb.h } : x); g.moved = true; return
        }
        if (g.k === 'rotate') { let a = rotateAngle(g.cx, g.cy, w.x, w.y); if (e.shiftKey) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12); updateNodes((x) => x.id === g.id ? { ...x, rot: a } : x); g.moved = true; return }
      })
    }
    const up = () => {
      const g = gesture.current; gesture.current = null; setMarquee(null); setGuides({ vx: [], hy: [] })
      if (!g) return
      if (g.k === 'create') { const n = nodeById(g.id); const small = n && (n.w < 12 || n.h < 12); record(g.before); if (small && n) { const dw = n.type === 'frame' ? 480 : 140, dh = n.type === 'frame' ? 320 : 100; updateNodes((x) => x.id === g.id ? { ...x, w: dw, h: dh } : x) } setSel(new Set([g.id])); setTool('select') }
      else if (g.k === 'ink') {
        setPenPts(null)
        if (g.pts.length >= 6) {
          const xs = g.pts.filter((_, i) => i % 2 === 0), ys = g.pts.filter((_, i) => i % 2 === 1)
          const minX = Math.min(...xs), minY = Math.min(...ys)
          const local: number[] = []; for (let i = 0; i < g.pts.length; i += 2) local.push(g.pts[i] - minX, g.pts[i + 1] - minY)
          const id = uid()
          create({ id, type: 'ink', x: minX, y: minY, w: Math.max(4, Math.max(...xs) - minX), h: Math.max(4, Math.max(...ys) - minY), pts: simplify(local, 1.4), style: { stroke: '--c-ink', strokeWidth: 2 } })
        }
      } else if (g.k === 'connect') {
        setConnectDraft(null)
        create({ id: uid(), type: 'connector', x: 0, y: 0, w: 0, h: 0, from: g.from, to: g.toEp, routing: 'curved', arrow: { end: true }, style: { stroke: '--c-body', strokeWidth: 2 } })
      }
      else if ((g.k === 'move' || g.k === 'resize' || g.k === 'rotate') && g.moved) record(g.before)
    }
    addEventListener('pointermove', move); addEventListener('pointerup', up)
    return () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up) }
  }, [])

  const selectInRect = (a: XY, b: XY, base: Set<string>) => {
    const r = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) }
    const next = new Set(base)
    for (const n of boardRef.current.nodes) if (n.x < r.x + r.w && n.x + n.w > r.x && n.y < r.y + r.h && n.y + n.h > r.y) next.add(n.id)
    setSel(next)
  }

  const onDblClick = (e: React.MouseEvent) => {
    const w = worldAt(e.clientX, e.clientY)
    const hit = hitTest(boardRef.current.nodes, w.x, w.y)
    if (hit?.type === 'embed') { setSel(new Set([hit.id])); setEmbedConfig(hit.id) }
    else if (hit?.type === 'frame') { const t = window.prompt('Frame name', hit.title); if (t != null) commit(boardRef.current.nodes.map((n) => n.id === hit.id && n.type === 'frame' ? { ...n, title: t } : n)) }
    else if (hit && 'text' in hit) { setSel(new Set([hit.id])); setEditing(hit.id) }
    else if (tool === 'select') { create({ id: uid(), type: 'sticky', x: w.x - 90, y: w.y - 60, w: 180, h: 120, text: '', style: { fill: '--c-amber' } }, true) }
  }

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault()
    const r = wrap.current!.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top
    if (e.ctrlKey) setCam((c) => zoomAt(c, sx, sy, Math.exp(-e.deltaY * 0.0015)))
    else setCam((c) => ({ ...c, x: c.x + e.deltaX / c.zoom, y: c.y + e.deltaY / c.zoom }))
  }

  // --- keyboard ---
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (presentRef.current) {
        if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); setPresentIdx((i) => i + 1) }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); setPresentIdx((i) => Math.max(0, i - 1)) }
        else if (e.key === 'Escape') setPresent(false)
        return
      }
      if (e.code === 'Space' && !isField(e.target)) space.current = true
      if (isField(e.target) || editing) return
      const mod = e.ctrlKey || e.metaKey
      const s = selRef.current
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo() }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo() }
      else if (mod && e.key.toLowerCase() === 'c') { clip.current = boardRef.current.nodes.filter((n) => s.has(n.id)) }
      else if (mod && e.key.toLowerCase() === 'v') { paste() }
      else if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); clip.current = boardRef.current.nodes.filter((n) => s.has(n.id)); paste() }
      else if (mod && e.key === ']') { e.preventDefault(); reorder(1) }
      else if (mod && e.key === '[') { e.preventDefault(); reorder(-1) }
      else if (e.key === 'Delete' || e.key === 'Backspace') { if (s.size) { e.preventDefault(); deleteSel() } }
      else if (e.key === 'Tab' && s.size === 1) { e.preventDefault(); mindmapChild([...s][0]) }
      else if (e.key === 'Escape') { setSel(new Set()); setEditing(null); setTool('select') }
      else if (e.key.startsWith('Arrow') && s.size) { e.preventDefault(); const d = e.shiftKey ? 10 : NUDGE; const [dx, dy] = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key] || [0, 0]; commit(boardRef.current.nodes.map((n) => s.has(n.id) ? { ...n, x: n.x + dx, y: n.y + dy } : n)) }
      else if (!mod && e.key.length === 1) { const t = { v: 'select', h: 'hand', s: 'sticky', t: 'text', r: 'shape', i: 'image', p: 'pen', c: 'connector', f: 'frame', e: 'embed' }[e.key.toLowerCase()]; if (t) setTool(t as Tool) }
    }
    const upKey = (e: KeyboardEvent) => { if (e.code === 'Space') space.current = false }
    addEventListener('keydown', onKey); addEventListener('keyup', upKey)
    return () => { removeEventListener('keydown', onKey); removeEventListener('keyup', upKey) }
  }, [editing])

  // Present mode: tween the camera to fit each frame.
  useEffect(() => {
    if (!present || !frames.length) return
    const f = frames[Math.min(presentIdx, frames.length - 1)]
    const target = fitRect(f, size.w, size.h, 0.9)
    const start = camRef.current, t0 = performance.now()
    let id = 0
    const step = (now: number) => { const t = Math.min(1, (now - t0) / 400); const e = t * t * (3 - 2 * t); setCam(lerpCamera(start, target, e)); if (t < 1) id = requestAnimationFrame(step) }
    id = requestAnimationFrame(step)
    return () => cancelAnimationFrame(id)
  }, [present, presentIdx]) // eslint-disable-line react-hooks/exhaustive-deps

  const clip = useRef<AnyNode[]>([])
  const paste = () => {
    if (!clip.current.length) return
    const copies = clip.current.map((n) => ({ ...n, id: uid(), x: n.x + 24, y: n.y + 24 }))
    commit([...boardRef.current.nodes, ...copies]); setSel(new Set(copies.map((c) => c.id)))
  }
  const reorder = (dir: 1 | -1) => {
    const s = selRef.current, list = [...boardRef.current.nodes]
    const picked = list.filter((n) => s.has(n.id)), rest = list.filter((n) => !s.has(n.id))
    commit(dir === 1 ? [...rest, ...picked] : [...picked, ...rest])
  }
  const applyFill = (token: string) => { const s = selRef.current; commit(boardRef.current.nodes.map((n) => s.has(n.id) ? { ...n, style: { ...n.style, fill: token || undefined } } : n)) }
  const deleteNode = (id: string) => commit(boardRef.current.nodes.filter((n) => n.id !== id))
  // Delete selection + any connector attached to a deleted node.
  const deleteSel = () => {
    const s = selRef.current; if (!s.size) return
    const dangling = (ep: Endpoint) => 'nodeId' in ep && s.has(ep.nodeId)
    commit(boardRef.current.nodes.filter((n) => !s.has(n.id) && !(n.type === 'connector' && (dangling(n.from) || dangling(n.to)))))
    setSel(new Set())
  }

  // Mind-map: spawn a child sticky to the right of `parentId` + a bound connector.
  const mindmapChild = (parentId: string) => {
    const p = nodeById(parentId); if (!p) return
    const child: AnyNode = { id: uid(), type: 'sticky', x: p.x + p.w + 80, y: p.y, w: 160, h: 110, text: '', style: { fill: '--c-surface-card' } }
    const link: AnyNode = { id: uid(), type: 'connector', x: 0, y: 0, w: 0, h: 0, from: { nodeId: parentId, anchor: 'right' }, to: { nodeId: child.id, anchor: 'left' }, routing: 'curved', arrow: { end: true }, style: { stroke: '--c-body', strokeWidth: 2 } }
    commit([...boardRef.current.nodes, child, link]); setSel(new Set([child.id])); setEditing(child.id)
  }
  const addTemplate = (make: (o: XY) => AnyNode[]) => { const o = toWorld(camRef.current, size.w / 2, size.h / 2); commit([...boardRef.current.nodes, ...make(o)]); setExtrasOpen(false) }
  // Grid-tidy the selection (or all non-connector nodes).
  const tidy = () => {
    const s = selRef.current
    const pick = boardRef.current.nodes.filter((n) => (s.size ? s.has(n.id) : n.type !== 'connector' && n.type !== 'frame'))
    if (!pick.length) return
    const sorted = [...pick].sort((a, b) => a.y - b.y || a.x - b.x)
    const cols = Math.ceil(Math.sqrt(sorted.length)), gap = 40
    const cw = Math.max(...pick.map((n) => n.w)) + gap, ch = Math.max(...pick.map((n) => n.h)) + gap
    const ox = Math.min(...pick.map((n) => n.x)), oy = Math.min(...pick.map((n) => n.y))
    const pos = new Map(sorted.map((n, i) => [n.id, { x: ox + (i % cols) * cw, y: oy + Math.floor(i / cols) * ch }]))
    commit(boardRef.current.nodes.map((n) => pos.has(n.id) ? { ...n, ...pos.get(n.id)! } : n))
    setExtrasOpen(false)
  }
  const startTimer = () => { const m = window.prompt('Timer minutes', '5'); if (m && +m > 0) setTimerEnd(Date.now() + +m * 60000); setExtrasOpen(false) }
  const toDeck = () => {
    const md = boardToDeckMarkdown(boardRef.current); const id = `board-${boardRef.current.id}`
    upsertDeck({ id, title: boardRef.current.name || 'Board', theme: 'dark-technical', slides: parseDeck(md).slides.length, source: md })
    location.href = `?deck=${id}`
  }

  const onFile = async (file: File) => {
    const src = await uploadImage(file); if (!src) return
    const c = toWorld(cam, size.w / 2, size.h / 2)
    create({ id: uid(), type: 'image', x: c.x - 120, y: c.y - 90, w: 240, h: 180, src })
  }

  const vis = visibleRect(cam, size.w, size.h)
  const shown = board.nodes.filter((n) => bboxIntersects(vis, n) || sel.has(n.id))
  const single = sel.size === 1 ? board.nodes.find((n) => sel.has(n.id)) : undefined
  const editNode = editing ? board.nodes.find((n) => n.id === editing) : undefined

  return (
    <div className={`bc-wrap tool-${tool}`} ref={wrap} onWheel={onWheel} onPointerDown={onPointerDown} onDoubleClick={onDblClick}
      onPointerMove={(e) => { const c = collab.current; if (!c) return; const now = e.timeStamp; if (now - cursorAt.current < 50) return; cursorAt.current = now; const w = worldAt(e.clientX, e.clientY); c.setCursor(w.x, w.y) }}>
      <input ref={fileInput} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = '' }} />
      <svg className="bc-svg" width={size.w} height={size.h}>
        <defs>
          <pattern id="bc-dots" width={28} height={28} patternUnits="userSpaceOnUse" patternTransform={cameraTransform(cam)}>
            <circle cx={1} cy={1} r={1} className="bc-dot" />
          </pattern>
          <marker id="bc-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" className="bc-arrowhead" /></marker>
        </defs>
        <rect width={size.w} height={size.h} fill="url(#bc-dots)" />
        <g transform={cameraTransform(cam)}>
          {/* frames render behind everything (they're containers) */}
          {shown.filter((n) => n.type === 'frame').map((n) => <BoardNode key={n.id} n={n} selected={sel.has(n.id)} editing={false} />)}
          {/* connectors resolve their path live from endpoints, so they auto-reroute */}
          {board.nodes.map((n) => n.type === 'connector' ? (
            <path key={n.id} d={connectorPath(endpointXY(n.from, board.nodes), endpointXY(n.to, board.nodes), n.routing)}
              fill="none" stroke={sel.has(n.id) ? 'var(--c-primary)' : resolveColor(n.style?.stroke, 'var(--c-body)')} strokeWidth={n.style?.strokeWidth ?? 2}
              markerEnd={n.arrow?.end ? 'url(#bc-arrow)' : undefined} markerStart={n.arrow?.start ? 'url(#bc-arrow)' : undefined} className="bc-connector" />
          ) : null)}
          {shown.filter((n) => n.type !== 'connector' && n.type !== 'frame').map((n) => <BoardNode key={n.id} n={n} selected={sel.has(n.id)} editing={editing === n.id} />)}
          {connectDraft && <line x1={connectDraft.a.x} y1={connectDraft.a.y} x2={connectDraft.b.x} y2={connectDraft.b.y} className="bc-connect-draft" markerEnd="url(#bc-arrow)" />}
          {penPts && penPts.length >= 4 && <path d={smoothPath(penPts)} fill="none" stroke="var(--c-ink)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />}
          {guides.vx.map((x, i) => <line key={'v' + i} x1={x} y1={vis.y0} x2={x} y2={vis.y1} className="bc-guide" />)}
          {guides.hy.map((y, i) => <line key={'h' + i} x1={vis.x0} y1={y} x2={vis.x1} y2={y} className="bc-guide" />)}
        </g>
        {/* overlay: handles + marquee in screen space */}
        <g className="bc-overlay">
          {single && !editing && single.type !== 'ink' && single.type !== 'connector' && <Handles n={single} cam={cam} onResize={startResize} onRotate={startRotate} />}
          {marquee && <Marquee a={marquee.a} b={marquee.b} cam={cam} />}
          {presence.map((p) => { const s = toScreen(cam, p.x, p.y); return (
            <g key={p.userId} transform={`translate(${s.x} ${s.y})`} className="bc-cursor">
              <path d="M0 0 L0 15 L4 11 L7 17 L10 16 L7 10 L13 10 Z" fill={p.color} stroke="#fff" strokeWidth={1} />
              <rect x={12} y={10} rx={3} width={p.name.length * 7 + 12} height={16} fill={p.color} />
              <text x={18} y={22} className="bc-cursor-name">{p.name}</text>
            </g>
          ) })}
        </g>
      </svg>

      {editNode && 'text' in editNode && (
        <textarea
          className="bc-editor"
          autoFocus
          style={editorStyle(editNode, cam)}
          defaultValue={editNode.text}
          onBlur={(e) => { commit(board.nodes.map((n) => n.id === editNode.id && 'text' in n ? { ...n, text: e.target.value } : n)); setEditing(null) }}
          onKeyDown={(e) => { if (e.key === 'Escape') (e.target as HTMLTextAreaElement).blur() }}
        />
      )}

      {embedConfig && (() => {
        const node = board.nodes.find((n) => n.id === embedConfig)
        if (!node || node.type !== 'embed') return null
        return (
          <div className="embed-modal-scrim" onMouseDown={() => { if (!(node as { spec: EmbedSpec }).spec?.wbId) deleteNode(embedConfig); setEmbedConfig(null) }}>
            <div className="embed-modal" onMouseDown={(e) => e.stopPropagation()}>
              <p className="embed-modal-title">Chart from a sheet</p>
              <EmbedPicker initial={(node as { spec: EmbedSpec }).spec} onCancel={() => { if (!(node as { spec: EmbedSpec }).spec?.wbId) deleteNode(embedConfig); setEmbedConfig(null) }}
                onPick={(spec) => { commit(board.nodes.map((n) => n.id === embedConfig && n.type === 'embed' ? { ...n, spec } : n)); setEmbedConfig(null) }} />
            </div>
          </div>
        )
      })()}

      {!present && (
        <div className="bc-extras">
          <div className="bc-extras-item">
            <button className="bc-extras-btn" onClick={() => setExtrasOpen((o) => !o)}>Templates ▾</button>
            {extrasOpen && <div className="bc-extras-menu">{TEMPLATES.map((t) => <button key={t.id} onClick={() => addTemplate(t.make)}>{t.name}</button>)}</div>}
          </div>
          <button className="bc-extras-btn" onClick={tidy} title="Tidy layout">Tidy</button>
          <button className="bc-extras-btn" onClick={startTimer} title="Countdown timer">Timer</button>
          <button className="bc-extras-btn" onClick={toDeck} title="Convert frames to a slide deck">To deck</button>
        </div>
      )}
      {timerEnd && <TimerBadge end={timerEnd} onClose={() => setTimerEnd(null)} />}
      {!present && (
        <Toolbar tool={tool} setTool={setTool} shapeKind={shapeKind} setShapeKind={setShapeKind}
          onUndo={undo} onRedo={redo} canUndo={hist.past.length > 0} canRedo={hist.future.length > 0}
          selCount={sel.size} onFill={applyFill} onDelete={deleteSel} />
      )}
      {!present && frames.length > 0 && <button className="bc-present-btn" onClick={() => { setPresentIdx(0); setPresent(true) }}>▷ Present</button>}
      {present && (
        <div className="bc-present-bar">
          <button onClick={() => setPresentIdx((i) => Math.max(0, i - 1))} disabled={presentIdx === 0}>←</button>
          <span>{Math.min(presentIdx, frames.length - 1) + 1} / {frames.length}</span>
          <button onClick={() => setPresentIdx((i) => Math.min(frames.length - 1, i + 1))} disabled={presentIdx >= frames.length - 1}>→</button>
          <button className="bc-present-exit" onClick={() => setPresent(false)}>Exit</button>
        </div>
      )}
      <div className="bc-zoom">{Math.round(cam.zoom * 100)}%</div>
    </div>
  )
}

// double-click a node to edit its text
function BoardNode({ n, selected, editing }: { n: AnyNode; selected: boolean; editing: boolean }) {
  const st = n.style || {}
  const fill = resolveColor(st.fill, n.type === 'shape' ? 'none' : 'transparent')
  const stroke = resolveColor(st.stroke, 'var(--c-hairline)')
  const outline = selected ? <rect x={n.x - 1} y={n.y - 1} width={n.w + 2} height={n.h + 2} className="bc-sel-outline" transform={rotT(n)} /> : null
  const text = 'text' in n && n.text && !editing
  const content = (
    <>
      {n.type === 'frame' && <text x={n.x + 4} y={n.y - 7} className="bc-frame-title">{(n as { title: string }).title}</text>}
      {shapeEl(n, fill, stroke)}
      {text && <foreignObject x={n.x} y={n.y} width={n.w} height={n.h} className="bc-fo"><div className="bc-label" style={{ textAlign: st.align || (n.type === 'text' ? 'left' : 'left'), color: resolveColor(st.color, 'var(--c-ink)'), fontSize: (st.fontSize || 15), justifyContent: n.type === 'text' ? 'flex-start' : 'center' }}>{(n as { text: string }).text}</div></foreignObject>}
      {'votes' in n && n.votes && n.votes.length > 0 && <g transform={`translate(${n.x + n.w - 14},${n.y + 8})`}><circle r={9} className="bc-vote-pill" /><text className="bc-vote-num" textAnchor="middle" dy="4">{n.votes.length}</text></g>}
    </>
  )
  return <g transform={rotT(n)} data-node={n.id} style={{ cursor: 'move' }}>{outline}{content}<title>{'text' in n ? n.text : n.type}</title></g>
}

const rotT = (n: AnyNode) => n.rot ? `rotate(${(n.rot * 180) / Math.PI} ${n.x + n.w / 2} ${n.y + n.h / 2})` : undefined

function shapeEl(n: AnyNode, fill: string, stroke: string) {
  const sw = n.style?.strokeWidth ?? 1.5
  const common = { fill, stroke, strokeWidth: sw, strokeDasharray: n.style?.dash === 'dashed' ? '6 4' : n.style?.dash === 'dotted' ? '2 4' : undefined, opacity: n.style?.opacity }
  if (n.type === 'sticky') return <rect x={n.x} y={n.y} width={n.w} height={n.h} rx={4} fill={resolveColor(n.style?.fill, 'var(--c-amber)')} className="bc-sticky" />
  if (n.type === 'image') return <image href={(n as { src: string }).src} x={n.x} y={n.y} width={n.w} height={n.h} preserveAspectRatio="xMidYMid slice" />
  if (n.type === 'ink') return <path d={smoothPath((n as { pts: number[] }).pts)} transform={`translate(${n.x} ${n.y})`} fill="none" stroke={resolveColor(n.style?.stroke, 'var(--c-ink)')} strokeWidth={n.style?.strokeWidth ?? 2} strokeLinecap="round" strokeLinejoin="round" />
  if (n.type === 'text') return null
  if (n.type === 'embed') {
    const spec = (n as { spec: EmbedSpec }).spec
    return (
      <foreignObject x={n.x} y={n.y} width={n.w} height={n.h} className="bc-embed-fo">
        {spec?.wbId
          ? <div className="bc-embed" dangerouslySetInnerHTML={{ __html: renderEmbedSVG(spec) }} />
          : <div className="bc-embed-empty">Double-click to add a chart</div>}
      </foreignObject>
    )
  }
  if (n.type === 'frame') return <rect x={n.x} y={n.y} width={n.w} height={n.h} fill="var(--c-surface-soft)" fillOpacity={0.4} stroke="var(--c-muted)" strokeWidth={1.5} rx={4} />
  if (n.type !== 'shape') return null
  const { x, y, w, h } = n
  switch ((n as { shape: ShapeKind }).shape) {
    case 'ellipse': return <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} {...common} />
    case 'roundrect': return <rect x={x} y={y} width={w} height={h} rx={Math.min(w, h) * 0.14} {...common} />
    case 'diamond': return <path d={`M ${x + w / 2} ${y} L ${x + w} ${y + h / 2} L ${x + w / 2} ${y + h} L ${x} ${y + h / 2} Z`} {...common} />
    case 'triangle': return <path d={`M ${x + w / 2} ${y} L ${x + w} ${y + h} L ${x} ${y + h} Z`} {...common} />
    case 'parallelogram': return <path d={`M ${x + w * 0.2} ${y} L ${x + w} ${y} L ${x + w * 0.8} ${y + h} L ${x} ${y + h} Z`} {...common} />
    case 'hexagon': return <path d={`M ${x + w * 0.25} ${y} L ${x + w * 0.75} ${y} L ${x + w} ${y + h / 2} L ${x + w * 0.75} ${y + h} L ${x + w * 0.25} ${y + h} L ${x} ${y + h / 2} Z`} {...common} />
    case 'cylinder': { const ry = h * 0.12; return <path d={`M ${x} ${y + ry} C ${x} ${y - ry / 2} ${x + w} ${y - ry / 2} ${x + w} ${y + ry} L ${x + w} ${y + h - ry} C ${x + w} ${y + h + ry / 2} ${x} ${y + h + ry / 2} ${x} ${y + h - ry} Z M ${x} ${y + ry} C ${x} ${y + ry * 2.5} ${x + w} ${y + ry * 2.5} ${x + w} ${y + ry}`} {...common} /> }
    default: return <rect x={x} y={y} width={w} height={h} {...common} />
  }
}

function Handles({ n, cam, onResize, onRotate }: { n: AnyNode; cam: Camera; onResize: (id: string, h: Handle, e: React.PointerEvent) => void; onRotate: (id: string, e: React.PointerEvent) => void }) {
  const b = bbox(n)
  const rot = n.rot || 0, cx = n.x + n.w / 2, cy = n.y + n.h / 2
  const pt = (wx: number, wy: number) => { const dx = wx - cx, dy = wy - cy, c = Math.cos(rot), s = Math.sin(rot); return toScreen(cam, cx + dx * c - dy * s, cy + dx * s + dy * c) }
  const cur: Record<Handle, string> = { nw: 'nwse', n: 'ns', ne: 'nesw', e: 'ew', se: 'nwse', s: 'ns', sw: 'nesw', w: 'ew' }
  const topMid = pt(cx, n.y)
  return (
    <g>
      <rect {...screenRect(b, cam, n)} className="bc-sel-box" />
      <line x1={topMid.x} y1={topMid.y} x2={topMid.x} y2={topMid.y - 22} className="bc-rot-stem" />
      <circle cx={topMid.x} cy={topMid.y - 22} r={5} className="bc-handle bc-rot" onPointerDown={(e) => onRotate(n.id, e)} />
      {HANDLES.map((h) => { const p = handlePos(b, h); const s = pt(p.x, p.y); return <rect key={h} x={s.x - 4} y={s.y - 4} width={8} height={8} className="bc-handle" style={{ cursor: `${cur[h]}-resize` }} onPointerDown={(e) => onResize(n.id, h, e)} /> })}
    </g>
  )
}
function screenRect(b: BBox, cam: Camera, n: AnyNode) {
  const tl = toScreen(cam, b.x, b.y)
  return { x: tl.x, y: tl.y, width: b.w * cam.zoom, height: b.h * cam.zoom, transform: n.rot ? `rotate(${(n.rot * 180) / Math.PI} ${toScreen(cam, n.x + n.w / 2, n.y + n.h / 2).x} ${toScreen(cam, n.x + n.w / 2, n.y + n.h / 2).y})` : undefined }
}

function Marquee({ a, b, cam }: { a: XY; b: XY; cam: Camera }) {
  const p1 = toScreen(cam, Math.min(a.x, b.x), Math.min(a.y, b.y))
  return <rect x={p1.x} y={p1.y} width={Math.abs(b.x - a.x) * cam.zoom} height={Math.abs(b.y - a.y) * cam.zoom} className="bc-marquee" />
}

function editorStyle(n: AnyNode & { text?: string }, cam: Camera): React.CSSProperties {
  const s = toScreen(cam, n.x, n.y)
  return { left: s.x, top: s.y, width: n.w * cam.zoom, height: n.h * cam.zoom, fontSize: (n.style?.fontSize || 15) * cam.zoom, textAlign: n.style?.align || 'left' }
}

function TimerBadge({ end, onClose }: { end: number; onClose: () => void }) {
  const [, tick] = useState(0)
  useEffect(() => { const id = setInterval(() => tick((n) => n + 1), 500); return () => clearInterval(id) }, [])
  const left = Math.max(0, Math.round((end - Date.now()) / 1000))
  const mm = String(Math.floor(left / 60)).padStart(2, '0'), ss = String(left % 60).padStart(2, '0')
  return <div className={`bc-timer${left === 0 ? ' done' : ''}`}><span>{mm}:{ss}</span><button onClick={onClose}>×</button></div>
}

async function uploadImage(file: File): Promise<string | null> {
  const dataUrl: string = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(file) })
  try { const r = await fetch('/api/asset', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ dataUrl, name: file.name }) }); const j = await r.json(); return j.path || dataUrl } catch { return dataUrl }
}

// double-click handling attached via delegation on the wrap
Canvas.displayName = 'Canvas'
