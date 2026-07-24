// Plain text and outbound links from a TipTap document.
//
// The client extracts this, never the server — that is the payoff for storing content as opaque
// jsonb: the Go side never needs a TipTap parser, and the search index is a byproduct of a save
// that was happening anyway rather than a separate reindex job.

type Node = {
  type?: string
  text?: string
  content?: Node[]
  marks?: { type?: string }[]
  attrs?: Record<string, unknown>
}

/** Node types that should read as separate words rather than run together. */
const BREAKS = new Set(['paragraph', 'heading', 'listItem', 'taskItem', 'blockquote', 'codeBlock', 'tableRow'])

function walk(node: Node | undefined, out: string[]) {
  if (!node || typeof node !== 'object') return
  if (typeof node.text === 'string') out.push(node.text)
  // A mention renders as its label; without this the person or page it names is unsearchable.
  if (node.type === 'mention' && typeof node.attrs?.label === 'string') out.push(node.attrs.label)
  for (const child of node.content ?? []) walk(child, out)
  if (node.type && BREAKS.has(node.type)) out.push('\n')
}

/** All the readable text in a doc. Tolerates unknown node types rather than throwing. */
export function docText(content: unknown): string {
  const out: string[] = []
  walk(content as Node, out)
  return out.join(' ').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim()
}

/**
 * Ids of other docs this one points at, from page mentions. Backlinks fall out of mentions for
 * free — there is no second link extractor to keep in step.
 */
export function docLinks(content: unknown): string[] {
  const ids = new Set<string>()
  const visit = (node: Node | undefined) => {
    if (!node || typeof node !== 'object') return
    if (node.type === 'mention' && node.attrs?.kind === 'doc' && typeof node.attrs.id === 'string') {
      ids.add(node.attrs.id)
    }
    for (const child of node.content ?? []) visit(child)
  }
  visit(content as Node)
  return [...ids]
}
