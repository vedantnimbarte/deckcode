// Read-only sharing without a backend: the content is encoded into the URL (?share=…). A shared
// link is fully self-contained — a doc carries its JSON, a sheet/dashboard carries its workbook —
// so anyone with the link sees a read-only render. ponytail: URLs cap ~a few hundred KB in practice;
// huge workbooks won't fit — that's the point where a real backend earns its keep.
import { getDoc, type DocRecord } from '../docs/store.ts'
import { getWorkbook } from '../sheets/store.ts'
import { getDashboard, type Dashboard } from '../dash/store.ts'
import { getBoard } from '../boards/store.ts'
import { renderEmbedSVG } from './embed.ts'
import type { Board, EmbedNode } from '../boards/types.ts'
import type { Workbook } from '../sheets/formula.ts'
import type { ContentKind } from './registry.ts'

export type SharePayload =
  | { k: 'doc'; doc: DocRecord }
  | { k: 'sheet'; wb: Workbook }
  | { k: 'dashboard'; db: Dashboard; wb?: Workbook }
  | { k: 'board'; board: Board; embeds: Record<string, string> }

const enc = (s: string) => btoa(unescape(encodeURIComponent(s)))
const dec = (s: string) => decodeURIComponent(escape(atob(s)))

export function buildSharePayload(kind: ContentKind, id: string): SharePayload | null {
  if (kind === 'doc') { const doc = getDoc(id); return doc ? { k: 'doc', doc } : null }
  if (kind === 'sheet') { const wb = getWorkbook(id); return wb ? { k: 'sheet', wb } : null }
  if (kind === 'dashboard') { const db = getDashboard(id); return db ? { k: 'dashboard', db, wb: db.wbId ? getWorkbook(db.wbId) : undefined } : null }
  if (kind === 'board') {
    const board = getBoard(id); if (!board) return null
    const embeds: Record<string, string> = {}
    for (const n of board.nodes) if (n.type === 'embed' && (n as EmbedNode).spec?.wbId) embeds[n.id] = renderEmbedSVG((n as EmbedNode).spec)
    return { k: 'board', board, embeds }
  }
  return null
}

// Returns a full URL, or null if the content is too large to encode into a URL.
export function makeShareUrl(kind: ContentKind, id: string): string | null {
  const payload = buildSharePayload(kind, id)
  if (!payload) return null
  const token = enc(JSON.stringify(payload))
  if (token.length > 1_500_000) return null
  return `${location.origin}${location.pathname}?share=${token}`
}

export function readShare(): SharePayload | null {
  const token = new URLSearchParams(location.search).get('share')
  if (!token) return null
  try { return JSON.parse(dec(token)) } catch { return null }
}

// Copy helper with a graceful fallback for non-secure contexts.
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}
