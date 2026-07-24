import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../deck/icons.tsx'
import { newDeck } from '../deck/Library.tsx'
import { loadDecks } from '../deck/library.ts'
import { newDoc } from '../docs/store.ts'
import { newWorkbook } from '../sheets/store.ts'
import { newDashboard } from '../dash/store.ts'
import { newBoard } from '../boards/store.ts'
import { debouncedSearch } from './search.ts'
import { go, KIND_LABEL, listAll, search, type Item } from './registry.ts'

type Action = { id: string; label: string; icon: Parameters<typeof Icon>[0]['name']; run: () => void }
const ACTIONS: Action[] = [
  { id: 'new-deck', label: 'New deck', icon: 'layers', run: () => newDeck(loadDecks()) },
  { id: 'new-doc', label: 'New doc', icon: 'doc', run: () => { const d = newDoc(undefined, 'page'); go({ href: `?view=docs&doc=${d.id}` }) } },
  { id: 'new-sheet', label: 'New workbook', icon: 'table', run: () => { const w = newWorkbook(); go({ href: `?view=sheets&wb=${w.id}` }) } },
  { id: 'new-dashboard', label: 'New dashboard', icon: 'chart', run: () => { const d = newDashboard(); go({ href: `?view=dashboards&dash=${d.id}` }) } },
  { id: 'new-board', label: 'New board', icon: 'grid', run: () => { const b = newBoard(); go({ href: `?view=boards&board=${b.id}` }) } },
]

// Global Cmd/Ctrl-K launcher over every deck, doc, sheet and dashboard, plus create actions.
export function CommandPalette() {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [i, setI] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen((o) => !o) }
      else if (e.key === 'Escape') setOpen(false)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => { if (open) { setQ(''); setI(0); requestAnimationFrame(() => inputRef.current?.focus()) } }, [open])

  const items = useMemo(() => listAll(), [open])
  // Local title search stays instant, synchronous and offline-capable, and stays FIRST. It is
  // now capped — it used to render every match with no limit.
  const results = useMemo(() => (q.trim() ? search(q, items).slice(0, 60) : items.slice(0, 8)), [q, items])
  // Server results (matches on text inside a document) merge in below, deduped against them.
  const [deep, setDeep] = useState<Item[]>([])
  const runDeep = useMemo(() => debouncedSearch(), [])
  useEffect(() => { runDeep(q, setDeep) }, [q, runDeep])
  const seen = new Set(results.map((r) => `${r.kind}:${r.id}`))
  const extra = deep.filter((d) => !seen.has(`${d.kind}:${d.id}`))
  const actions = useMemo(() => (q.trim() ? ACTIONS.filter((a) => a.label.toLowerCase().includes(q.toLowerCase())) : ACTIONS), [q])
  const rows: ({ type: 'action'; a: Action } | { type: 'item'; it: Item })[] = [
    ...actions.map((a) => ({ type: 'action' as const, a })),
    ...results.map((it) => ({ type: 'item' as const, it })),
    ...extra.map((it) => ({ type: 'item' as const, it })),
  ]
  const clampedI = Math.min(i, Math.max(0, rows.length - 1))

  const run = (n: number) => {
    const row = rows[n]
    if (!row) return
    setOpen(false)
    if (row.type === 'action') row.a.run()
    else go(row.it)
  }

  if (!open) return null
  return (
    <div className="cmdk-scrim" onMouseDown={() => setOpen(false)}>
      <div className="cmdk" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Command palette">
        <div className="cmdk-input-row">
          <Icon name="sparkle" />
          <input
            ref={inputRef}
            className="cmdk-input"
            placeholder="Search decks, docs, sheets, dashboards — or create…"
            value={q}
            onChange={(e) => { setQ(e.target.value); setI(0) }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setI((x) => Math.min(x + 1, rows.length - 1)) }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setI((x) => Math.max(x - 1, 0)) }
              else if (e.key === 'Enter') { e.preventDefault(); run(clampedI) }
            }}
          />
          <kbd className="cmdk-kbd">esc</kbd>
        </div>
        <ul className="cmdk-list">
          {rows.length === 0 && <li className="cmdk-none">No matches.</li>}
          {rows.map((row, n) => (
            <li key={row.type === 'action' ? row.a.id : row.it.kind + row.it.id}>
              <button className={`cmdk-row${n === clampedI ? ' on' : ''}`} onMouseEnter={() => setI(n)} onClick={() => run(n)}>
                <span className="cmdk-icon"><Icon name={row.type === 'action' ? row.a.icon : row.it.icon} /></span>
                {row.type === 'action' ? (
                  <><span className="cmdk-label">{row.a.label}</span><span className="cmdk-tag">Create</span></>
                ) : (
                  <><span className="cmdk-label">{row.it.title}</span><span className="cmdk-tag">{KIND_LABEL[row.it.kind]}</span></>
                )}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
