import { useState, type MouseEvent } from 'react'
import { parseDeck } from './parse.ts'
import { Icon } from './icons.tsx'
import { PageHead } from './Shell.tsx'
import { DeckRecord, LibView, loadDecks, loadView, saveView, upsertDeck, removeDeck, toggleFav, THEME_META, editedLabel } from './library.ts'

export const openDeck = (id: string) => { location.href = `${location.pathname}?deck=${encodeURIComponent(id)}` }

// Starter markdown for a brand-new deck — a real two-slide deck the user can edit.
export const starterSource = (title: string) => `---
title: ${title}
theme: dark-technical
---

# ${title}

A fresh deck. Open the editor to make it your own.

<!-- slide -->

## Getting started

- Write slides in markdown
- Present in the browser
- Export anywhere
`

export function newDeck(existing: DeckRecord[]) {
  const n = existing.filter((d) => d.id.startsWith('new-')).length + 1
  const title = `Untitled deck ${n}`
  const source = starterSource(title)
  const id = `new-${Date.now()}`
  upsertDeck({ id, title, theme: 'dark-technical', slides: parseDeck(source).slides.length, source })
  openDeck(id)
}

// A themed deck cover: the slide theme's own background + a coral dog-ear fold (the signature).
export function Cover({ rec }: { rec: DeckRecord }) {
  const meta = THEME_META[rec.theme] || THEME_META.anthropic
  return (
    <span className={`lib-cover${meta.dark ? ' on-dark' : ''}`} style={{ background: meta.bg }} aria-hidden="true">
      <span className="lib-fold" />
      <span className="lib-cover-title">{rec.title}</span>
      <span className="lib-cover-theme">{meta.name}</span>
    </span>
  )
}

// Reusable deck grid + list, shared by Library / Favourites / folder views.
export function DeckCollection({ decks, view, onChange }: { decks: DeckRecord[]; view: LibView; onChange: (d: DeckRecord[]) => void }) {
  const del = (id: string, e: MouseEvent) => { e.stopPropagation(); onChange(removeDeck(id)) }
  const fav = (id: string, e: MouseEvent) => { e.stopPropagation(); onChange(toggleFav(id)) }

  if (view === 'grid') {
    return (
      <ul className="lib-grid">
        {decks.map((d) => (
          <li key={d.id} className="lib-cell">
            <button className="lib-card" onClick={() => openDeck(d.id)} title={`Open ${d.title}`}>
              <Cover rec={d} />
              <span className="lib-card-body">
                <span className="lib-card-title">{d.title || 'Untitled deck'}</span>
                <span className="lib-meta">{d.slides} {d.slides === 1 ? 'slide' : 'slides'} · {editedLabel(d.updatedAt)}</span>
              </span>
            </button>
            <button className={`lib-fav${d.fav ? ' on' : ''}`} onClick={(e) => fav(d.id, e)} title={d.fav ? 'Remove from favourites' : 'Add to favourites'} aria-pressed={!!d.fav} aria-label="Favourite">
              <svg viewBox="0 0 24 24" width="15" height="15" fill={d.fav ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"><path d="M12 3.5l2.6 5.6 6 .7-4.5 4.1 1.2 6-5.3-3-5.3 3 1.2-6L3.4 9.8l6-.7L12 3.5z" /></svg>
            </button>
            <button className="lib-del" onClick={(e) => del(d.id, e)} title="Remove from library" aria-label={`Remove ${d.title}`}><Icon name="trash" /></button>
          </li>
        ))}
      </ul>
    )
  }

  return (
    <ul className="lib-rows">
      {decks.map((d) => {
        const meta = THEME_META[d.theme] || THEME_META.anthropic
        return (
          <li key={d.id} className="lib-cell lib-cell-row">
            <button className="lib-row" onClick={() => openDeck(d.id)} title={`Open ${d.title}`}>
              <span className="lib-swatch" style={{ background: meta.bg }} aria-hidden="true" />
              <span className="lib-row-title">{d.title || 'Untitled deck'}{d.fav && <span className="lib-row-star" aria-label="Favourite">★</span>}</span>
              <span className="lib-meta lib-row-meta">{d.slides} {d.slides === 1 ? 'slide' : 'slides'}</span>
              <span className="lib-meta lib-row-meta">{editedLabel(d.updatedAt)}</span>
              <span className="lib-meta lib-row-meta lib-row-theme">{meta.name}</span>
              <span className="lib-row-spacer" />
            </button>
            <button className="lib-del" onClick={(e) => del(d.id, e)} title="Remove from library" aria-label={`Remove ${d.title}`}><Icon name="trash" /></button>
          </li>
        )
      })}
    </ul>
  )
}

export function LibraryPage({ go }: { go: (v: 'ai') => void }) {
  const [decks, setDecks] = useState<DeckRecord[]>(loadDecks)
  const [view, setView] = useState<LibView>(loadView)
  const setV = (v: LibView) => { setView(v); saveView(v) }
  const count = decks.length

  return (
    <div className="page">
      <PageHead eyebrow={`${count} ${count === 1 ? 'deck' : 'decks'}`} title="Library">
        <div className="tb-seg" role="group" aria-label="View">
          <button className={`tb-btn${view === 'grid' ? ' on' : ''}`} onClick={() => setV('grid')} aria-pressed={view === 'grid'} title="Grid view"><Icon name="grid" /></button>
          <button className={`tb-btn${view === 'list' ? ' on' : ''}`} onClick={() => setV('list')} aria-pressed={view === 'list'} title="List view"><Icon name="list" /></button>
        </div>
        <button className="btn-primary" onClick={() => newDeck(decks)}><Icon name="plus" /><span>New deck</span></button>
      </PageHead>

      {count === 0 ? (
        <div className="lib-empty">
          <p className="lib-empty-title">No decks yet</p>
          <p className="lib-empty-sub">Your decks live here. Start one from scratch, or let AI draft it for you.</p>
          <div className="page-actions">
            <button className="btn-primary" onClick={() => newDeck(decks)}><Icon name="plus" /><span>New deck</span></button>
            <button className="btn-ghost" onClick={() => go('ai')}><Icon name="sparkle" /><span>Generate with AI</span></button>
          </div>
        </div>
      ) : (
        <DeckCollection decks={decks} view={view} onChange={setDecks} />
      )}
    </div>
  )
}
