// Runnable check: `npm test`. No framework — plain assert.
import assert from 'node:assert/strict'
import { cfFormat, matches, parseRange, inRect } from './condFormat.ts'
import type { CondFormat } from './types.ts'

// ---- range parsing ------------------------------------------------------------------------------
assert.deepEqual(parseRange('A1'), { c0: 0, r0: 0, c1: 0, r1: 0 })
assert.deepEqual(parseRange('A2:D200'), { c0: 0, r0: 1, c1: 3, r1: 199 })
assert.deepEqual(parseRange('D200:A2'), { c0: 0, r0: 1, c1: 3, r1: 199 }, 'reversed corners normalise')
assert.deepEqual(parseRange('$B$2:$C$3'), { c0: 1, r0: 1, c1: 2, r1: 2 }, '$ is ignored in a rule range')
assert.equal(parseRange('nonsense'), null)
assert.ok(inRect({ c0: 0, r0: 1, c1: 3, r1: 199 }, 2, 5))
assert.ok(!inRect({ c0: 0, r0: 1, c1: 3, r1: 199 }, 2, 0))

// ---- predicates ---------------------------------------------------------------------------------
assert.ok(matches({ op: 'gt', v: '10' }, '11'))
assert.ok(!matches({ op: 'gt', v: '10' }, '10'))
assert.ok(matches({ op: 'gt', v: '10' }, '$1,234.00'), 'currency formatting is stripped before comparing')
assert.ok(matches({ op: 'lt', v: '0' }, '-5'))
assert.ok(matches({ op: 'between', v: '1', v2: '10' }, '1'), 'between is inclusive at the low end')
assert.ok(matches({ op: 'between', v: '1', v2: '10' }, '10'), 'and at the high end')
assert.ok(!matches({ op: 'between', v: '1', v2: '10' }, '11'))
assert.ok(matches({ op: 'between', v: '10', v2: '1' }, '5'), 'reversed bounds still work')
assert.ok(matches({ op: 'contains', v: 'ell' }, 'Hello'))
assert.ok(matches({ op: 'eq', v: 'done' }, 'DONE'), 'text comparison is case-insensitive')
assert.ok(matches({ op: 'empty' }, '   '))
assert.ok(matches({ op: 'notempty' }, 'x'))
assert.ok(!matches({ op: 'gt', v: '10' }, 'abc'), 'non-numeric text never fires a numeric rule')
assert.ok(!matches({ op: 'formula', v: '=TRUE' }, 'x'), 'a formula rule is inert without an evaluator')
assert.ok(matches({ op: 'formula', v: '=TRUE' }, 'x', () => true))

// ---- layering -----------------------------------------------------------------------------------
const rules: CondFormat[] = [
  { id: 'a', range: 'A1:B10', when: { op: 'notempty' }, then: { fill: '#eee', b: true } },
  { id: 'b', range: 'A1:B10', when: { op: 'gt', v: '100' }, then: { fill: '#f00' } },
]

assert.deepEqual(cfFormat({ cf: rules }, 0, 0, '5'), { fill: '#eee', b: true }, 'only the first rule fires')
assert.deepEqual(
  cfFormat({ cf: rules }, 0, 0, '500'),
  { fill: '#f00', b: true },
  'a later rule overrides the earlier fill but leaves its other keys',
)
assert.equal(cfFormat({ cf: rules }, 0, 0, ''), undefined, 'no matching rule contributes nothing')
assert.equal(cfFormat({ cf: rules }, 5, 5, '500'), undefined, 'outside the range, nothing applies')
assert.equal(cfFormat({ cf: undefined }, 0, 0, 'x'), undefined)
assert.equal(cfFormat({ cf: [] }, 0, 0, 'x'), undefined)

// a rule whose range is unparseable is skipped rather than throwing
assert.equal(cfFormat({ cf: [{ id: 'x', range: '???', when: { op: 'notempty' }, then: { b: true } }] }, 0, 0, 'v'), undefined)

console.log('condFormat.ts — all assertions passed')
