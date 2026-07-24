// `npm run export:notes` → notes.md, a printable speaker-notes handout.
import { readFileSync, writeFileSync } from 'node:fs'
import { parseDeck } from '../src/deck/parse.ts'

const deck = parseDeck(readFileSync('deck.md', 'utf8'))
const body = deck.slides
  .map((s, n) => {
    const title = s.raw.match(/^#{1,6}\s+(.+)/m)?.[1]?.replace(/[*_`]/g, '').trim() ?? `Slide ${n + 1}`
    return `## ${n + 1}. ${title}\n\n${s.notes || '_(no notes)_'}\n`
  })
  .join('\n')

writeFileSync('notes.md', `# Speaker notes — ${deck.frontmatter.title ?? 'Deck'}\n\n${body}`)
console.log(`Wrote notes.md (${deck.slides.length} slides)`)
