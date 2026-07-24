// Run: npx tsx src/boards/camera.test.ts
import assert from 'node:assert'
import { toWorld, toScreen, zoomAt, visibleRect, bboxIntersects, fitRect, type Camera } from './camera.ts'

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`)

// screen↔world round-trip at various cameras
for (const c of [{ x: 0, y: 0, zoom: 1 }, { x: 120, y: -40, zoom: 2 }, { x: -300, y: 50, zoom: 0.5 }] as Camera[]) {
  const w = toWorld(c, 137, 89)
  const s = toScreen(c, w.x, w.y)
  near(s.x, 137); near(s.y, 89)
}

// zoomAt keeps the world point under the cursor fixed on screen
const c0: Camera = { x: 10, y: 20, zoom: 1 }
const before = toWorld(c0, 200, 150)
const c1 = zoomAt(c0, 200, 150, 2)
const s = toScreen(c1, before.x, before.y)
near(s.x, 200); near(s.y, 150)
assert.strictEqual(c1.zoom, 2)

// zoom clamps
assert.strictEqual(zoomAt({ x: 0, y: 0, zoom: 8 }, 0, 0, 4).zoom, 8)
assert.strictEqual(zoomAt({ x: 0, y: 0, zoom: 0.1 }, 0, 0, 0.5).zoom, 0.1)

// culling
const r = visibleRect({ x: 0, y: 0, zoom: 1 }, 800, 600, 0)
assert.ok(bboxIntersects(r, { x: 100, y: 100, w: 50, h: 50 }))
assert.ok(!bboxIntersects(r, { x: 900, y: 100, w: 50, h: 50 }))

// fitRect centers the box
const fit = fitRect({ x: 0, y: 0, w: 400, h: 300 }, 800, 600, 1)
const c = toScreen(fit, 200, 150) // box center → viewport center
near(c.x, 400); near(c.y, 300)

console.log('camera.ts — all assertions passed')
