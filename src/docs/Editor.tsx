import { useEffect, useRef, useState } from 'react'
import { useEditor, EditorContent } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import Image from '@tiptap/extension-image'
import { TableKit } from '@tiptap/extension-table'
import { SlashCommand, useSlash } from './slash.ts'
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

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        codeBlock: { HTMLAttributes: { class: 'doc-code' } },
        link: { openOnClick: false, HTMLAttributes: { rel: 'noopener' } },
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
    ],
    content: (doc.content as object) || '',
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
      }, 500)
    },
    onCreate: ({ editor }) => { const t = editor.getText().trim(); setWords(t ? t.split(/\s+/).length : 0) },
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
          </BubbleMenu>
        )}
        <EditorContent editor={editor} />
        <p className="doc-wordcount">{words} {words === 1 ? 'word' : 'words'}</p>
      </div>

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
