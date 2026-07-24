import { useState } from 'react'
import { Icon } from '../deck/icons.tsx'
import { editedLabel } from '../deck/library.ts'
import { go, KIND_LABEL, listAll, toggleFav, type ContentKind, type Item } from './registry.ts'

export function useContent(): [Item[], () => void] {
  const [items, setItems] = useState<Item[]>(listAll)
  return [items, () => setItems(listAll())]
}

const KINDS: (ContentKind | 'all')[] = ['all', 'deck', 'doc', 'sheet', 'dashboard', 'board']
const plural: Record<ContentKind, string> = { deck: 'Decks', doc: 'Docs', sheet: 'Sheets', dashboard: 'Dashboards', board: 'Boards' }

// A grid of any content type, with optional kind-filter tabs and a favourite toggle.
export function ContentCollection({ items, onChange, tabs = true }: { items: Item[]; onChange: () => void; tabs?: boolean }) {
  const [kind, setKind] = useState<ContentKind | 'all'>('all')
  const shown = kind === 'all' ? items : items.filter((i) => i.kind === kind)
  const fav = (it: Item) => { toggleFav(it.kind, it.id); onChange() }
  return (
    <>
      {tabs && (
        <div className="coll-filters">
          {KINDS.map((k) => (
            <button key={k} className={`coll-tab${kind === k ? ' on' : ''}`} onClick={() => setKind(k)}>
              {k === 'all' ? 'All' : plural[k]}
            </button>
          ))}
        </div>
      )}
      {shown.length === 0 ? (
        <p className="coll-empty">Nothing here yet.</p>
      ) : (
        <div className="coll-grid">
          {shown.map((it) => (
            <div key={it.kind + it.id} className="coll-card" onClick={() => go(it)}>
              <button className={`coll-card-fav${it.fav ? ' on' : ''}`} title={it.fav ? 'Unfavourite' : 'Favourite'} onClick={(e) => { e.stopPropagation(); fav(it) }}><Icon name="star" /></button>
              <div className="coll-card-top">
                <span className="coll-card-icon"><Icon name={it.icon} /></span>
                <span className="coll-card-kind">{KIND_LABEL[it.kind]}</span>
              </div>
              <span className="coll-card-name">{it.title}</span>
              <span className="coll-card-meta">{it.subtitle} · {editedLabel(it.updatedAt)}</span>
            </div>
          ))}
        </div>
      )}
    </>
  )
}
