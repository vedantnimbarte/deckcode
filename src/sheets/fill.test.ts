// Runnable check: `npm test`. No framework — plain assert.
import assert from 'node:assert/strict'
import { fillSeries, fillEntries } from './fill.ts'
import { toTSV, parseTSV } from './clipboard.ts'
import type { Sheet } from './types.ts'

// ---- series detection -------------------------------------------------------------------------
assert.deepEqual(fillSeries(['1', '2'], 2), ['3', '4'], 'two numbers set the step')
assert.deepEqual(fillSeries(['2', '4'], 3), ['6', '8', '10'])
assert.deepEqual(fillSeries(['10', '7'], 2), ['4', '1'], 'a negative step works')
assert.deepEqual(fillSeries(['1'], 3), ['1', '1', '1'], 'a lone number repeats, matching Sheets')
assert.deepEqual(fillSeries(['Q1'], 2), ['Q2', 'Q3'], 'a trailing number increments')
assert.deepEqual(fillSeries(['item-09'], 2), ['item-10', 'item-11'], 'zero padding is preserved')
assert.deepEqual(fillSeries(['2026-07-24'], 2), ['2026-07-25', '2026-07-26'], 'dates step by day')
assert.deepEqual(fillSeries(['2026-01-01', '2026-01-08'], 2), ['2026-01-15', '2026-01-22'], 'weekly step')
assert.deepEqual(fillSeries(['a', 'b'], 4), ['a', 'b', 'a', 'b'], 'plain text cycles')
assert.deepEqual(fillSeries([], 3), [])
assert.deepEqual(fillSeries(['1'], 0), [])

// ---- formulas shift, $-pinned parts do not ------------------------------------------------------
const sheet = (cells: Record<string, string>): Sheet => ({
  id: 's', name: 'Sheet1', rows: 100, cols: 26,
  cells: Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, { v }])),
})

{
  const s = sheet({ A1: '1', B1: '2', C1: '=A1+B1' })
  const entries = fillEntries(s, { c0: 2, r0: 0, c1: 2, r1: 0 }, { c0: 2, r0: 0, c1: 2, r1: 2 })
  assert.deepEqual(entries, [['C2', { v: '=A2+B2' }], ['C3', { v: '=A3+B3' }]])
}
{
  const s = sheet({ C1: '=$A$1+B1' })
  const entries = fillEntries(s, { c0: 2, r0: 0, c1: 2, r1: 0 }, { c0: 2, r0: 0, c1: 2, r1: 1 })
  assert.deepEqual(entries, [['C2', { v: '=$A$1+B2' }]], 'the pinned ref stays put')
}
{
  // filling across shifts columns instead of rows
  const s = sheet({ A1: '=A2*2' })
  const entries = fillEntries(s, { c0: 0, r0: 0, c1: 0, r1: 0 }, { c0: 0, r0: 0, c1: 2, r1: 0 })
  assert.deepEqual(entries, [['B1', { v: '=B2*2' }], ['C1', { v: '=C2*2' }]])
}
{
  // a numeric run fills as a series, not as copies
  const s = sheet({ A1: '5', A2: '10' })
  const entries = fillEntries(s, { c0: 0, r0: 0, c1: 0, r1: 1 }, { c0: 0, r0: 0, c1: 0, r1: 3 })
  assert.deepEqual(entries, [['A3', { v: '15' }], ['A4', { v: '20' }]])
}
{
  // dragging back onto itself writes nothing
  const s = sheet({ A1: '1' })
  assert.deepEqual(fillEntries(s, { c0: 0, r0: 0, c1: 0, r1: 0 }, { c0: 0, r0: 0, c1: 0, r1: 0 }), [])
}

// ---- clipboard round-trip -----------------------------------------------------------------------
assert.equal(toTSV([['a', 'b'], ['c', 'd']]), 'a\tb\nc\td')
assert.deepEqual(parseTSV('a\tb\nc\td'), [['a', 'b'], ['c', 'd']])
assert.equal(toTSV([['has\ttab']]), '"has\ttab"', 'fields with tabs are quoted')
assert.deepEqual(parseTSV('"has\ttab"\tx'), [['has\ttab', 'x']])
assert.deepEqual(parseTSV('"multi\nline"\tb'), [['multi\nline', 'b']], 'newlines survive inside quotes')
assert.deepEqual(parseTSV('a\t"say ""hi"""'), [['a', 'say "hi"']], 'doubled quotes unescape')
assert.deepEqual(parseTSV('a\tb\n'), [['a', 'b']], 'a trailing newline adds no phantom row')
assert.deepEqual(parseTSV(toTSV([['x', 'y "z"'], ['1', '2']])), [['x', 'y "z"'], ['1', '2']])

console.log('fill.ts + clipboard.ts — all assertions passed')
