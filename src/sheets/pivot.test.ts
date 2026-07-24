// Runnable check: `npm test`. No framework — plain assert.
import assert from 'node:assert/strict'
import { computePivot } from './pivot.ts'
import type { Table } from '../dash/data.ts'
import type { Pivot } from './types.ts'

// region, product, amount
const table: Table = {
  columns: ['region', 'product', 'amount'],
  rows: [
    { region: 'East', product: 'A', amount: 10 },
    { region: 'East', product: 'B', amount: 20 },
    { region: 'West', product: 'A', amount: 5 },
    { region: 'West', product: 'B', amount: 15 },
    { region: 'East', product: 'A', amount: 30 },
    { region: 'North', product: 'B', amount: 7 },
  ],
}

const base: Pivot = { id: 'p', src: 'A1:C7', anchor: 'A1', rows: [], cols: [], vals: [] }

// ---- one row field × one column field × sum -----------------------------------------------------
{
  const r = computePivot(table, { ...base, rows: ['region'], cols: ['product'], vals: [{ field: 'amount', agg: 'sum' }] })
  const get = (a1: string) => r.cells.get(a1)

  assert.equal(get('A1'), 'region', 'row field name heads the lead column')
  assert.equal(get('B1'), 'A')
  assert.equal(get('C1'), 'B')
  assert.equal(get('D1'), 'Total')

  assert.equal(get('A2'), 'East')
  assert.equal(get('B2'), '40', 'East/A is 10 + 30')
  assert.equal(get('C2'), '20')
  assert.equal(get('D2'), '60', 'row total')

  assert.equal(get('A3'), 'West')
  assert.equal(get('B3'), '5')
  assert.equal(get('C3'), '15')

  assert.equal(get('A4'), 'North')
  assert.equal(get('B4'), undefined, 'an absent combination stays blank rather than showing 0')
  assert.equal(get('C4'), '7')

  assert.equal(get('A5'), 'Total', 'grand total row')
  assert.equal(get('B5'), '45', '40 + 5')
  assert.equal(get('C5'), '42', '20 + 15 + 7')
  assert.equal(get('D5'), '87')

  assert.equal(r.w, 4)
  assert.equal(r.h, 5)
}

// ---- count over an empty group yields 0, not a division error -----------------------------------
{
  const r = computePivot(table, { ...base, rows: ['region'], vals: [{ field: '', agg: 'count' }] })
  assert.equal(r.cells.get('B1'), 'Count')
  assert.equal(r.cells.get('B2'), '3', 'East has three rows')
  assert.equal(r.cells.get('B4'), '1')
  assert.ok(!String(r.cells.get('B4')).includes('#'), 'no error value leaks into a count')
}

// ---- avg totals re-aggregate rather than summing the displayed cells -----------------------------
{
  const r = computePivot(table, { ...base, rows: ['region'], vals: [{ field: 'amount', agg: 'avg' }] })
  assert.equal(r.cells.get('B2'), '20', 'East averages (10+20+30)/3')
  assert.equal(r.cells.get('B3'), '10')
  assert.equal(r.cells.get('B4'), '7')
  // the total of an avg column is the average of its values, not their sum
  assert.equal(r.cells.get('B5'), '12.33')
}

// ---- no row fields: a single summary line --------------------------------------------------------
{
  const r = computePivot(table, { ...base, vals: [{ field: 'amount', agg: 'sum' }] })
  assert.equal(r.cells.get('A1'), 'sum of amount')
  assert.equal(r.cells.get('A2'), '87')
}

// ---- multiple value fields get one column each ---------------------------------------------------
{
  const r = computePivot(table, {
    ...base, rows: ['region'],
    vals: [{ field: 'amount', agg: 'sum' }, { field: 'amount', agg: 'max' }],
  })
  assert.equal(r.cells.get('B1'), 'sum of amount')
  assert.equal(r.cells.get('C1'), 'max of amount')
  assert.equal(r.cells.get('B2'), '60')
  assert.equal(r.cells.get('C2'), '30')
}

// ---- an empty source produces headers and nothing else -------------------------------------------
{
  const r = computePivot({ columns: [], rows: [] }, { ...base, rows: ['region'], vals: [{ field: 'amount', agg: 'sum' }] })
  assert.equal(r.cells.get('A1'), 'region')
  assert.equal(r.h, 2, 'header plus the total row')
}

console.log('pivot.ts — all assertions passed')
