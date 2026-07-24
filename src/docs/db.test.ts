// Runnable check: `npm test`. No framework — plain assert.
import assert from 'node:assert/strict'
import {
  activeView, applyFilters, applySorts, backRelations, groupRows, migrateDb, relatedRows,
  rollupValue, withLegacyMirror, EMPTY_GROUP,
} from './db.ts'
import type { DbCell, DbData, DbRow } from './store.ts'

// A declaration rather than an arrow: `=> ({…})` immediately followed by a bare `{` block
// trips the parser into reading the block as a continuation of the expression.
function row(id: string, cells: Record<string, DbCell>): DbRow {
  return { id, cells }
}

// ---- migration: legacy blobs upgrade on read, losing nothing --------------------------------------
{
  const legacy: DbData = {
    view: 'board',
    groupBy: 'status',
    columns: [{ id: 'status', name: 'Status', type: 'select', options: ['Todo', 'Done'] }],
    rows: [row('r1', { name: 'A', status: 'Todo' })],
  }
  const m = migrateDb(legacy)
  assert.equal(m.views?.length, 1)
  assert.equal(m.views![0].kind, 'board', 'the legacy view kind carries over')
  assert.equal(m.views![0].groupBy, 'status', 'and so does groupBy')
  assert.equal(m.viewId, 'v1')
  assert.deepEqual(m.rows, legacy.rows, 'rows are byte-identical')
  assert.deepEqual(m.columns, legacy.columns, 'columns are byte-identical')

  // idempotent
  assert.equal(migrateDb(m), m, 'a migrated db is returned unchanged')

  // and a write mirrors back into the legacy fields so an older build still opens it
  const mirrored = withLegacyMirror(m)
  assert.equal(mirrored.view, 'board')
  assert.equal(mirrored.groupBy, 'status')
}

// a dangling viewId falls back rather than throwing
assert.equal(
  activeView({ view: 'table', columns: [], rows: [], views: [{ id: 'a', name: 'T', kind: 'table' }], viewId: 'gone' }).id,
  'a',
)

// ---- filters --------------------------------------------------------------------------------------
const rows: DbRow[] = [
  row('1', { name: 'Alpha', n: 10, status: 'Todo', due: '2026-01-05' }),
  row('2', { name: 'Beta', n: 2, status: 'Done', due: '2026-03-01' }),
  row('3', { name: 'Gamma', n: 30, status: '', due: '' }),
]

assert.deepEqual(applyFilters(rows, [{ colId: 'status', op: 'is', v: 'Todo' }]).map((r) => r.id), ['1'])
assert.deepEqual(applyFilters(rows, [{ colId: 'status', op: 'isnot', v: 'Todo' }]).map((r) => r.id), ['2', '3'])
assert.deepEqual(applyFilters(rows, [{ colId: 'status', op: 'empty' }]).map((r) => r.id), ['3'], 'empty matches a missing value')
assert.deepEqual(applyFilters(rows, [{ colId: 'name', op: 'contains', v: 'a' }]).map((r) => r.id), ['1', '2', '3'])
assert.deepEqual(applyFilters(rows, [{ colId: 'n', op: 'gt', v: 5 }]).map((r) => r.id), ['1', '3'])
assert.deepEqual(applyFilters(rows, [{ colId: 'due', op: 'before', v: '2026-02-01' }]).map((r) => r.id), ['1'])
assert.deepEqual(applyFilters(rows, undefined).length, 3, 'no filters is a pass-through')
// filters AND together
assert.deepEqual(
  applyFilters(rows, [{ colId: 'n', op: 'gt', v: 5 }, { colId: 'status', op: 'is', v: 'Todo' }]).map((r) => r.id),
  ['1'],
)

// ---- sorts ------------------------------------------------------------------------------------------
assert.deepEqual(applySorts(rows, [{ colId: 'n', dir: 'asc' }]).map((r) => r.id), ['2', '1', '3'])
assert.deepEqual(applySorts(rows, [{ colId: 'n', dir: 'desc' }]).map((r) => r.id), ['3', '1', '2'])
assert.deepEqual(applySorts(rows, [{ colId: 'name', dir: 'asc' }]).map((r) => r.id), ['1', '2', '3'])
// blanks sort last in both directions rather than clumping at whichever end
assert.deepEqual(applySorts(rows, [{ colId: 'status', dir: 'asc' }]).map((r) => r.id).at(-1), '3')
assert.deepEqual(applySorts(rows, [{ colId: 'status', dir: 'desc' }]).map((r) => r.id).at(-1), '3')
// a mixed numeric/text column is stable rather than reordering equal keys
const mixed = [row('a', { v: 'x' }), row('b', { v: 'x' }), row('c', { v: 'x' })]
assert.deepEqual(applySorts(mixed, [{ colId: 'v', dir: 'asc' }]).map((r) => r.id), ['a', 'b', 'c'])

// ---- grouping ----------------------------------------------------------------------------------------
{
  const g = groupRows(rows, { id: 'status', name: 'Status', type: 'select', options: ['Todo', 'Done'] })
  assert.deepEqual(g.get('Todo')!.map((r) => r.id), ['1'])
  assert.deepEqual(g.get('Done')!.map((r) => r.id), ['2'])
  assert.deepEqual(g.get(EMPTY_GROUP)!.map((r) => r.id), ['3'], 'ungrouped rows land in the empty lane')
  assert.equal(groupRows(rows, undefined).size, 0)
}

// ---- relations and rollups ----------------------------------------------------------------------------
const target: DbData = {
  view: 'table',
  columns: [{ id: 'amt', name: 'Amount', type: 'number' }],
  rows: [row('t1', { name: 'One', amt: 10 }), row('t2', { name: 'Two', amt: 5 }), row('t3', { name: 'Three' })],
}
const parent = row('p1', { name: 'P', rel: ['t1', 't2', 'missing'] })

assert.deepEqual(relatedRows(parent, 'rel', target).map((r) => r.id), ['t1', 't2'], 'unresolvable ids are dropped')
assert.deepEqual(relatedRows(parent, 'rel', undefined), [], 'a missing target database yields nothing')
assert.deepEqual(relatedRows(row('x', { rel: 'not-an-array' }), 'rel', target), [])

const rel = { id: 'rel', name: 'Items', type: 'relation' as const, relDocId: 'target' }
const rollup = (agg: 'count' | 'sum' | 'avg' | 'min' | 'max' | 'list') =>
  rollupValue({ id: 'ro', name: 'R', type: 'rollup', rollupRel: 'rel', rollupCol: 'amt', rollupAgg: agg }, parent, target)

assert.equal(rollup('count'), '2')
assert.equal(rollup('sum'), '15')
assert.equal(rollup('avg'), '7.5')
assert.equal(rollup('min'), '5')
assert.equal(rollup('max'), '10')
assert.equal(
  rollupValue({ id: 'ro', name: 'R', type: 'rollup', rollupRel: 'rel', rollupCol: 'name', rollupAgg: 'list' }, parent, target),
  'One, Two',
)
// a related row missing the rolled-up value is skipped rather than producing NaN
const withMissing = row('p2', { rel: ['t1', 't3'] })
assert.equal(
  rollupValue({ id: 'ro', name: 'R', type: 'rollup', rollupRel: 'rel', rollupCol: 'amt', rollupAgg: 'sum' }, withMissing, target),
  '10',
)
assert.equal(rollupValue({ id: 'ro', name: 'R', type: 'rollup' }, parent, target), '', 'no relation configured yields blank')
void rel

// ---- computed inverse relation ---------------------------------------------------------------------------
{
  const source: DbData = {
    view: 'table',
    columns: [{ id: 'rel', name: 'Items', type: 'relation', relDocId: 'target-doc' }],
    rows: [row('s1', { rel: ['t1'] }), row('s2', { rel: ['t2'] }), row('s3', { rel: [] })],
  }
  assert.deepEqual(backRelations(source, 'target-doc', 't1').map((r) => r.id), ['s1'])
  assert.deepEqual(backRelations(source, 'other-doc', 't1'), [], 'only relations pointing at this doc count')
  assert.deepEqual(backRelations(undefined, 'target-doc', 't1'), [])
}

console.log('db.ts — all assertions passed')
