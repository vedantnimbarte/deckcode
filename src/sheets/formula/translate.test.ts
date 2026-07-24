// Runnable check: `npm test`. No framework — plain assert.
// translateFormula is what makes fill-drag and copy/paste preserve $-pinned references.
import assert from 'node:assert/strict'
import { translateFormula } from './translate.ts'

// relative refs shift, absolute ones do not
assert.equal(translateFormula('=A1+B1', 0, 1), '=A2+B2')
assert.equal(translateFormula('=A1+$B$2', 1, 1), '=B2+$B$2')
assert.equal(translateFormula('=$A$1+B1', 0, 1), '=$A$1+B2')
assert.equal(translateFormula('=A$1+$A1', 1, 1), '=B$1+$A2')

// ranges shift on both sides
assert.equal(translateFormula('=SUM(A1:A10)', 0, 2), '=SUM(A3:A12)')
assert.equal(translateFormula('=SUM($A$1:$A$10)', 0, 2), '=SUM($A$1:$A$10)')

// function names are not references
assert.equal(translateFormula('=SUM(A1)', 1, 0), '=SUM(B1)')
assert.equal(translateFormula('=IF(A1>0,"A1","B2")', 0, 1), '=IF(A2>0,"A1","B2")', 'string literals are untouched')

// sheet names are not column references — a sheet called "AB" must not shift
assert.equal(translateFormula('=Data.A1', 1, 0), '=Data.B1')
assert.equal(translateFormula('=AB.A1', 1, 0), '=AB.B1')
assert.equal(translateFormula("='My Sheet'!A1", 0, 1), "='My Sheet'!A2")

// whole-column references shift by column only
assert.equal(translateFormula('=SUM(A:A)', 1, 5), '=SUM(B:B)')

// out-of-range results become #REF! rather than wrapping to a negative address
assert.equal(translateFormula('=A1', 0, -5), '=#REF!')
assert.equal(translateFormula('=A1', -5, 0), '=#REF!')

// non-formulas and no-ops pass straight through
assert.equal(translateFormula('hello', 3, 3), 'hello')
assert.equal(translateFormula('=A1', 0, 0), '=A1')

// spacing and capitalisation survive
assert.equal(translateFormula('= A1 + B1', 0, 1), '= A2 + B2')

console.log('translate.ts — all assertions passed')
