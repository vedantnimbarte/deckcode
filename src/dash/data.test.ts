// Run: npx tsx src/dash/data.test.ts
import assert from 'node:assert'
import { readTable, applyFilters, aggregate, aggregateOne, distinct, type Row } from './data.ts'
import type { Workbook } from '../sheets/formula.ts'

// build a workbook from a matrix (row 0 = headers)
function book(matrix: string[][]): Workbook {
  const cells: Record<string, { v: string }> = {}
  matrix.forEach((row, r) => row.forEach((v, c) => { if (v !== '') cells[`${String.fromCharCode(65 + c)}${r + 1}`] = { v } }))
  return { id: 'wb', name: 'wb', updatedAt: 0, sheets: [{ id: 'sh', name: 'Sheet1', rows: 100, cols: 26, cells }] }
}
const DATA = [
  ['Region', 'Rep', 'Sales'],
  ['West', 'Ann', '100'],
  ['West', 'Bob', '50'],
  ['East', 'Cy', '200'],
  ['East', 'Dot', '80'],
]
const t = readTable(book(DATA), 'sh')

// table shape
assert.deepStrictEqual(t.columns, ['Region', 'Rep', 'Sales'])
assert.strictEqual(t.rows.length, 4)
assert.strictEqual(t.rows[0].Sales, 100) // numeric coercion
assert.strictEqual(t.rows[0].Region, 'West')

// aggregate sum by dimension, sorted desc
const byRegion = aggregate(t.rows, 'Region', 'Sales', 'sum')
assert.deepStrictEqual(byRegion, [{ label: 'East', value: 280 }, { label: 'West', value: 150 }])
// count + avg
assert.strictEqual(aggregate(t.rows, 'Region', 'Sales', 'count').find((g) => g.label === 'West')!.value, 2)
assert.strictEqual(aggregate(t.rows, 'Region', 'Sales', 'avg').find((g) => g.label === 'West')!.value, 75)

// KPI over all rows
assert.strictEqual(aggregateOne(t.rows, 'Sales', 'sum'), 430)
assert.strictEqual(aggregateOne(t.rows, 'Sales', 'max'), 200)

// filtering + cross-filter except
const onlyWest = applyFilters(t.rows, { Region: ['West'] })
assert.strictEqual(onlyWest.length, 2)
assert.strictEqual(aggregateOne(onlyWest, 'Sales', 'sum'), 150)
// except: a chart on Region ignores the Region filter (shows all regions)
const crossed = applyFilters(t.rows, { Region: ['West'] }, 'Region')
assert.strictEqual(crossed.length, 4)

// distinct
assert.deepStrictEqual(distinct(t.rows, 'Region'), ['East', 'West'])

// topN fold to Other
const many: Row[] = Array.from({ length: 20 }, (_, i) => ({ k: 'g' + i, v: 20 - i }))
const folded = aggregate(many, 'k', 'v', 'sum', 'desc', 5)
assert.strictEqual(folded.length, 6)
assert.strictEqual(folded[5].label, 'Other')

console.log('data.ts — all assertions passed')
