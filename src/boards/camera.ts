// Infinite-canvas camera. `Camera.{x,y}` is the world point at the viewport's top-left; `zoom` is
// world→screen scale. All coordinate math lives here so the rest of the board is camera-agnostic.
export type Camera = { x: number; y: number; zoom: number }
export type Rect = { x0: number; y0: number; x1: number; y1: number }
export type XY = { x: number; y: number }

export const MIN_ZOOM = 0.1
export const MAX_ZOOM = 8
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

// screen (px from viewport top-left) ↔ world
export const toWorld = (c: Camera, sx: number, sy: number): XY => ({ x: c.x + sx / c.zoom, y: c.y + sy / c.zoom })
export const toScreen = (c: Camera, wx: number, wy: number): XY => ({ x: (wx - c.x) * c.zoom, y: (wy - c.y) * c.zoom })

// The SVG camera group transform: matrix(zoom,0,0,zoom, -x*zoom, -y*zoom).
export const cameraTransform = (c: Camera): string => `matrix(${c.zoom},0,0,${c.zoom},${-c.x * c.zoom},${-c.y * c.zoom})`

// Zoom by `factor` while keeping the world point under the cursor (sx,sy) fixed on screen.
export function zoomAt(c: Camera, sx: number, sy: number, factor: number): Camera {
  const zoom = clamp(c.zoom * factor, MIN_ZOOM, MAX_ZOOM)
  const w = toWorld(c, sx, sy) // world point before the zoom
  return { zoom, x: w.x - sx / zoom, y: w.y - sy / zoom } // solve toScreen(new,w) === (sx,sy)
}

export const panBy = (c: Camera, screenDx: number, screenDy: number): Camera => ({ ...c, x: c.x - screenDx / c.zoom, y: c.y - screenDy / c.zoom })

// Visible world rect plus overscan (given in screen px → constant on-screen at any zoom).
export function visibleRect(c: Camera, vw: number, vh: number, overscan = 300): Rect {
  const o = overscan / c.zoom
  return { x0: c.x - o, y0: c.y - o, x1: c.x + vw / c.zoom + o, y1: c.y + vh / c.zoom + o }
}
export const bboxIntersects = (r: Rect, n: { x: number; y: number; w: number; h: number }): boolean =>
  n.x < r.x1 && n.x + n.w > r.x0 && n.y < r.y1 && n.y + n.h > r.y0

// Camera that fits a world bbox into the viewport with a margin (present mode / zoom-to-fit).
export function fitRect(box: { x: number; y: number; w: number; h: number }, vw: number, vh: number, margin = 0.9): Camera {
  const zoom = clamp(Math.min(vw / box.w, vh / box.h) * margin, MIN_ZOOM, MAX_ZOOM)
  return { zoom, x: box.x + box.w / 2 - vw / zoom / 2, y: box.y + box.h / 2 - vh / zoom / 2 }
}

export const lerpCamera = (a: Camera, b: Camera, t: number): Camera => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, zoom: a.zoom + (b.zoom - a.zoom) * t })
