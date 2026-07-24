// Runnable check: `npm test`. No framework — plain assert.
// Covers the recalculation graph, the parse cache, and engine reuse across Workbook objects.
import assert from 'node:assert/strict'
import { Engine, getEngine } from './engine.ts'
import { setCell } from './store.ts'
import type { Workbook } from './types.ts'

const mkWb = (cells: Record<string, string>, id = 'wb'): Workbook => ({
  id,
  name: 'wb',
  updatedAt: 0,
  sheets: [
    {
      id: 'Sheet1',
      name: 'Sheet1',
      rows: 100,
      cols: 26,
      cells: Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, { v }])),
    },
  ],
})

// ---- the graph recomputes exactly what an edit affected -------------------------------------
{
  const wb0 = mkWb({ A1: '1', B1: '=A1+1', C1: '=B1+1', D1: '=100+1' })
  const e = new Engine().sync(wb0)
  assert.equal(e.value('Sheet1', 'C1'), 3)
  assert.equal(e.value('Sheet1', 'D1'), 101)
  const baseline = e.evals // B1, C1, D1

  // setCell is the real store helper — this is also what proves it preserves object identity
  // for untouched cells, which is the assumption the whole identity diff rests on.
  const wb1 = setCell(wb0, 'Sheet1', 'A1', { v: '10' })
  assert.notEqual(wb0, wb1, 'setCell returns a new Workbook')
  assert.equal(wb0.sheets[0].cells.D1, wb1.sheets[0].cells.D1, 'untouched cells keep identity')

  e.sync(wb1)
  assert.equal(e.value('Sheet1', 'C1'), 12, 'the chain recomputed')
  assert.equal(e.evals - baseline, 2, 'only B1 and C1 recompute — D1 does not depend on A1')
}

// ---- an untouched sheet costs nothing --------------------------------------------------------
{
  const wb0 = mkWb({ A1: '1', B1: '=A1+1' })
  const e = new Engine().sync(wb0)
  const baseline = e.evals
  e.sync(wb0) // same object
  assert.equal(e.evals, baseline, 're-syncing an unchanged workbook recomputes nothing')
}

// ---- the parse cache is keyed on the formula string ------------------------------------------
{
  const cells: Record<string, string> = { A1: '2' }
  for (let r = 1; r <= 500; r++) cells[`B${r}`] = '=A1*2'
  const e = new Engine().sync(mkWb(cells))
  assert.equal(e.value('Sheet1', 'B500'), 4)
  assert.equal(e.parses, 1, '500 cells sharing one formula string parse once')
}

// ---- one engine per workbook id, surviving the new-Workbook-per-keystroke pattern -------------
{
  const a = mkWb({ A1: '1' }, 'shared')
  const b = mkWb({ A1: '2' }, 'shared')
  assert.equal(getEngine(a), getEngine(b), 'same workbook id reuses the engine and its cache')
  assert.equal(getEngine(b).value('Sheet1', 'A1'), 2, 'but it sees the latest workbook')
  assert.notEqual(getEngine(mkWb({ A1: '1' }, 'other')), getEngine(a))
}

// ---- circular references are still caught ----------------------------------------------------
{
  const e = new Engine().sync(mkWb({ A1: '=A2', A2: '=A1' }))
  assert.deepEqual(e.value('Sheet1', 'A1'), { e: '#CIRC!' })
}

// ---- spill regions track their source --------------------------------------------------------
{
  const wb0 = mkWb({ A1: '1', A2: '2', C1: '=A1:A2*10' })
  const e = new Engine().sync(wb0)
  assert.equal(e.value('Sheet1', 'C1'), 10)
  assert.equal(e.value('Sheet1', 'C2'), 20)
  assert.ok(e.isSpilled('Sheet1', 'C2'), 'C2 is covered by C1s array')
  assert.ok(!e.isSpilled('Sheet1', 'A1'))

  const wb1 = setCell(wb0, 'Sheet1', 'A2', { v: '5' })
  e.sync(wb1)
  assert.equal(e.value('Sheet1', 'C2'), 50, 'the spilled region followed its source')

  // typing into the region turns the anchor into #SPILL! rather than silently overwriting
  const wb2 = setCell(wb1, 'Sheet1', 'C2', { v: 'mine' })
  e.sync(wb2)
  assert.deepEqual(e.value('Sheet1', 'C1'), { e: '#SPILL!' })
  assert.equal(e.value('Sheet1', 'C2'), 'mine')
}

// ---- usedRange replaces three duplicated Object.keys regex scans -----------------------------
{
  const e = new Engine().sync(mkWb({ A1: 'x', C4: 'y', B2: '' }))
  assert.deepEqual(e.usedRange('Sheet1'), { rows: 4, cols: 3 })
}

console.log('engine.ts — all assertions passed')
