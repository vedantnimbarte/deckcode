// Runnable check: `npm test`. No framework — plain assert.
import assert from 'node:assert/strict'
import { parseDeck } from './parse.ts'

const src = `---
theme: dark-technical
title: My Talk
---
# Cover
Answers, not dashboards.
<!-- notes: welcome, hold a beat -->
---
## The Problem
\`\`\`ts
const x = broken()
\`\`\`
---
## The End`

const deck = parseDeck(src)

assert.equal(deck.frontmatter.theme, 'dark-technical')
assert.equal(deck.frontmatter.title, 'My Talk')
assert.equal(deck.slides.length, 3, 'three slides')
assert.equal(deck.slides[0].notes, 'welcome, hold a beat')
assert.ok(!deck.slides[0].raw.includes('notes:'), 'notes stripped from body')
assert.ok(deck.slides[1].raw.includes('```ts'), 'code fence preserved')
assert.equal(deck.slides[2].notes, '', 'no notes -> empty string')

// No frontmatter is fine.
const plain = parseDeck('# Only slide')
assert.deepEqual(plain.frontmatter, {})
assert.equal(plain.slides.length, 1)

// layout + notes extracted together, both stripped from raw
const withLayout = parseDeck(`# A
<!-- layout: center -->
<!-- notes: hi -->`)
assert.equal(withLayout.slides[0].layout, 'center')
assert.equal(withLayout.slides[0].notes, 'hi')
assert.ok(!withLayout.slides[0].raw.includes('layout:'), 'layout comment stripped')
assert.equal(parseDeck('# B').slides[0].layout, undefined, 'no layout -> undefined')

console.log('parse.test.ts: all assertions passed')
