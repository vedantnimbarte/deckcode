// The repo's first Mark. A MARK rather than a node because comments must be able to overlap and
// to span partial words — a node can do neither.
//
// It carries only a thread id. Bodies live in Postgres, which is what makes comments survive Yjs
// merges (a mark is CRDT-merged like any other formatting), makes deleting the marked text
// orphan a thread rather than corrupt it, and keeps comment writes off the Yjs document.

import { Mark, mergeAttributes } from '@tiptap/core'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    comment: {
      setCommentThread: (threadId: string) => ReturnType
      unsetCommentThread: () => ReturnType
    }
  }
}

export const CommentMark = Mark.create({
  name: 'comment',
  // Overlapping comments are the point, so neither exclude nor merge adjacent ranges.
  excludes: '',
  inclusive: false,

  addAttributes() {
    return {
      threadId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-thread'),
        renderHTML: (attrs) => (attrs.threadId ? { 'data-thread': attrs.threadId } : {}),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-thread]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { class: 'doc-comment' }), 0]
  },

  addCommands() {
    return {
      setCommentThread:
        (threadId: string) =>
        ({ commands }) =>
          commands.setMark(this.name, { threadId }),
      unsetCommentThread:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    }
  },
})

/** Thread ids present in a document, so orphaned threads can be told from live ones. */
export function threadsIn(content: unknown): Set<string> {
  const found = new Set<string>()
  const visit = (n: any) => {
    if (!n || typeof n !== 'object') return
    for (const m of n.marks ?? []) if (m?.type === 'comment' && m.attrs?.threadId) found.add(m.attrs.threadId)
    for (const c of n.content ?? []) visit(c)
  }
  visit(content)
  return found
}
