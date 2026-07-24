// Slash (/) command menu for the docs editor. Built on @tiptap/suggestion (no tippy/portal dep):
// the ProseMirror plugin drives a tiny external store, and the Editor subscribes with useSlash().
import { Extension, type Editor, type Range } from '@tiptap/core'
import Suggestion, { type SuggestionOptions } from '@tiptap/suggestion'
import { useEffect, useReducer } from 'react'
import { askAI } from '../shell/ai.ts'

export type SlashItem = { title: string; hint: string; run: (a: { editor: Editor; range: Range }) => void }

// Insert helpers all delete the typed "/query" first, then apply the block.
const at = (editor: Editor, range: Range) => editor.chain().focus().deleteRange(range)

const ITEMS: SlashItem[] = [
  { title: 'Text', hint: 'Plain paragraph', run: ({ editor, range }) => at(editor, range).setParagraph().run() },
  { title: 'Heading 1', hint: 'Big section title', run: ({ editor, range }) => at(editor, range).setNode('heading', { level: 1 }).run() },
  { title: 'Heading 2', hint: 'Medium heading', run: ({ editor, range }) => at(editor, range).setNode('heading', { level: 2 }).run() },
  { title: 'Heading 3', hint: 'Small heading', run: ({ editor, range }) => at(editor, range).setNode('heading', { level: 3 }).run() },
  { title: 'To-do list', hint: 'Track tasks with checkboxes', run: ({ editor, range }) => at(editor, range).toggleTaskList().run() },
  { title: 'Bulleted list', hint: 'Simple bullet list', run: ({ editor, range }) => at(editor, range).toggleBulletList().run() },
  { title: 'Numbered list', hint: 'Ordered list', run: ({ editor, range }) => at(editor, range).toggleOrderedList().run() },
  { title: 'Quote', hint: 'Capture a quotation', run: ({ editor, range }) => at(editor, range).toggleBlockquote().run() },
  { title: 'Code', hint: 'Code block', run: ({ editor, range }) => at(editor, range).toggleCodeBlock().run() },
  { title: 'Divider', hint: 'Horizontal rule', run: ({ editor, range }) => at(editor, range).setHorizontalRule().run() },
  { title: 'Table', hint: '3×3 table', run: ({ editor, range }) => at(editor, range).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { title: 'Chart from sheet', hint: 'Embed live data from a workbook', run: ({ editor, range }) => at(editor, range).insertContent({ type: 'sheetChart', attrs: { spec: {} } }).run() },
  {
    title: 'Ask AI', hint: 'Summarize, expand or rewrite this page',
    run: async ({ editor, range }) => {
      at(editor, range).run()
      const instr = window.prompt('Ask AI (e.g. “summarize this page”, “continue writing”)')
      if (!instr) return
      editor.chain().focus().insertContent('<p><em>Thinking…</em></p>').run()
      try {
        const out = await askAI(instr, editor.getText())
        editor.chain().focus().insertContent(out.split('\n').filter(Boolean).map((l) => `<p>${l}</p>`).join('')).run()
      } catch (e) {
        editor.chain().focus().insertContent(`<p>AI error: ${e instanceof Error ? e.message : 'failed'}</p>`).run()
      }
    },
  },
  {
    title: 'Image',
    hint: 'Embed by URL',
    run: ({ editor, range }) => {
      at(editor, range).run()
      const url = window.prompt('Image URL')
      if (url) editor.chain().focus().setImage({ src: url }).run()
    },
  },
]

const filter = (q: string): SlashItem[] => {
  const s = q.toLowerCase()
  return s ? ITEMS.filter((i) => i.title.toLowerCase().includes(s) || i.hint.toLowerCase().includes(s)) : ITEMS
}

// --- external store bridging the PM plugin to React ---
type PopupState = { open: boolean; items: SlashItem[]; index: number; rect: DOMRect | null; pick: (i: number) => void }
let state: PopupState = { open: false, items: [], index: 0, rect: null, pick: () => {} }
const subs = new Set<() => void>()
const store = {
  get: () => state,
  set: (patch: Partial<PopupState>) => { state = { ...state, ...patch }; subs.forEach((f) => f()) },
  sub: (f: () => void) => { subs.add(f); return () => { subs.delete(f) } },
}

export function useSlash(): PopupState {
  const [, force] = useReducer((n) => n + 1, 0)
  useEffect(() => store.sub(force), [])
  return store.get()
}

const suggestion: Omit<SuggestionOptions<SlashItem>, 'editor'> = {
  char: '/',
  startOfLine: false,
  items: ({ query }) => filter(query),
  command: ({ editor, range, props }) => props.run({ editor, range }),
  render: () => {
    let items: SlashItem[] = []
    let cmd: (item: SlashItem) => void = () => {}
    const sync = (props: { items: SlashItem[]; command: (i: SlashItem) => void; clientRect?: (() => DOMRect | null) | null }, reset: boolean) => {
      items = props.items
      cmd = props.command
      store.set({ open: true, items, ...(reset ? { index: 0 } : {}), rect: props.clientRect?.() ?? null, pick: (i) => items[i] && cmd(items[i]) })
    }
    return {
      onStart: (props) => sync(props, true),
      onUpdate: (props) => sync(props, true),
      onKeyDown: (props) => {
        const s = store.get()
        const n = items.length
        if (props.event.key === 'Escape') { store.set({ open: false }); return true }
        if (!n) return false
        if (props.event.key === 'ArrowUp') { store.set({ index: (s.index + n - 1) % n }); return true }
        if (props.event.key === 'ArrowDown') { store.set({ index: (s.index + 1) % n }); return true }
        if (props.event.key === 'Enter') { cmd(items[s.index]); return true }
        return false
      },
      onExit: () => store.set({ open: false }),
    }
  },
}

export const SlashCommand = Extension.create({
  name: 'slashCommand',
  addProseMirrorPlugins() {
    return [Suggestion({ editor: this.editor, ...suggestion })]
  },
})
