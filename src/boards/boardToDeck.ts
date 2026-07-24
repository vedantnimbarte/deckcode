// Board → slide deck markdown. Each frame becomes a slide (its contained nodes → content);
// with no frames, the whole board becomes one slide. Mirrors src/docs/toDeck.ts.
import type { AnyNode, Board, EmbedNode, FrameNode } from './types.ts'

const inside = (f: FrameNode, n: AnyNode) => n !== f && n.x >= f.x - 4 && n.y >= f.y - 4 && n.x + n.w <= f.x + f.w + 4 && n.y + n.h <= f.y + f.h + 4

function nodeToMd(n: AnyNode): string {
  if (n.type === 'embed') return `\`\`\`sheetchart\n${JSON.stringify((n as EmbedNode).spec || {})}\n\`\`\``
  if (n.type === 'image') return `![](${(n as { src: string }).src})`
  if ('text' in n && n.text) return n.type === 'text' ? n.text : `- ${n.text.replace(/\n/g, ' ')}`
  return ''
}

export function boardToDeckMarkdown(board: Board): string {
  const title = board.name.trim() || 'Board'
  const frames = board.nodes.filter((n): n is FrameNode => n.type === 'frame').sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.x - b.x)
  const slides: string[] = []
  if (frames.length) {
    frames.forEach((f, i) => {
      const body = board.nodes.filter((n) => inside(f, n)).sort((a, b) => a.y - b.y).map(nodeToMd).filter(Boolean)
      slides.push([`${i === 0 ? '#' : '##'} ${f.title || 'Frame'}`, ...body].join('\n\n'))
    })
  } else {
    const body = board.nodes.filter((n) => n.type !== 'connector' && n.type !== 'frame').sort((a, b) => a.y - b.y).map(nodeToMd).filter(Boolean)
    slides.push([`# ${title}`, ...body].join('\n\n'))
  }
  return `---\ntheme: dark-technical\ntitle: ${title}\n---\n\n` + slides.join('\n\n---\n\n') + '\n'
}
