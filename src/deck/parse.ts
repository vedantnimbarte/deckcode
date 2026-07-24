// Pure, synchronous deck parsing — no highlighting, no DOM. Testable in node.
// A deck is markdown: optional leading `---` frontmatter, then slides split on a
// bare `---` line. Speaker notes live in a `<!-- notes: ... -->` comment per slide.

export interface Slide {
  /** slide markdown with the notes/layout comments stripped out */
  raw: string
  /** speaker notes (may be empty) */
  notes: string
  /** optional per-slide layout: center | full */
  layout?: string
}

export interface Deck {
  frontmatter: Record<string, string>
  slides: Slide[]
}

const NOTES_RE = /<!--\s*notes:\s*([\s\S]*?)-->/i
const LAYOUT_RE = /<!--\s*layout:\s*([\w-]+)\s*-->/i

export function parseDeck(src: string): Deck {
  src = src.replace(/\r\n/g, '\n')

  // Leading frontmatter block: ---\n ... \n---
  const fm: Record<string, string> = {}
  const fmMatch = src.match(/^---\n([\s\S]*?)\n---\n?/)
  let body = src
  if (fmMatch) {
    body = src.slice(fmMatch[0].length)
    for (const line of fmMatch[1].split('\n')) {
      const kv = line.match(/^([\w-]+):\s*(.*)$/)
      if (kv) fm[kv[1]] = kv[2].trim()
    }
  }

  const slides: Slide[] = body
    .split(/^\s*---\s*$/m)
    .map((chunk) => {
      const notes = chunk.match(NOTES_RE)?.[1].trim() ?? ''
      const layout = chunk.match(LAYOUT_RE)?.[1]
      const raw = chunk.replace(NOTES_RE, '').replace(LAYOUT_RE, '').trim()
      return { raw, notes, layout }
    })
    .filter((s) => s.raw.length > 0)

  return { frontmatter: fm, slides }
}
