// Runnable check: `npm run test:tooltip`. No framework — plain assert.
import assert from 'node:assert/strict'
import { place, nudge } from './Tooltip.tsx'

const box = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height })

// A 40x40 nav icon at the top-left of a 64px rail.
const trigger = box(12, 100, 40, 40)

// side="right": chip clears the trigger's right edge and centres on it vertically.
assert.deepEqual(place(trigger, 'right'), { top: 120, left: 62 })
// side="left" anchors the chip's right edge, so the anchor sits left of the trigger.
assert.deepEqual(place(trigger, 'left'), { top: 120, left: 2 })
// top/bottom centre horizontally and sit outside the matching edge.
assert.deepEqual(place(trigger, 'top'), { top: 90, left: 32 })
assert.deepEqual(place(trigger, 'bottom'), { top: 150, left: 32 })

// A chip fully inside the viewport must not move — otherwise every tooltip jitters.
assert.deepEqual(nudge(box(62, 108, 90, 26), 1440, 900), { dx: 0, dy: 0 })

// Overhanging right/bottom pulls back by exactly the overhang plus the 8px margin.
assert.deepEqual(nudge(box(1400, 108, 90, 26), 1440, 900), { dx: -58, dy: 0 })
assert.deepEqual(nudge(box(62, 880, 90, 26), 1440, 900), { dx: 0, dy: -14 })
// Overhanging left/top pushes the other way.
assert.deepEqual(nudge(box(-10, 108, 90, 26), 1440, 900), { dx: 18, dy: 0 })
assert.deepEqual(nudge(box(62, 2, 90, 26), 1440, 900), { dx: 0, dy: 6 })

// Applying the nudge must land the chip inside — and a second pass must be a no-op,
// or the layout effect that re-measures after shifting would loop forever.
for (const b of [box(1400, 880, 90, 26), box(-10, 2, 90, 26)]) {
  const { dx, dy } = nudge(b, 1440, 900)
  const moved = box(b.left + dx, b.top + dy, b.width, b.height)
  assert.ok(moved.left >= 8 && moved.top >= 8 && moved.right <= 1432 && moved.bottom <= 892)
  assert.deepEqual(nudge(moved, 1440, 900), { dx: 0, dy: 0 })
}

console.log('Tooltip: placement + viewport clamp ok')
