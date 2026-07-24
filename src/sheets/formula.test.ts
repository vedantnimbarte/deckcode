// Run: npx tsx src/sheets/formula.test.ts
import assert from 'node:assert'
import { makeEvaluator, formatNum, numToCol, colToNum, type Workbook, type Val } from './formula.ts'

const cell = (v: string) => ({ v })
function wb(cells: Record<string, string>, extra?: Record<string, Record<string, string>>): Workbook {
  const mk = (name: string, c: Record<string, string>) => ({ id: name, name, rows: 100, cols: 26, cells: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, cell(v)])) })
  return { id: 'wb', name: 'wb', updatedAt: 0, sheets: [mk('Sheet1', cells), ...Object.entries(extra || {}).map(([n, c]) => mk(n, c))] }
}
const val = (cells: Record<string, string>, a1: string, extra?: Record<string, Record<string, string>>): Val =>
  makeEvaluator(wb(cells, extra)).value('Sheet1', a1)

// literals
assert.strictEqual(val({ A1: '42' }, 'A1'), 42)
assert.strictEqual(val({ A1: 'hello' }, 'A1'), 'hello')
// arithmetic + precedence
assert.strictEqual(val({ A1: '=2+3*4' }, 'A1'), 14)
assert.strictEqual(val({ A1: '=(2+3)*4' }, 'A1'), 20)
assert.strictEqual(val({ A1: '=2^3^2' }, 'A1'), 512) // right-assoc
assert.strictEqual(val({ A1: '=-5+2' }, 'A1'), -3)
assert.strictEqual(val({ A1: '=50%' }, 'A1'), 0.5)
// refs + ranges
assert.strictEqual(val({ A1: '10', A2: '20', A3: '=A1+A2' }, 'A3'), 30)
assert.strictEqual(val({ A1: '1', A2: '2', A3: '3', B1: '=SUM(A1:A3)' }, 'B1'), 6)
assert.strictEqual(val({ A1: '2', A2: '4', A3: '6', B1: '=AVERAGE(A1:A3)' }, 'B1'), 4)
assert.strictEqual(val({ A1: '5', A2: '9', A3: '1', B1: '=MAX(A1:A3)' }, 'B1'), 9)
// functions
assert.strictEqual(val({ A1: '=IF(1>0,"yes","no")' }, 'A1'), 'yes')
assert.strictEqual(val({ A1: '=IF(1>2,"yes","no")' }, 'A1'), 'no')
assert.strictEqual(val({ A1: '=ROUND(3.14159,2)' }, 'A1'), 3.14)
assert.strictEqual(val({ A1: '=CONCAT("a","b","c")' }, 'A1'), 'abc')
assert.strictEqual(val({ A1: '=LEN("hello")' }, 'A1'), 5)
assert.strictEqual(val({ A1: '=UPPER("hi")' }, 'A1'), 'HI')
// cross-sheet (both . and ! syntaxes)
assert.strictEqual(val({ A1: '=Data.A1*2' }, 'A1', { Data: { A1: '21' } }), 42)
assert.strictEqual(val({ A1: '=Data!A1+8' }, 'A1', { Data: { A1: '34' } }), 42)
assert.strictEqual(val({ A1: '=SUM(Data.A1:A2)' }, 'A1', { Data: { A1: '10', A2: '5' } }), 15)
// errors
assert.deepStrictEqual(val({ A1: '=1/0' }, 'A1'), { e: '#DIV/0!' })
assert.deepStrictEqual(val({ A1: '=NOPE()' }, 'A1'), { e: '#NAME?' })
assert.deepStrictEqual(val({ A1: '=A2', A2: '=A1' }, 'A1'), { e: '#CIRC!' })
// addressing + number format
assert.strictEqual(numToCol(0), 'A'); assert.strictEqual(numToCol(26), 'AA'); assert.strictEqual(colToNum('AA'), 26)
assert.strictEqual(formatNum(1234.5, 'usd'), '$1,234.50')
assert.strictEqual(formatNum(0.25, 'pct'), '25%')
assert.strictEqual(formatNum(1234567, 'comma'), '1,234,567')

// extended functions
assert.strictEqual(val({ A1: '=TRIM("  hi  ")' }, 'A1'), 'hi')
assert.strictEqual(val({ A1: '=MID("abcdef",2,3)' }, 'A1'), 'bcd')
assert.strictEqual(val({ A1: '=SUBSTITUTE("a-b-c","-","+")' }, 'A1'), 'a+b+c')
assert.strictEqual(val({ A1: '=PROPER("hello world")' }, 'A1'), 'Hello World')
assert.strictEqual(val({ A1: '=INT(3.9)' }, 'A1'), 3)
assert.strictEqual(val({ A1: '=ROUNDUP(3.14,1)' }, 'A1'), 3.2)
assert.strictEqual(val({ A1: '=ROUNDDOWN(3.19,1)' }, 'A1'), 3.1)
assert.strictEqual(val({ A1: '=MEDIAN(1,3,2)' }, 'A1'), 2)
assert.strictEqual(val({ A1: '=IFERROR(1/1,"x")' }, 'A1'), 1)
assert.strictEqual(val({ A1: '=YEAR("2026-07-24")' }, 'A1'), 2026)
assert.strictEqual(val({ A1: '=MONTH("2026-07-24")' }, 'A1'), 7)
assert.strictEqual(val({ A1: '=DATE(2026,7,24)' }, 'A1'), '2026-07-24')

console.log('formula.ts — all assertions passed')
