// Board registry — single localStorage array (boards are metadata-sized), mirrored to disk at
// boards/<id>.json via /api/boards in dev. Mirrors src/dash/store.ts exactly.
import type { AnyNode, Board } from './types.ts'
import { queue } from '../shell/sync.ts'

const KEY = 'dc:boards'
export const uid = () => (crypto.randomUUID?.() || `b${Math.random().toString(36).slice(2)}${Date.now()}`)

export function loadBoards(): Board[] {
  try { const l = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(l) ? l : [] } catch { return [] }
}
const save = (l: Board[]) => localStorage.setItem(KEY, JSON.stringify(l))
export const getBoard = (id: string): Board | undefined => loadBoards().find((b) => b.id === id)

function persist(b: Board) {
  queue('board', b.id)
  if (!import.meta.env.DEV) return
  fetch('/api/boards', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ board: b }) }).catch(() => {})
}
function persistDelete(id: string) {
  queue('board', id, 'del')
  if (!import.meta.env.DEV) return
  fetch('/api/boards', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ del: id }) }).catch(() => {})
}

export function saveBoard(b: Board): Board {
  const stamped = { ...b, updatedAt: Date.now() }
  const list = loadBoards()
  const i = list.findIndex((x) => x.id === b.id)
  if (i >= 0) list[i] = stamped
  else list.unshift(stamped)
  save(list)
  persist(stamped)
  return stamped
}

export function newBoard(name = 'Untitled board', nodes: AnyNode[] = []): Board {
  return saveBoard({ id: uid(), name, nodes, updatedAt: Date.now() })
}
export function removeBoard(id: string) {
  save(loadBoards().filter((b) => b.id !== id))
  persistDelete(id)
}
export const toggleFav = (id: string) => { const b = getBoard(id); if (b) saveBoard({ ...b, fav: !b.fav }) }
export const setFolder = (id: string, folder: string | undefined) => { const b = getBoard(id); if (b) saveBoard({ ...b, folder }) }

export function editedLabel(ts: number): string {
  const s = Math.max(0, (Date.now() - ts) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  const d = Math.floor(s / 86400)
  return d < 7 ? `${d}d ago` : new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}
