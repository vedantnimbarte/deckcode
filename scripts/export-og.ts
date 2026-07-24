// `npm run export:og` → public/og.svg, a 1200×630 social card from the deck's title.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { parseDeck } from '../src/deck/parse.ts'

const deck = parseDeck(readFileSync('deck.md', 'utf8'))
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!))

const title = deck.frontmatter.title || 'DeckCode'
const first = deck.slides[0]?.raw ?? ''
const sub = (first.split('\n').find((l) => l.trim() && !l.startsWith('#')) ?? '')
  .replace(/[*_`>]/g, '').trim().slice(0, 90)
const bg = deck.frontmatter.bg || '#0b0d12'
const fg = deck.frontmatter.fg || '#e7ecf3'
const primary = deck.frontmatter.primary || '#7c9cff'

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="${bg}"/>
  <rect x="80" y="300" width="64" height="6" rx="3" fill="${primary}"/>
  <text x="80" y="270" font-family="Inter,system-ui,sans-serif" font-size="76" font-weight="700" fill="${fg}">${esc(title)}</text>
  <text x="80" y="360" font-family="Inter,system-ui,sans-serif" font-size="34" fill="${fg}" opacity="0.7">${esc(sub)}</text>
  <text x="80" y="560" font-family="ui-monospace,monospace" font-size="24" fill="${primary}">DeckCode · decks as code</text>
</svg>`

mkdirSync('public', { recursive: true })
writeFileSync('public/og.svg', svg)
console.log('Wrote public/og.svg')
