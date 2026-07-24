// Deck library — a tiny localStorage registry of decks the user has opened/saved.
// The app renders a single deck.md today; this records each deck as a real entry
// so the library page (?view=library) has something to list and grow.

// `source` holds the deck's own markdown. The bundled deck.md deck ('current') has no
// stored source — it resolves to the imported file; every other deck carries its own.
export type DeckRecord = { id: string; title: string; theme: string; slides: number; updatedAt: number; source?: string; fav?: boolean; folder?: string }

import { queue } from '../shell/sync.ts'

const KEY = 'dc:decks'
const VIEW_KEY = 'dc:libview'
const FOLDERS_KEY = 'dc:folders'

// Cover colours per slide theme (kept in sync with THEMES in Deck.tsx).
export const THEME_META: Record<string, { name: string; bg: string; dark: boolean }> = {
  'dark-technical': { name: 'Dark Technical', bg: '#0b0d12', dark: true },
  anthropic: { name: 'Editorial Cream', bg: '#faf9f5', dark: false },
  'light-editorial': { name: 'Light Editorial', bg: '#fbfaf7', dark: false },
}

export function loadDecks(): DeckRecord[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]')
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

function save(list: DeckRecord[]) {
  localStorage.setItem(KEY, JSON.stringify(list))
}

// Decks were the ONE store with no server mirror — there is no /api/decks, and a deck reached
// disk only via the single bundled deck.md. They now queue like every other kind.
const persist = (id: string) => queue('deck', id)
const persistDelete = (id: string) => queue('deck', id, 'del')

// Insert or update by id; bumps updatedAt. Returns the full list.
export function upsertDeck(rec: Omit<DeckRecord, 'updatedAt'>): DeckRecord[] {
  const list = loadDecks()
  const at = Date.now()
  const i = list.findIndex((d) => d.id === rec.id)
  if (i >= 0) list[i] = { ...list[i], ...rec, updatedAt: at }
  else list.unshift({ ...rec, updatedAt: at })
  save(list)
  persist(rec.id)
  return list
}

export const getDeck = (id: string): DeckRecord | undefined => loadDecks().find((d) => d.id === id)

// Merge a patch into one record (used when the editor saves a library deck).
export function patchDeck(id: string, patch: Partial<DeckRecord>): DeckRecord[] {
  const list = loadDecks()
  const i = list.findIndex((d) => d.id === id)
  if (i >= 0) { list[i] = { ...list[i], ...patch, updatedAt: Date.now() }; save(list); persist(id) }
  return list
}

export function removeDeck(id: string): DeckRecord[] {
  const list = loadDecks().filter((d) => d.id !== id)
  save(list)
  persistDelete(id)
  return list
}

// Favouriting isn't editing, so toggle it in place without bumping updatedAt.
export function toggleFav(id: string): DeckRecord[] {
  const list = loadDecks()
  const d = list.find((x) => x.id === id)
  if (d) { d.fav = !d.fav; save(list) }
  return list
}
export const isFav = (id: string): boolean => !!getDeck(id)?.fav

// Folders are a flat list of names; a deck references one by name.
export const loadFolders = (): string[] => {
  try {
    const f = JSON.parse(localStorage.getItem(FOLDERS_KEY) || '[]')
    return Array.isArray(f) ? f : []
  } catch {
    return []
  }
}
export const saveFolders = (f: string[]) => localStorage.setItem(FOLDERS_KEY, JSON.stringify(f))
export const setDeckFolder = (id: string, folder: string | undefined): DeckRecord[] => patchDeck(id, { folder })

export type LibView = 'grid' | 'list'
export const loadView = (): LibView => (localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid')
export const saveView = (v: LibView) => localStorage.setItem(VIEW_KEY, v)

// Relative "edited" label for the mono meta line.
export function editedLabel(ts: number): string {
  const s = Math.max(0, (Date.now() - ts) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  const d = Math.floor(s / 86400)
  return d < 7 ? `${d}d ago` : new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}
