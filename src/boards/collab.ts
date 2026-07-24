// Production multiplayer via Yjs CRDT. Node data lives in a Y.Map (id → whole node, per-node
// last-writer-wins so edits to *different* nodes merge cleanly); a Y.Array holds z-order. Presence
// cursors ride Yjs awareness. Offline-first via IndexedDB; the room is the boardId.
// Enabled only when VITE_COLLAB_URL is set (points at server/collab-server.ts); otherwise solo.
// ponytail: whole-node LWW clobbers concurrent edits to the *same* node — field-level Y.Map per
// node would fix it; do that if same-node collisions bite. Z-order reorders replace the array.
import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import { IndexeddbPersistence } from 'y-indexeddb'
import type { AnyNode, Presence } from './types.ts'

export type Collab = {
  seed: (nodes: AnyNode[]) => void
  push: (nodes: AnyNode[]) => void
  onNodes: (cb: (nodes: AnyNode[]) => void) => void
  onPresence: (cb: (list: Presence[]) => void) => void
  setCursor: (x: number, y: number) => void
  destroy: () => void
}

export function connectBoard(boardId: string, me: Presence): Collab | null {
  const url = import.meta.env.VITE_COLLAB_URL as string | undefined
  if (!url) return null
  const doc = new Y.Doc()
  const yNodes = doc.getMap<AnyNode>('nodes')
  const yOrder = doc.getArray<string>('order')
  const idb = new IndexeddbPersistence(`board-${boardId}`, doc)
  const provider = new WebsocketProvider(url, boardId, doc)
  const aw = provider.awareness
  aw.setLocalState({ user: me })

  const toNodes = (): AnyNode[] => {
    const seen = new Set<string>()
    const out: AnyNode[] = []
    for (const id of yOrder.toArray()) { const n = yNodes.get(id); if (n && !seen.has(id)) { out.push(n); seen.add(id) } }
    yNodes.forEach((n, id) => { if (!seen.has(id)) out.push(n) }) // any not yet in order
    return out
  }

  return {
    seed: (nodes) => { if (yNodes.size === 0 && nodes.length) doc.transact(() => { nodes.forEach((n) => yNodes.set(n.id, n)); yOrder.push(nodes.map((n) => n.id)) }, 'local') },
    push: (nodes) => {
      doc.transact(() => {
        const ids = new Set(nodes.map((n) => n.id))
        yNodes.forEach((_, id) => { if (!ids.has(id)) yNodes.delete(id) })
        for (const n of nodes) { const prev = yNodes.get(n.id); if (!prev || JSON.stringify(prev) !== JSON.stringify(n)) yNodes.set(n.id, n) }
        const order = nodes.map((n) => n.id)
        if (JSON.stringify(yOrder.toArray()) !== JSON.stringify(order)) { yOrder.delete(0, yOrder.length); yOrder.push(order) }
      }, 'local')
    },
    onNodes: (cb) => { const h = (_e: unknown, txn: Y.Transaction) => { if (txn.origin !== 'local') cb(toNodes()) }; yNodes.observeDeep(h); yOrder.observe(h); idb.whenSynced.then(() => cb(toNodes())) },
    onPresence: (cb) => aw.on('change', () => cb(Array.from(aw.getStates().entries()).filter(([id]) => id !== aw.clientID).map(([, s]) => (s as { user: Presence }).user).filter(Boolean))),
    setCursor: (x, y) => aw.setLocalStateField('user', { ...me, x, y }),
    destroy: () => { aw.setLocalState(null); provider.destroy(); idb.destroy(); doc.destroy() },
  }
}

const COLORS = ['#cc785c', '#2a78d6', '#1baf7a', '#e87ba4', '#4a3aa7', '#eda100']
export const makeMe = (): Presence => ({ userId: crypto.randomUUID?.() || String(Math.random()), name: 'You', color: COLORS[Math.floor((Date.now() / 1000) % COLORS.length)], x: 0, y: 0 })
