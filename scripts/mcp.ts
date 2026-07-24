// MCP server exposing deck.md to agents: `npm run mcp` (stdio).
// Point Claude Desktop / any MCP client at this command to build decks agentically.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { readFileSync, writeFileSync } from 'node:fs'

const DECK = 'deck.md'
const read = () => readFileSync(DECK, 'utf8').replace(/\r\n/g, '\n')

function parts() {
  const src = read()
  const fm = src.match(/^---\n[\s\S]*?\n---\n?/)
  const head = fm ? fm[0] : ''
  const body = fm ? src.slice(fm[0].length) : src
  const slides = body.split(/^\s*---\s*$/m).map((s) => s.trim()).filter(Boolean)
  return { head, slides }
}
const save = (head: string, slides: string[]) =>
  writeFileSync(DECK, head + slides.join('\n\n---\n\n') + '\n')

const ok = (text: string) => ({ content: [{ type: 'text' as const, text }] })
const err = (text: string) => ({ content: [{ type: 'text' as const, text }], isError: true })

const server = new McpServer({ name: 'deckcode', version: '1.0.0' })

server.tool('read_deck', 'Read the full deck.md source', {}, async () => ok(read()))

server.tool('list_slides', 'List slide numbers and titles', {}, async () => {
  const { slides } = parts()
  return ok(slides.map((s, n) => `${n + 1}. ${s.match(/^#{1,6}\s+(.+)/m)?.[1] ?? 'Untitled'}`).join('\n') || '(empty)')
})

server.tool('add_slide', 'Append a new slide (markdown)', { markdown: z.string() }, async ({ markdown }) => {
  const { head, slides } = parts()
  slides.push(markdown.trim())
  save(head, slides)
  return ok(`Added slide ${slides.length}.`)
})

server.tool('set_slide', 'Replace slide N (1-based) with markdown', { index: z.number().int(), markdown: z.string() }, async ({ index, markdown }) => {
  const { head, slides } = parts()
  if (index < 1 || index > slides.length) return err(`Slide ${index} out of range (1–${slides.length}).`)
  slides[index - 1] = markdown.trim()
  save(head, slides)
  return ok(`Updated slide ${index}.`)
})

await server.connect(new StdioServerTransport())
