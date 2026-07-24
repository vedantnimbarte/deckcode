// Convert a doc's TipTap JSON into slide markdown, so a page can become a deck. Each top-level
// heading starts a new slide; the first heading is the cover (#), the rest are content (##).
import type { DocRecord } from './store.ts'

type Node = { type?: string; attrs?: Record<string, any>; content?: Node[]; text?: string; marks?: { type: string; attrs?: any }[] }

function inline(nodes: Node[] = []): string {
  return nodes.map((n) => {
    if (n.type === 'mention') {
      // Mentions are INLINE, so block() never sees them. Without this branch the person or page
      // a mention names silently disappears from the generated deck — the same trap as an
      // unregistered node type.
      const label = String(n.attrs?.label ?? '')
      return n.attrs?.kind === 'doc' ? label : `@${label}`
    }
    if (n.type !== 'text') return n.type === 'hardBreak' ? '\n' : ''
    let t = n.text || ''
    for (const m of n.marks || []) {
      if (m.type === 'bold') t = `**${t}**`
      else if (m.type === 'italic') t = `_${t}_`
      else if (m.type === 'code') t = `\`${t}\``
      else if (m.type === 'link') t = `[${t}](${m.attrs?.href || ''})`
      // 'comment' deliberately has no markdown form — the annotated text passes through as-is.
    }
    return t
  }).join('')
}

function block(n: Node): string {
  switch (n.type) {
    case 'heading': return `${'#'.repeat(n.attrs?.level || 1)} ${inline(n.content)}`
    case 'paragraph': return inline(n.content)
    case 'blockquote': return (n.content || []).map(block).join('\n').split('\n').map((l) => `> ${l}`).join('\n')
    case 'bulletList': return (n.content || []).map((li) => `- ${inline(li.content?.[0]?.content)}`).join('\n')
    case 'orderedList': return (n.content || []).map((li, i) => `${i + 1}. ${inline(li.content?.[0]?.content)}`).join('\n')
    case 'taskList': return (n.content || []).map((li) => `- [${li.attrs?.checked ? 'x' : ' '}] ${inline(li.content?.[0]?.content)}`).join('\n')
    case 'codeBlock': return `\`\`\`${n.attrs?.language || ''}\n${(n.content || []).map((c) => c.text || '').join('')}\n\`\`\``
    case 'horizontalRule': return '***'
    case 'image': return `![](${n.attrs?.src || ''})`
    case 'sheetChart': return `\`\`\`sheetchart\n${JSON.stringify(n.attrs?.spec || {})}\n\`\`\``
    default: return n.content ? n.content.map(block).join('\n\n') : ''
  }
}

// Returns { markdown } — deck source with frontmatter and slide breaks before each heading.
export function docToDeckMarkdown(doc: DocRecord): string {
  const root = (doc.content as Node) || { content: [] }
  const nodes = root.content || []
  const title = doc.title.trim() || 'Untitled'
  const slides: string[] = []
  let cur: string[] = []
  let firstHeading = true
  for (const n of nodes) {
    if (n.type === 'heading') {
      if (cur.length) { slides.push(cur.join('\n\n')); cur = [] }
      const level = firstHeading ? 1 : 2
      firstHeading = false
      cur.push(`${'#'.repeat(level)} ${inline(n.content)}`)
    } else {
      const b = block(n)
      if (b.trim()) cur.push(b)
    }
  }
  if (cur.length) slides.push(cur.join('\n\n'))
  if (!slides.length) slides.push(`# ${title}`)
  const fm = `---\ntheme: dark-technical\ntitle: ${title}\n---\n\n`
  return fm + slides.join('\n\n---\n\n') + '\n'
}
