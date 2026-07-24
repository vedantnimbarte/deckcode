// Read-only renderer for a ?share= link. Decodes the self-contained payload and shows the doc,
// sheet or dashboard without any store writes or editing affordances.
import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import Image from '@tiptap/extension-image'
import { TableKit } from '@tiptap/extension-table'
import { CommentMark } from '../docs/commentMark.ts'
import { Mention } from '../docs/mentionNode.tsx'
import { addr, cellDisplay, getEngine, numToCol, colToNum, type Workbook } from '../sheets/formula.ts'
import { cfFormat } from '../sheets/condFormat.ts'
import { computePivot } from '../sheets/pivot.ts'
import { renderEmbedSVG } from './embed.ts'
import { readTable } from '../dash/data.ts'
import { TileChart } from '../dash/charts.tsx'
import { docTitle, type DocRecord } from '../docs/store.ts'
import type { Dashboard } from '../dash/store.ts'
import { boardToSVG } from '../boards/render.ts'
import type { Board } from '../boards/types.ts'
import { readShare, type SharePayload } from './share.ts'

export function SharePage() {
  const payload = readShare()
  if (!payload) return <div className="share"><p className="share-bad">This shared link is invalid or has expired.</p></div>
  return (
    <div className="share">
      <header className="share-bar">
        <a className="share-brand" href={location.pathname}><img src="/logo.png" width="22" height="22" alt="" /> DeckCode</a>
        <span className="share-tag">Read-only share</span>
      </header>
      <div className="share-body">{render(payload)}</div>
    </div>
  )
}

function render(p: SharePayload) {
  if (p.k === 'doc') return <ShareDoc doc={p.doc} />
  if (p.k === 'sheet') return <ShareSheet wb={p.wb} />
  if (p.k === 'board') return <ShareBoard board={p.board} embeds={p.embeds} />
  return <ShareDashboard db={p.db} wb={p.wb} />
}

function ShareBoard({ board, embeds }: { board: Board; embeds: Record<string, string> }) {
  return (
    <div className="share-board">
      <h1 className="page-title" style={{ marginBottom: '1rem' }}>{board.name}</h1>
      <div className="share-board-canvas" dangerouslySetInnerHTML={{ __html: boardToSVG(board, embeds) }} />
    </div>
  )
}

function ShareDoc({ doc }: { doc: DocRecord }) {
  const editor = useEditor({
    editable: false,
    content: (doc.content as object) || '',
    // This list is SEPARATE from the editor's. Anything registered there and not here makes a
    // shared doc render as blank paragraphs — so the comment mark and mention node go in both.
    extensions: [StarterKit, TaskList, TaskItem.configure({ nested: true }), Image, TableKit, CommentMark, Mention],
    editorProps: { attributes: { class: 'doc-prose' } },
  })
  return (
    <div className="doc-canvas">
      {doc.cover && <div className="doc-cover" style={{ backgroundImage: `url(${doc.cover})`, borderRadius: 12, marginBottom: '1.4rem' }} />}
      <h1 className="doc-title-input" style={{ borderBottom: '1px solid var(--c-primary)', paddingBottom: '0.5rem', marginBottom: '1.4rem' }}>{docTitle(doc)}</h1>
      <EditorContent editor={editor} />
    </div>
  )
}

function ShareSheet({ wb }: { wb: Workbook }) {
  const sheet = wb.sheets[0]
  const ev = getEngine(wb)
  // Pivot output and conditional formats are derived, not stored, so a shared sheet has to
  // recompute them or it silently loses them — the same trap as an unregistered TipTap node.
  const pivot = new Map<string, string>()
  for (const p of sheet.pivots ?? []) {
    const m = /^([A-Za-z]{1,3})(\d+)$/.exec(p.anchor.trim())
    if (!m) continue
    const ac = colToNum(m[1])
    const ar = Number(m[2]) - 1
    for (const [rel, v] of computePivot(readTable(wb, sheet.id, p.src), p).cells) {
      const mm = /^([A-Za-z]{1,3})(\d+)$/.exec(rel)
      if (mm) pivot.set(addr(ac + colToNum(mm[1]), ar + Number(mm[2]) - 1), v)
    }
  }
  const used = ev.usedRange(sheet.id)
  let maxC = Math.max(0, used.cols - 1)
  let maxR = Math.max(0, used.rows - 1)
  for (const a1 of pivot.keys()) {
    const m = /^([A-Za-z]{1,3})(\d+)$/.exec(a1)
    if (m) { maxC = Math.max(maxC, colToNum(m[1])); maxR = Math.max(maxR, Number(m[2]) - 1) }
  }
  const cols = Array.from({ length: maxC + 1 }, (_, c) => c)
  return (
    <div className="share-sheet">
      <h1 className="page-title" style={{ marginBottom: '1rem' }}>{wb.name}</h1>
      <div className="dtable-wrap">
        <table className="dtable">
          <thead><tr><th></th>{cols.map((c) => <th key={c}>{numToCol(c)}</th>)}</tr></thead>
          <tbody>
            {Array.from({ length: maxR + 1 }, (_, r) => (
              <tr key={r}><th>{r + 1}</th>{cols.map((c) => {
                const a1 = addr(c, r)
                const raw = sheet.cells[a1]?.v ?? ''
                const v = raw === '' && pivot.has(a1) ? pivot.get(a1)! : cellDisplay(ev, sheet, a1)
                const cf = cfFormat(sheet, c, r, v)
                const f = { ...cf, ...sheet.cells[a1]?.f }
                return (
                  <td
                    key={c}
                    className={/^-?[\d.,$%]+$/.test(v) ? 'num' : ''}
                    style={{ background: f.fill, color: f.color, fontWeight: f.b ? 600 : undefined, fontStyle: f.i ? 'italic' : undefined }}
                  >{v}</td>
                )
              })}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {!!sheet.charts?.length && (
        <div className="share-sheet-charts">
          {sheet.charts.map((ch) => (
            <div key={ch.id} className="embed" dangerouslySetInnerHTML={{ __html: renderEmbedSVG(ch.spec, wb) }} />
          ))}
        </div>
      )}
    </div>
  )
}

function ShareDashboard({ db, wb }: { db: Dashboard; wb?: Workbook }) {
  if (!wb) return <p className="share-bad">This dashboard’s data wasn’t included in the link.</p>
  const table = readTable(wb, db.sheetId || wb.sheets[0].id)
  return (
    <div className="dash-grid" style={{ height: 'auto' }}>
      <h1 className="page-title" style={{ gridColumn: '1 / -1' }}>{db.name}</h1>
      {db.tiles.map((tile) => (
        <section key={tile.id} className="tile" style={{ gridColumn: `span ${tile.w}`, gridRow: `span ${tile.h}` }}>
          <header className="tile-head" style={{ cursor: 'default' }}><span className="tile-title">{tile.title || `${tile.measure || 'count'} by ${tile.dim || '…'}`}</span></header>
          <div className="tile-body"><TileChart tile={tile} table={table} filters={{}} onToggle={() => {}} onReplace={() => {}} /></div>
        </section>
      ))}
    </div>
  )
}
