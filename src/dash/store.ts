// Dashboard registry. Dashboards are small (layout + bindings, no cell data) so the whole set
// lives in one localStorage array, mirrored to disk at dashboards/<id>.json via /api/dashboards.
import type { Agg } from './data.ts'
import { queue } from '../shell/sync.ts'

export type TileType = 'kpi' | 'bar' | 'line' | 'area' | 'pie' | 'table' | 'slicer'
export type Tile = {
  id: string
  type: TileType
  title?: string
  dim?: string // dimension column (bar/line/area/pie/slicer)
  measure?: string // measure column (kpi/bar/line/area/pie)
  agg?: Agg
  drill?: string // optional secondary dimension: click a bar/slice to drill into it
  w: number // grid column span (1–12)
  h: number // grid row span
}
export type Dashboard = { id: string; name: string; wbId?: string; sheetId?: string; tiles: Tile[]; updatedAt: number; fav?: boolean; folder?: string }

const KEY = 'dc:dashboards'
const uid = () => (crypto.randomUUID?.() || `d${Math.random().toString(36).slice(2)}${Date.now()}`)

export function loadDashboards(): Dashboard[] {
  try { const l = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(l) ? l : [] } catch { return [] }
}
const save = (l: Dashboard[]) => localStorage.setItem(KEY, JSON.stringify(l))
export const getDashboard = (id: string): Dashboard | undefined => loadDashboards().find((d) => d.id === id)

function persist(d: Dashboard) {
  queue('dashboard', d.id)
  if (!import.meta.env.DEV) return
  fetch('/api/dashboards', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ dashboard: d }) }).catch(() => {})
}
function persistDelete(id: string) {
  queue('dashboard', id, 'del')
  if (!import.meta.env.DEV) return
  fetch('/api/dashboards', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ del: id }) }).catch(() => {})
}

export function saveDashboard(d: Dashboard): Dashboard {
  const stamped = { ...d, updatedAt: Date.now() }
  const list = loadDashboards()
  const i = list.findIndex((x) => x.id === d.id)
  if (i >= 0) list[i] = stamped
  else list.unshift(stamped)
  save(list)
  persist(stamped)
  return stamped
}

export function newDashboard(wbId?: string, sheetId?: string): Dashboard {
  return saveDashboard({ id: uid(), name: 'Untitled dashboard', wbId, sheetId, tiles: [], updatedAt: Date.now() })
}
export function removeDashboard(id: string) {
  save(loadDashboards().filter((d) => d.id !== id))
  persistDelete(id)
}
export const toggleFav = (id: string) => { const d = getDashboard(id); if (d) saveDashboard({ ...d, fav: !d.fav }) }
export const setFolder = (id: string, folder: string | undefined) => { const d = getDashboard(id); if (d) saveDashboard({ ...d, folder }) }
export const newTile = (type: TileType): Tile => ({
  id: uid(), type,
  w: type === 'kpi' ? 3 : type === 'slicer' ? 3 : 6,
  h: type === 'kpi' ? 1 : type === 'slicer' ? 2 : 2,
  agg: 'sum',
})

export function editedLabel(ts: number): string {
  const s = Math.max(0, (Date.now() - ts) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  const d = Math.floor(s / 86400)
  return d < 7 ? `${d}d ago` : new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}
