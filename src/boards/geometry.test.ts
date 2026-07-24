// Run: npx tsx src/boards/geometry.test.ts
import assert from 'node:assert'
import { anchorPoint, resize, snap, simplify, unionBBox, hitTest, endpointXY, type BBox } from './geometry.ts'
import type { AnyNode } from './types.ts'

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`)
const rect = (id: string, x: number, y: number, w = 100, h = 80): AnyNode => ({ id, type: 'shape', shape: 'rect', x, y, w, h })

// anchor points (no rotation)
const n = rect('a', 0, 0, 100, 80)
assert.deepStrictEqual(anchorPoint(n, 'center'), { x: 50, y: 40 })
assert.deepStrictEqual(anchorPoint(n, 'right'), { x: 100, y: 40 })
assert.deepStrictEqual(anchorPoint(n, 'top'), { x: 50, y: 0 })
// anchor with 90° rotation: 'right' rotates to bottom-ish around center
const r = anchorPoint({ ...n, rot: Math.PI / 2 }, 'right')
near(r.x, 50); near(r.y, 90)

// resize: SE grows w/h; NW moves origin
const start: BBox = { x: 10, y: 10, w: 100, h: 80 }
assert.deepStrictEqual(resize(start, 'se', 20, 10), { x: 10, y: 10, w: 120, h: 90 })
assert.deepStrictEqual(resize(start, 'nw', 20, 10), { x: 30, y: 20, w: 80, h: 70 })
// min clamp
assert.strictEqual(resize(start, 'e', -200, 0).w, 8)

// snap: moving left edge near another node's left edge within tol
const s = snap({ x: 103, y: 0, w: 50, h: 50 }, [{ x: 100, y: 0, w: 50, h: 50 }], 8)
near(s.dx, -3) // pulls left edge to 100
assert.deepStrictEqual(s.vx, [100])

// simplify keeps endpoints, drops collinear midpoints
assert.deepStrictEqual(simplify([0, 0, 5, 0, 10, 0], 1), [0, 0, 10, 0])
assert.strictEqual(simplify([0, 0, 5, 9, 10, 0], 1).length, 6) // spike kept

// unionBBox + hitTest
assert.deepStrictEqual(unionBBox([rect('a', 0, 0, 10, 10), rect('b', 20, 5, 10, 10)]), { x: 0, y: 0, w: 30, h: 15 })
assert.strictEqual(hitTest([rect('a', 0, 0), rect('b', 0, 0)], 5, 5)!.id, 'b') // topmost

// endpointXY resolves bound + free
assert.deepStrictEqual(endpointXY({ nodeId: 'a', anchor: 'center' }, [rect('a', 0, 0, 100, 80)]), { x: 50, y: 40 })
assert.deepStrictEqual(endpointXY({ x: 7, y: 9 }, []), { x: 7, y: 9 })

console.log('geometry.ts — all assertions passed')
