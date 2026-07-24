import { useEffect, useMemo, useRef, useState } from 'react'
import { useEditor, EditorContent } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import Image from '@tiptap/extension-image'
import { TableKit } from '@tiptap/extension-table'
import { SlashCommand, useSlash } from './slash.ts'
import Collaboration from '@tiptap/extension-collaboration'
import CollaborationCaret from '@tiptap/extension-collaboration-caret'
import { connectDoc } from './collab.ts'
import { CommentMark } from './commentMark.ts'
import { Mention, useMention } from './mentionNode.tsx'
import { CommentsRail } from './CommentsRail.tsx'
import { docLinks } from './plaintext.ts'
import { queueLinks } from '../shell/sync.ts'
import type { Presence } from '../shell/presence.ts'
import { SheetChart } from './sheetChartNode.tsx'
import { patchDoc, type DocRecord } from './store.ts'

// Reuse the deck editor's asset endpoint so pasting/dropping an image saves it to public/assets.
async function uploadImage(file: File): Promise<string | null> {
  const dataUrl: string = await new Promise((res) => {
    const r = new FileReader()
    r.onload = () => res(String(r.result))
    r.readAsDataURL(file)
  })
  try {
    const r = await fetch('/api/asset', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ dataUrl, name: file.name }) })
    const j = await r.json()
    return j.path || null
  } catch {
    return null
  }
}

// Rich-text page editor. Keyed by doc.id upstream, so it re-inits cleanly per page.
export function DocEditor({ doc, onChange }: { doc: DocRecord; onChange: () => void }) {
  const [title, setTitle] = useState(doc.title)
  const [cover, setCover] = useState(doc.cover)
  const [words, setWords] = useState(0)
  const slash = useSlash()
  const bodyTimer = useRef<ReturnType<typeof setTimeout>>()
  const titleTimer = useRef<ReturnType<typeof setTimeout>>()
  const coverInput = useRef<HTMLInputElement>(null)

  // One connection per open doc. null means collaboration is off, and everything below falls
  // back to exactly the previous single-player behaviour.
  const collab = useMemo(() => connectDoc(doc.id), [doc.id])
  useEffect(() => () => collab?.destroy(), [collab])
  const [peers, setPeers] = useState<Presence[]>([])
  const [railOpen, setRailOpen] = useState(false)
  const [thread, setThread] = useState<string | null>(null)
  const mention = useMention()
  useEffect(() => { collab?.onPresence(setPeers) }, [collab])

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        codeBlock: { HTMLAttributes: { class: 'doc-code' } },
        link: { openOnClick: false, HTMLAttributes: { rel: 'noopener' } },
        // StarterKit v3 bundles undo/redo. Leaving it on alongside Collaboration gives two
        // competing history plugins, and Ctrl-Z starts undoing other people's edits.
        ...(collab ? { undoRedo: false as const } : {}),
      }),
      Placeholder.configure({
        placeholder: ({ node }) => (node.type.name === 'heading' ? 'Heading' : "Type '/' for commands, or just write…"),
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Image,
      TableKit.configure({ table: { resizable: true } }),
      SheetChart,
      SlashCommand,
      CommentMark,
      Mention,
      ...(collab
        ? [
            Collaboration.configure({ document: collab.doc }),
            CollaborationCaret.configure({ provider: collab.provider, user: { name: collab.me.name, color: collab.me.color } }),
          ]
        : []),
    ],
    // Never pass both `content` and Collaboration: Yjs owns the initial state, and seeding
    // through content would duplicate the document on every join. Seeding happens in onCreate.
    ...(collab ? {} : { content: (doc.content as object) || '' }),
    editorProps: {
      attributes: { class: 'doc-prose' },
      handlePaste: (_view, event) => {
        const file = Array.from(event.clipboardData?.files || []).find((f) => f.type.startsWith('image/'))
        if (!file) return false
        uploadImage(file).then((path) => path && editor?.chain().focus().setImage({ src: path }).run())
        return true
      },
      handleDrop: (_view, event) => {
        const file = Array.from((event as DragEvent).dataTransfer?.files || []).find((f) => f.type.startsWith('image/'))
        if (!file) return false
        event.preventDefault()
        uploadImage(file).then((path) => path && editor?.chain().focus().setImage({ src: path }).run())
        return true
      },
    },
    onUpdate: ({ editor }) => {
      clearTimeout(bodyTimer.current)
      const json = editor.getJSON()
      const text = editor.getText().trim()
      setWords(text ? text.split(/\s+/).length : 0)
      bodyTimer.current = setTimeout(() => {
        patchDoc(doc.id, { content: json })
        queueLinks(doc.id, docLinks(json))
      }, 500)
    },
    onCreate: ({ editor }) => {
      const t = editor.getText().trim()
      setWords(t ? t.split(/\s+/).length : 0)
      if (!collab) return
      void collab.whenSynced.then(() => {
        // First client into an empty room seeds from the stored snapshot; afterwards Yjs wins.
        // Seeding here rather than via `content` is what stops the doc duplicating on each join.
        if (collab.doc.getXmlFragment('default').length === 0 && doc.content) {
          editor.commands.setContent(doc.content as object)
        }
      })
    },
  })

  const setCoverImage = async (file: File) => {
    const path = await uploadImage(file)
    if (path) { setCover(path); patchDoc(doc.id, { cover: path }); onChange() }
  }
  const removeCover = () => { setCover(undefined); patchDoc(doc.id, { cover: undefined }); onChange() }

  // Title saves debounced; notify parent so the sidebar tree relabels live.
  const editTitle = (v: string) => {
    setTitle(v)
    clearTimeout(titleTimer.current)
    titleTimer.current = setTimeout(() => {
      patchDoc(doc.id, { title: v })
      onChange()
    }, 400)
  }

  useEffect(() => () => { clearTimeout(bodyTimer.current); clearTimeout(titleTimer.current) }, [])

  return (
    <div className="doc-page">
      <input ref={coverInput} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) setCoverImage(f); e.target.value = '' }} />
      {cover && (
        <div className="doc-cover" style={{ backgroundImage: `url(${cover})` }}>
          <div className="doc-cover-tools">
            <button onClick={() => coverInput.current?.click()}>Change</button>
            <button onClick={removeCover}>Remove</button>
          </div>
        </div>
      )}
      <div className="doc-canvas">
        {!cover && <button className="doc-add-cover" onClick={() => coverInput.current?.click()}>＋ Add cover</button>}
        <input
          className="doc-title-input"
          value={title}
          placeholder="Untitled"
          onChange={(e) => editTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); editor?.commands.focus('start') }
          }}
        />
        {editor && (
          <BubbleMenu editor={editor} className="doc-bubble">
            <button className={editor.isActive('bold') ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); editor.chain().focus().toggleBold().run() }} title="Bold"><b>B</b></button>
            <button className={editor.isActive('italic') ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); editor.chain().focus().toggleItalic().run() }} title="Italic"><i>i</i></button>
            <button className={editor.isActive('strike') ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); editor.chain().focus().toggleStrike().run() }} title="Strikethrough"><s>S</s></button>
            <button className={editor.isActive('code') ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); editor.chain().focus().toggleCode().run() }} title="Code">{'</>'}</button>
            <span className="doc-bubble-sep" />
            <button className={editor.isActive('heading', { level: 1 }) ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); editor.chain().focus().toggleHeading({ level: 1 }).run() }} title="Heading 1">H1</button>
            <button className={editor.isActive('heading', { level: 2 }) ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); editor.chain().focus().toggleHeading({ level: 2 }).run() }} title="Heading 2">H2</button>
            <button
              className={editor.isActive('link') ? 'on' : ''}
              onMouseDown={(e) => {
                e.preventDefault()
                if (editor.isActive('link')) { editor.chain().focus().unsetLink().run(); return }
                const url = window.prompt('Link URL')
                if (url) editor.chain().focus().setLink({ href: url }).run()
              }}
              title="Link"
            >
              link
            </button>
            <button
              onClick={() => {
                // The mark carries only a thread id; the body is written in the rail. That is
                // what keeps a comment write off the Yjs document entirely.
                const id = crypto.randomUUID?.() || String(Math.random()).slice(2)
                editor.chain().focus().setCommentThread(id).run()
                setThread(id)
                setRailOpen(true)
              }}
              title="Comment"
            >
              comment
            </button>
          </BubbleMenu>
        )}
        <EditorContent editor={editor} />
        <p className="doc-wordcount">
          {words} {words === 1 ? 'word' : 'words'}
          {!!peers.length && (
            <span className="doc-peers" title={peers.map((p) => p.name).join(', ')}>
              {peers.slice(0, 4).map((p) => (
                <span key={p.userId} className="doc-peer" style={{ background: p.color }}>
                  {(p.name || '?').slice(0, 1).toUpperCase()}
                </span>
              ))}
              {peers.length > 4 && <span className="doc-peer doc-peer-more">+{peers.length - 4}</span>}
            </span>
          )}
        </p>
      </div>

      {railOpen && (
        <CommentsRail
          docId={doc.id}
          content={editor?.getJSON()}
          activeThread={thread}
          onPickThread={setThread}
          onClose={() => { setRailOpen(false); setThread(null) }}
        />
      )}

      {mention.open && mention.rect && mention.items.length > 0 && (
        <div className="slash-menu" style={{ top: mention.rect.bottom + 6, left: mention.rect.left }} role="listbox">
          {mention.items.map((it, i) => (
            <button
              key={`${it.kind}:${it.id}`}
              role="option"
              aria-selected={i === mention.index}
              className={`slash-item${i === mention.index ? ' on' : ''}`}
              onMouseDown={(e) => { e.preventDefault(); mention.pick(i) }}
            >
              <span className="slash-title">{it.kind === 'doc' ? '↗ ' : '@'}{it.label}</span>
              <span className="slash-hint">{it.hint}</span>
            </button>
          ))}
        </div>
      )}

      {slash.open && slash.rect && slash.items.length > 0 && (
        <div className="slash-menu" style={{ top: slash.rect.bottom + 6, left: slash.rect.left }} role="listbox">
          {slash.items.map((it, i) => (
            <button
              key={it.title}
              role="option"
              aria-selected={i === slash.index}
              className={`slash-item${i === slash.index ? ' on' : ''}`}
              onMouseDown={(e) => { e.preventDefault(); slash.pick(i) }}
            >
              <span className="slash-title">{it.title}</span>
              <span className="slash-hint">{it.hint}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
