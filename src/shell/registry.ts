// Unified content registry — one list over decks, docs, sheets and dashboards. Powers the Cmd-K
// palette, the unified Library/Favourites/Folders, and the cross-embed pickers. Each store stays
// the source of truth; this only reads them and dispatches fav/folder writes to the right one.
import * as decks from '../deck/library.ts'
import * as docs from '../docs/store.ts'
import * as sheets from '../sheets/store.ts'
import * as dash from '../dash/store.ts'
import * as boards from '../boards/store.ts'
import type { Icon } from '../deck/icons.tsx'

export type ContentKind = 'deck' | 'doc' | 'sheet' | 'dashboard' | 'board'
export type Item = {
  kind: ContentKind
  id: string
  title: string
  subtitle: string
  icon: Parameters<typeof Icon>[0]['name']
  updatedAt: number
  fav: boolean
  folder?: string
  href: string
  /** A matched excerpt from inside the content — only set on server search results. */
  snippet?: string
}

export const KIND_LABEL: Record<ContentKind, string> = { deck: 'Deck', doc: 'Doc', sheet: 'Sheet', dashboard: 'Dashboard', board: 'Board' }
export const KIND_ICON: Record<ContentKind, Item['icon']> = { deck: 'layers', doc: 'doc', sheet: 'table', dashboard: 'chart', board: 'grid' }

const title = (s: string | undefined, fallback: string) => (s && s.trim() ? s.trim() : fallback)

export function listAll(): Item[] {
  const out: Item[] = []
  for (const d of decks.loadDecks())
    out.push({ kind: 'deck', id: d.id, title: title(d.title, 'Untitled deck'), subtitle: `${d.slides} slides`, icon: KIND_ICON.deck, updatedAt: d.updatedAt, fav: !!d.fav, folder: d.folder, href: d.id === 'current' ? location.pathname : `?deck=${d.id}` })
  for (const d of docs.loadDocs())
    out.push({ kind: 'doc', id: d.id, title: title(d.title, 'Untitled'), subtitle: d.kind === 'db' ? 'Database' : 'Page', icon: d.kind === 'db' ? 'table' : 'doc', updatedAt: d.updatedAt, fav: !!d.fav, folder: d.folder, href: `?view=docs&doc=${d.id}` })
  for (const m of sheets.loadIndex())
    out.push({ kind: 'sheet', id: m.id, title: title(m.name, 'Untitled workbook'), subtitle: `${m.sheets} sheet${m.sheets === 1 ? '' : 's'}`, icon: KIND_ICON.sheet, updatedAt: m.updatedAt, fav: !!m.fav, folder: m.folder, href: `?view=sheets&wb=${m.id}` })
  for (const d of dash.loadDashboards())
    out.push({ kind: 'dashboard', id: d.id, title: title(d.name, 'Untitled dashboard'), subtitle: `${d.tiles.length} tile${d.tiles.length === 1 ? '' : 's'}`, icon: KIND_ICON.dashboard, updatedAt: d.updatedAt, fav: !!d.fav, folder: d.folder, href: `?view=dashboards&dash=${d.id}` })
  for (const b of boards.loadBoards())
    out.push({ kind: 'board', id: b.id, title: title(b.name, 'Untitled board'), subtitle: `${b.nodes.length} item${b.nodes.length === 1 ? '' : 's'}`, icon: KIND_ICON.board, updatedAt: b.updatedAt, fav: !!b.fav, folder: b.folder, href: `?view=boards&board=${b.id}` })
  return out.sort((a, b) => b.updatedAt - a.updatedAt)
}

// Fuzzy-ish search: every query word must appear in "title kind". Ranks title-prefix matches first.
export function search(q: string, items = listAll()): Item[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return items
  const scored = items
    .map((it) => {
      const hay = `${it.title} ${KIND_LABEL[it.kind]}`.toLowerCase()
      if (!words.every((w) => hay.includes(w))) return null
      const starts = it.title.toLowerCase().startsWith(words[0]) ? 0 : 1
      return { it, score: starts }
    })
    .filter((x): x is { it: Item; score: number } => !!x)
  return scored.sort((a, b) => a.score - b.score || b.it.updatedAt - a.it.updatedAt).map((x) => x.it)
}

export function toggleFav(kind: ContentKind, id: string) {
  if (kind === 'deck') decks.toggleFav(id)
  else if (kind === 'doc') docs.toggleFav(id)
  else if (kind === 'sheet') sheets.toggleFav(id)
  else if (kind === 'dashboard') dash.toggleFav(id)
  else boards.toggleFav(id)
}

export function setFolder(kind: ContentKind, id: string, folder: string | undefined) {
  if (kind === 'deck') decks.setDeckFolder(id, folder)
  else if (kind === 'doc') docs.patchDoc(id, { folder })
  else if (kind === 'sheet') sheets.setFolder(id, folder)
  else if (kind === 'dashboard') dash.setFolder(id, folder)
  else boards.setFolder(id, folder)
}

export const go = (item: Pick<Item, 'href'>) => { location.href = item.href }

// Folders are a single shared list of names (reuses the deck folder store).
export const loadFolders = decks.loadFolders
export const saveFolders = decks.saveFolders
