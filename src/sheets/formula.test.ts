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

// ============================================================================================
// Everything above is the compatibility gate: it passed against the old parse-while-evaluating
// engine and still passes unchanged. Everything below is new capability.
// ============================================================================================

// ---- lookup family (impossible before: ranges had no width) ----
const grid = { A1: 'a', B1: '1', A2: 'b', B2: '2', A3: 'c', B3: '3' }
assert.strictEqual(val({ ...grid, D1: '=VLOOKUP("b",A1:B3,2,FALSE)' }, 'D1'), 2)
assert.strictEqual(val({ ...grid, D1: '=VLOOKUP("c",A1:B3,2,FALSE)' }, 'D1'), 3)
assert.deepStrictEqual(val({ ...grid, D1: '=VLOOKUP("zz",A1:B3,2,FALSE)' }, 'D1'), { e: '#N/A' })
assert.strictEqual(val({ ...grid, D1: '=MATCH("b",A1:A3,0)' }, 'D1'), 2)
assert.strictEqual(val({ ...grid, D1: '=INDEX(A1:B3,3,2)' }, 'D1'), 3)
assert.strictEqual(val({ ...grid, D1: '=XLOOKUP("b",A1:A3,B1:B3)' }, 'D1'), 2)
assert.strictEqual(val({ ...grid, D1: '=HLOOKUP("a",A1:B1,1,FALSE)' }, 'D1'), 'a')
assert.strictEqual(val({ ...grid, D1: '=ROWS(A1:B3)' }, 'D1'), 3)
assert.strictEqual(val({ ...grid, D1: '=COLUMNS(A1:B3)' }, 'D1'), 2)

// ---- conditional aggregation, all sharing one criteria matcher ----
const sales = { A1: 'x', B1: '10', A2: 'y', B2: '20', A3: 'x', B3: '30' }
assert.strictEqual(val({ ...sales, D1: '=SUMIF(A1:A3,"x",B1:B3)' }, 'D1'), 40)
assert.strictEqual(val({ ...sales, D1: '=COUNTIF(A1:A3,"x")' }, 'D1'), 2)
assert.strictEqual(val({ ...sales, D1: '=SUMIFS(B1:B3,A1:A3,"x")' }, 'D1'), 40)
assert.strictEqual(val({ ...sales, D1: '=COUNTIF(B1:B3,">15")' }, 'D1'), 2)
assert.strictEqual(val({ ...sales, D1: '=AVERAGEIF(A1:A3,"x",B1:B3)' }, 'D1'), 20)
assert.strictEqual(val({ ...sales, D1: '=MAXIFS(B1:B3,A1:A3,"x")' }, 'D1'), 30)
assert.strictEqual(val({ ...sales, D1: '=COUNTIF(A1:A3,"x*")' }, 'D1'), 2) // wildcard

// ---- absolute refs and whole-column refs now parse ----
assert.strictEqual(val({ A1: '7', B1: '=$A$1*2' }, 'B1'), 14)
assert.strictEqual(val({ A1: '1', A2: '2', A3: '3', C1: '=SUM(A:A)' }, 'C1'), 6)

// ---- errors propagate through aggregation instead of being silently dropped ----
// The old engine's nums() filtered errors out, so this returned 3 rather than the error.
assert.deepStrictEqual(val({ A1: '=1/0', A2: '1', A3: '2', B1: '=SUM(A1:A3)' }, 'B1'), { e: '#DIV/0!' })

// ---- arguments are lazy: the dead branch is never evaluated ----
assert.strictEqual(val({ A1: '=IF(TRUE,1,1/0)' }, 'A1'), 1)
assert.strictEqual(val({ A1: '=IFERROR(1/0,"fallback")' }, 'A1'), 'fallback')
assert.strictEqual(val({ A1: '=CHOOSE(2,1/0,"picked")' }, 'A1'), 'picked')

// ---- array results spill into the neighbouring cells ----
const spill = (cells: Record<string, string>, at: string) => val(cells, at)
assert.strictEqual(spill({ A1: '1', A2: '2', A3: '3', C1: '=A1:A3*2' }, 'C1'), 2)
assert.strictEqual(spill({ A1: '1', A2: '2', A3: '3', C1: '=A1:A3*2' }, 'C2'), 4)
assert.strictEqual(spill({ A1: '1', A2: '2', A3: '3', C1: '=A1:A3*2' }, 'C3'), 6)
// a blocked region reports #SPILL! rather than overwriting
assert.deepStrictEqual(spill({ A1: '1', A2: '2', C1: '=A1:A2*2', C2: 'busy' }, 'C1'), { e: '#SPILL!' })
// UNIQUE / SORT / SEQUENCE / TRANSPOSE
assert.strictEqual(spill({ A1: 'b', A2: 'a', A3: 'b', C1: '=UNIQUE(A1:A3)' }, 'C2'), 'a')
assert.strictEqual(spill({ A1: '3', A2: '1', A3: '2', C1: '=SORT(A1:A3)' }, 'C1'), 1)
assert.strictEqual(spill({ C1: '=SEQUENCE(3)' }, 'C3'), 3)
assert.strictEqual(spill({ A1: '1', B1: '2', D1: '=TRANSPOSE(A1:B1)' }, 'D2'), 2)
assert.strictEqual(spill({ A1: '1', A2: '5', B1: 'x', B2: 'y', D1: '=FILTER(A1:A2,A1:A2>3)' }, 'D1'), 5)
// elementwise lifting needs no per-function code
assert.strictEqual(spill({ A1: 'ab', A2: 'cd', C1: '=UPPER(A1:A2)' }, 'C2'), 'CD')

// ---- text ----
assert.strictEqual(val({ A1: '=TEXT(1234.5,"#,##0.00")' }, 'A1'), '1,234.50')
assert.strictEqual(val({ A1: '=TEXT(0.25,"0%")' }, 'A1'), '25%')
assert.strictEqual(val({ A1: '=TEXT("2026-07-24","yyyy-mm-dd")' }, 'A1'), '2026-07-24')
assert.strictEqual(val({ A1: '=TEXTJOIN("-",TRUE,"a","b","c")' }, 'A1'), 'a-b-c')
assert.strictEqual(val({ A1: '=REGEXEXTRACT("id-42","\\d+")' }, 'A1'), '42')
assert.strictEqual(val({ A1: '=REGEXMATCH("hello","^h")' }, 'A1'), true)
assert.strictEqual(val({ A1: '=FIND("b","abc")' }, 'A1'), 2)
assert.strictEqual(val({ A1: '=EXACT("a","A")' }, 'A1'), false)
assert.strictEqual(val({ A1: '=REPT("ab",3)' }, 'A1'), 'ababab')

// ---- dates: cells stay ISO strings, arithmetic goes through the serial coercion ----
assert.strictEqual(val({ A1: '2026-07-24', B1: '=DATEDIF(A1,"2026-08-24","D")' }, 'B1'), 31)
assert.strictEqual(val({ A1: '=EOMONTH("2026-02-10",0)' }, 'A1'), '2026-02-28')
assert.strictEqual(val({ A1: '=EDATE("2026-01-31",1)' }, 'A1'), '2026-02-28')
assert.strictEqual(val({ A1: '=NETWORKDAYS("2026-07-20","2026-07-24")' }, 'A1'), 5)
assert.strictEqual(val({ A1: '=WEEKDAY("2026-07-24")' }, 'A1'), 6) // Friday, 1-based from Sunday

// ---- info / logic ----
assert.strictEqual(val({ A1: '=ISERROR(1/0)' }, 'A1'), true)
assert.strictEqual(val({ A1: '=ISNUMBER(1)' }, 'A1'), true)
assert.strictEqual(val({ A1: '=ISBLANK(B9)' }, 'A1'), true)
assert.strictEqual(val({ A1: '=SWITCH("b","a",1,"b",2,99)' }, 'A1'), 2)
assert.strictEqual(val({ A1: '=XOR(TRUE,FALSE)' }, 'A1'), true)

// ---- string concatenation operator ----
assert.strictEqual(val({ A1: 'x', B1: '=A1&"y"' }, 'B1'), 'xy')

// ---- stats ----
assert.strictEqual(val({ A1: '1', A2: '2', A3: '3', A4: '4', B1: '=LARGE(A1:A4,2)' }, 'B1'), 3)
assert.strictEqual(val({ A1: '1', A2: '2', A3: '3', A4: '4', B1: '=PERCENTILE(A1:A4,0.5)' }, 'B1'), 2.5)
assert.strictEqual(val({ A1: '1', A2: '2', B1: '3', B2: '4', C1: '=SUMPRODUCT(A1:A2,B1:B2)' }, 'C1'), 11)

console.log('formula.ts — all assertions passed')
