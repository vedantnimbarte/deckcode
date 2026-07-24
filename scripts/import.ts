// `npm run import -- path/to/talk.md` — bring a Marp / Slidev / reveal.js markdown
// deck into DeckCode. They share the `---`-separated + frontmatter format, so this
// normalizes frontmatter (keeps title; maps theme) and writes deck.md.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'

const src = process.argv[2]
if (!src || !existsSync(src)) {
  console.error('usage: npm run import -- path/to/deck.md')
  process.exit(1)
}

let text = readFileSync(src, 'utf8').replace(/\r\n/g, '\n')
const fm = text.match(/^---\n([\s\S]*?)\n---\n?/)
let title = 'Imported deck'
if (fm) {
  title = fm[1].match(/^title:\s*(.+)$/m)?.[1]?.replace(/['"]/g, '').trim() || title
  text = text.slice(fm[0].length) // drop foreign frontmatter (Marp/Slidev-specific keys)
}
// Slidev per-slide frontmatter blocks (--- ... ---) become plain separators; strip Marp directives.
text = text.replace(/^<!--\s*_?class:[^>]*-->\s*$/gim, '').replace(/^\s*---\s*$/gm, '\n---\n')

const out = `---\ntheme: anthropic\ntitle: ${title}\n---\n\n${text.trim()}\n`
writeFileSync('deck.md', out)
console.log(`Imported ${src} → deck.md`)
