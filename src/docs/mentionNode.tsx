// One inline node for two kinds of mention: a person and a page. Modelled on sheetChartNode.tsx
// — the repo's existing custom-node pattern — with attributes round-tripped through data
// attributes.
//
// Page mentions are the backlink source, so backlinks come free with mentions rather than
// needing a separate link extractor to keep in step.

import { Node, mergeAttributes } from '@tiptap/core'
import Suggestion, { type SuggestionOptions } from '@tiptap/suggestion'
import { makeSuggestionStore } from './suggestionStore.ts'
import { loadDocs, docTitle } from './store.ts'
import { apiFetch } from '../shell/apiFetch.ts'

export type MentionItem = { kind: 'user' | 'doc'; id: string; label: string; hint?: string }

const mentionPopup = makeSuggestionStore<MentionItem>()
export const useMention = mentionPopup.usePopup

// The people directory is server-side (everyone sharing a team with you); pages come from the
// local doc store. Cached per session — the picker must feel instant.
let people: MentionItem[] | null = null
async function loadPeople(): Promise<MentionItem[]> {
  if (people) return people
  try {
    const rows = await apiFetch<{ id: string; email: string; name: string }[]>('/api/people')
    people = rows.map((p) => ({ kind: 'user' as const, id: p.id, label: p.name || p.email, hint: p.email }))
  } catch {
    people = []
  }
  return people
}

export const Mention = Node.create({
  name: 'mention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: false,

  addAttributes() {
    return {
      kind: { default: 'user', parseHTML: (el) => el.getAttribute('data-kind') || 'user', renderHTML: (a) => ({ 'data-kind': a.kind }) },
      id: { default: '', parseHTML: (el) => el.getAttribute('data-id') || '', renderHTML: (a) => ({ 'data-id': a.id }) },
      label: { default: '', parseHTML: (el) => el.getAttribute('data-label') || '', renderHTML: (a) => ({ 'data-label': a.label }) },
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-mention]' }]
  },

  renderHTML({ HTMLAttributes, node }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, { 'data-mention': '', class: `doc-mention doc-mention-${node.attrs.kind}` }),
      `${node.attrs.kind === 'doc' ? '↗ ' : '@'}${node.attrs.label}`,
    ]
  },

  renderText({ node }) {
    // Without this a mention is invisible to getText(), so it would never reach the search index.
    return `${node.attrs.kind === 'doc' ? '' : '@'}${node.attrs.label}`
  },

  addProseMirrorPlugins() {
    const options: Omit<SuggestionOptions<MentionItem>, 'editor'> = {
      char: '@',
      startOfLine: false,
      items: async ({ query }) => {
        const q = query.toLowerCase()
        const docs: MentionItem[] = loadDocs()
          .slice(0, 200)
          .map((d) => ({ kind: 'doc' as const, id: d.id, label: docTitle(d), hint: 'page' }))
        const all = [...(await loadPeople()), ...docs]
        return (q ? all.filter((i) => i.label.toLowerCase().includes(q) || i.hint?.toLowerCase().includes(q)) : all).slice(0, 8)
      },
      command: ({ editor, range, props }) =>
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertContent([
            { type: 'mention', attrs: { kind: props.kind, id: props.id, label: props.label } },
            { type: 'text', text: ' ' },
          ])
          .run(),
      render: mentionPopup.render,
    }
    return [Suggestion({ editor: this.editor, ...options })]
  },
})
