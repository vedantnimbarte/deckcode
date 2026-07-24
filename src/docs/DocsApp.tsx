import { useMemo, useState } from 'react'
import { Icon } from '../deck/icons.tsx'
import { DocEditor } from './Editor.tsx'
import { Database } from './Database.tsx'
import { loadDocs, newDoc, removeDoc, patchDoc, docTitle, editedLabel, type DocKind, type DocRecord } from './store.ts'
import { docToDeckMarkdown } from './toDeck.ts'
import { TEMPLATES, type Template } from './templates.ts'
import { ShareButton } from '../shell/ShareButton.tsx'
import { upsertDeck } from '../deck/library.ts'
import { parseDeck } from '../deck/parse.ts'

const glyph = (d: DocRecord) => d.icon || (d.kind === 'db' ? '🗂' : '📄')

// Docs workspace: a nested page-tree rail + the editor/database canvas. Rendered as the Shell's
// `docs` view. Fully separate from the slide deck — decks are unaffected.
export function DocsApp() {
  const [docs, setDocs] = useState<DocRecord[]>(loadDocs)
  const [openId, setOpenId] = useState<string | undefined>(() => new URLSearchParams(location.search).get('doc') || undefined)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const refresh = () => setDocs(loadDocs())

  const open = (id: string | undefined) => {
    setOpenId(id)
    history.pushState({ v: 'docs', doc: id }, '', id ? `?view=docs&doc=${id}` : '?view=docs')
  }
  const create = (parent: string | undefined, kind: DocKind) => {
    const rec = newDoc(parent, kind)
    refresh()
    if (parent) setExpanded((s) => new Set(s).add(parent))
    open(rec.id)
  }
  const createFromTemplate = (tpl: Template) => {
    const rec = newDoc(undefined, 'page')
    patchDoc(rec.id, { title: tpl.title, content: tpl.content })
    refresh()
    open(rec.id)
  }
  const remove = (id: string) => {
    const gone = removeDoc(id)
    refresh()
    if (openId && gone.includes(openId)) open(undefined)
  }
  const toggle = (id: string) => setExpanded((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  const setIcon = (d: DocRecord) => {
    const e = window.prompt('Page icon (emoji)', d.icon || '')
    if (e !== null) { patchDoc(d.id, { icon: e.trim() || undefined }); refresh() }
  }
  // Convert a page into a slide deck: TipTap JSON → markdown, one slide per heading.
  const convertToDeck = (d: DocRecord) => {
    const source = docToDeckMarkdown(d)
    const id = `doc-${d.id}`
    upsertDeck({ id, title: docTitle(d), theme: 'dark-technical', slides: parseDeck(source).slides.length, source })
    patchDoc(d.id, { deckId: id })
    location.href = `?deck=${id}`
  }

  const openDoc = openId ? docs.find((d) => d.id === openId) : undefined
  const roots = useMemo(() => docs.filter((d) => !d.parent), [docs])

  return (
    <div className="docs-workspace">
      <aside className="docs-rail">
        <div className="docs-rail-head">
          <span className="docs-rail-title">Docs</span>
          <div className="docs-rail-actions">
            <button title="New page" onClick={() => create(undefined, 'page')}><Icon name="plus" /></button>
          </div>
        </div>
        <nav className="docs-tree">
          {roots.length === 0 && <p className="docs-empty-hint">No pages yet.</p>}
          {roots.map((d) => (
            <TreeNode key={d.id} doc={d} docs={docs} depth={0} openId={openId} expanded={expanded} onOpen={open} onToggle={toggle} onNewChild={(p) => create(p, 'page')} onDelete={remove} />
          ))}
        </nav>
        <div className="docs-rail-foot">
          <button className="docs-new-db" onClick={() => create(undefined, 'db')}><Icon name="table" /><span>New database</span></button>
        </div>
      </aside>

      <section className="docs-canvas">
        {!openDoc ? (
          <Empty onNewPage={() => create(undefined, 'page')} onNewDb={() => create(undefined, 'db')} onTemplate={createFromTemplate} />
        ) : (
          <>
            <header className="docs-bar">
              <button className="docs-bar-icon" title="Change icon" onClick={() => setIcon(openDoc)}>{glyph(openDoc)}</button>
              <span className="docs-bar-crumb">{docTitle(openDoc)}</span>
              <span className="docs-bar-meta">edited {editedLabel(openDoc.updatedAt)}</span>
              <div className="docs-bar-actions">
                {openDoc.kind === 'page' && (
                  <button title="Add sub-page" onClick={() => create(openDoc.id, 'page')}><Icon name="plus" /><span>Sub-page</span></button>
                )}
                {openDoc.kind === 'page' && (
                  <button title="Convert this page to a slide deck" onClick={() => convertToDeck(openDoc)}><Icon name="layers" /><span>To deck</span></button>
                )}
                <ShareButton kind="doc" id={openDoc.id} className="docs-bar-share" />
                <button className="docs-bar-del" title="Delete" onClick={() => remove(openDoc.id)}><Icon name="trash" /></button>
              </div>
            </header>
            {openDoc.kind === 'db'
              ? <Database key={openDoc.id} doc={openDoc} onChange={refresh} />
              : <DocEditor key={openDoc.id} doc={openDoc} onChange={refresh} />}
          </>
        )}
      </section>
    </div>
  )
}

function TreeNode({
  doc, docs, depth, openId, expanded, onOpen, onToggle, onNewChild, onDelete,
}: {
  doc: DocRecord
  docs: DocRecord[]
  depth: number
  openId?: string
  expanded: Set<string>
  onOpen: (id: string) => void
  onToggle: (id: string) => void
  onNewChild: (parent: string) => void
  onDelete: (id: string) => void
}) {
  const kids = docs.filter((d) => d.parent === doc.id)
  const isOpen = expanded.has(doc.id)
  return (
    <div className="docs-node">
      <div className={`docs-row${openId === doc.id ? ' on' : ''}`} style={{ paddingLeft: 8 + depth * 14 }}>
        <button className={`docs-caret${kids.length ? '' : ' empty'}`} onClick={() => kids.length && onToggle(doc.id)} aria-label={isOpen ? 'Collapse' : 'Expand'}>
          {kids.length ? (isOpen ? '▾' : '▸') : '·'}
        </button>
        <button className="docs-row-main" onClick={() => onOpen(doc.id)}>
          <span className="docs-row-icon">{glyph(doc)}</span>
          <span className="docs-row-label">{docTitle(doc)}</span>
        </button>
        <span className="docs-row-tools">
          {doc.kind === 'page' && <button title="Add sub-page" onClick={() => onNewChild(doc.id)}><Icon name="plus" /></button>}
          <button title="Delete" onClick={() => onDelete(doc.id)}><Icon name="trash" /></button>
        </span>
      </div>
      {isOpen && kids.map((k) => (
        <TreeNode key={k.id} doc={k} docs={docs} depth={depth + 1} openId={openId} expanded={expanded} onOpen={onOpen} onToggle={onToggle} onNewChild={onNewChild} onDelete={onDelete} />
      ))}
    </div>
  )
}

function Empty({ onNewPage, onNewDb, onTemplate }: { onNewPage: () => void; onNewDb: () => void; onTemplate: (t: Template) => void }) {
  return (
    <div className="docs-empty">
      <p className="docs-empty-eyebrow">Docs</p>
      <h1 className="docs-empty-title">A quiet place to write.</h1>
      <p className="docs-empty-sub">Rich pages and databases, kept alongside your decks. Nothing here is shared until you say so.</p>
      <div className="docs-empty-cards">
        <button className="docs-empty-card" onClick={onNewPage}>
          <span className="docs-empty-glyph">📄</span>
          <span className="docs-empty-ct">New page</span>
          <span className="docs-empty-cd">Headings, lists, to-dos, code, tables. Type “/” for anything.</span>
        </button>
        <button className="docs-empty-card" onClick={onNewDb}>
          <span className="docs-empty-glyph">🗂</span>
          <span className="docs-empty-ct">New database</span>
          <span className="docs-empty-cd">Track work as a table or drag it across a board.</span>
        </button>
      </div>
      <p className="docs-tpl-label">Start from a template</p>
      <div className="docs-tpl-row">
        {TEMPLATES.filter((t) => t.id !== 'blank').map((t) => (
          <button key={t.id} className="docs-tpl" onClick={() => onTemplate(t)}><span>{t.icon}</span>{t.name}</button>
        ))}
      </div>
    </div>
  )
}
