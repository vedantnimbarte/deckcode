import { useEffect, useRef, useState } from 'react'
import type { ClipboardEvent, DragEvent } from 'react'
import { parseDeck } from './parse.ts'
import { getRenderer } from './highlight.ts'
import { patchDeck } from './library.ts'
import { EmbedPicker } from '../shell/EmbedPicker.tsx'

const STEP_RE = /\n?[ \t]*<!--\s*step\s*-->[ \t]*\n?/

// Split editor: edit a deck's markdown with a live preview. The bundled deck ('current')
// saves to disk via /api/deck (HMR reloads); library decks save to their localStorage record.
export function Editor({ source, deckId, onClose }: { source: string; deckId: string; onClose: () => void }) {
  const [text, setText] = useState(source)
  const [preview, setPreview] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const wsRef = useRef<WebSocket | null>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const [dragging, setDragging] = useState(false)
  const [imgPrompt, setImgPrompt] = useState('')
  const [showChart, setShowChart] = useState(false)
  const [imgBusy, setImgBusy] = useState(false)
  const [imgErr, setImgErr] = useState('')

  // Live co-editing over the dev WS relay (last-write-wins; open the editor in two windows).
  useEffect(() => {
    if (!import.meta.env.DEV) return
    let ws: WebSocket | null = null
    try {
      ws = new WebSocket(`ws://${location.host}/clicker`)
      ws.onmessage = (e) => { try { const m = JSON.parse(e.data); if (m.kind === 'edit' && typeof m.text === 'string') setText(m.text) } catch { /* ignore */ } }
      wsRef.current = ws
    } catch { /* relay unavailable */ }
    return () => ws?.close()
  }, [])

  const edit = (v: string) => {
    setText(v); setSaved(false)
    if (wsRef.current?.readyState === 1) wsRef.current.send(JSON.stringify({ kind: 'edit', text: v }))
  }

  const insertAtCursor = (snippet: string) => {
    const ta = taRef.current
    const s = ta ? ta.selectionStart : text.length
    edit(text.slice(0, s) + snippet + text.slice(ta ? ta.selectionEnd : text.length))
    requestAnimationFrame(() => { if (ta) { ta.focus(); ta.selectionStart = ta.selectionEnd = s + snippet.length } })
  }

  // Upload a dropped/pasted image → saved to the project → insert markdown.
  const uploadImage = async (file: File) => {
    const dataUrl: string = await new Promise((res, rej) => {
      const r = new FileReader(); r.onload = () => res(r.result as string); r.onerror = rej; r.readAsDataURL(file)
    })
    try {
      const r = await fetch('/api/asset', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ dataUrl, name: file.name }) })
      const d = await r.json()
      if (d.path) insertAtCursor(`\n\n![](${d.path})\n\n`)
    } catch { /* upload failed */ }
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault(); setDragging(false)
    const f = Array.from(e.dataTransfer.files).find((x) => x.type.startsWith('image/'))
    if (f) uploadImage(f)
  }
  const onPaste = (e: ClipboardEvent) => {
    const f = Array.from(e.clipboardData.items).map((it) => it.getAsFile()).find((x) => x && x.type.startsWith('image/'))
    if (f) { e.preventDefault(); uploadImage(f) }
  }
  const genImage = async () => {
    if (!imgPrompt.trim()) return
    setImgBusy(true); setImgErr('')
    try {
      const r = await fetch('/api/image', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: imgPrompt }) })
      const d = await r.json()
      if (d.path) { insertAtCursor(`\n\n![](${d.path})\n\n`); setImgPrompt('') }
      else setImgErr(d.error || 'failed')
    } catch (e) { setImgErr(e instanceof Error ? e.message : String(e)) }
    finally { setImgBusy(false) }
  }

  useEffect(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(async () => {
      const deck = parseDeck(text)
      const render = await getRenderer()
      setPreview(deck.slides.map((s) => s.raw.split(STEP_RE).map((p) => `<div class="step revealed">${render(p)}</div>`).join('')))
    }, 250)
    return () => clearTimeout(timer.current)
  }, [text])

  const save = async () => {
    setSaving(true); setSaved(false)
    try {
      if (deckId !== 'current') {
        // Library deck: persist markdown + refreshed title/slide count to its localStorage record.
        const d = parseDeck(text)
        patchDeck(deckId, { source: text, title: d.frontmatter.title || 'Untitled deck', theme: d.frontmatter.theme || 'dark-technical', slides: d.slides.length })
        setSaved(true)
        return
      }
      const r = await fetch('/api/deck', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ md: text }) })
      if (r.ok) setSaved(true)
    } finally { setSaving(false) }
  }

  return (
    <div className="editor">
      <div className="editor-bar">
        <span className="brand-name">Edit deck</span>
        <span className="editor-hint">{imgErr || 'Live preview · drop/paste images · Save writes deck.md'}</span>
        <input
          className="ed-img-prompt"
          placeholder="AI image prompt…"
          value={imgPrompt}
          onChange={(e) => setImgPrompt(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') genImage() }}
        />
        <button className="ed-img-btn" onClick={genImage} disabled={imgBusy || !imgPrompt.trim()}>{imgBusy ? '…' : 'Generate'}</button>
        <button className="ed-img-btn" onClick={() => setShowChart(true)} title="Embed a live chart from a workbook">Sheet chart</button>
        <button className="ed-save" onClick={save}>{saving ? 'Saving…' : saved ? 'Saved ✓' : 'Save'}</button>
        <button className="ed-close" onClick={onClose}>Close</button>
      </div>
      {showChart && (
        <div className="embed-modal-scrim" onMouseDown={() => setShowChart(false)}>
          <div className="embed-modal" onMouseDown={(e) => e.stopPropagation()}>
            <p className="embed-modal-title">Insert a live chart from a sheet</p>
            <EmbedPicker
              onCancel={() => setShowChart(false)}
              onPick={(spec) => { insertAtCursor(`\n\n\`\`\`sheetchart\n${JSON.stringify(spec)}\n\`\`\`\n\n`); setShowChart(false) }}
            />
          </div>
        </div>
      )}
      <div className="editor-body">
        <textarea
          ref={taRef}
          className={`editor-src${dragging ? ' dropping' : ''}`}
          value={text}
          spellCheck={false}
          onChange={(e) => edit(e.target.value)}
          onPaste={onPaste}
          onDrop={onDrop}
          onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
          onDragLeave={() => setDragging(false)}
          placeholder="Markdown + HTML/CSS. Drop or paste an image to insert it."
        />
        <div className="editor-preview">
          {preview.map((h, n) => (
            <div key={n} className="ed-slide slide" dangerouslySetInnerHTML={{ __html: h }} />
          ))}
        </div>
      </div>
    </div>
  )
}
