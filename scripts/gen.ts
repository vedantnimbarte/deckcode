// CLI: npm run gen -- "pitch DeckCode to a16z"  → writes deck.md
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { generateDeck } from '../src/ai/generate.ts'

// tiny .env loader — no dotenv dependency
if (existsSync('.env')) {
  for (const line of readFileSync('.env', 'utf8').split('\n')) {
    const m = line.match(/^\s*([\w]+)\s*=\s*(.*)$/)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim()
  }
}

const prompt = process.argv.slice(2).join(' ').trim()
if (!prompt) {
  console.error('usage: npm run gen -- "your deck topic"')
  process.exit(1)
}
if (!process.env.ANTHROPIC_API_KEY) {
  console.error('Set ANTHROPIC_API_KEY in .env (copy .env.example)')
  process.exit(1)
}

const { md, model } = await generateDeck(prompt)
writeFileSync('deck.md', md)
console.log(`Wrote deck.md (${md.length} chars) using ${model}. Refresh the browser to see it.`)
