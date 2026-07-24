// Docs multiplayer. Unlike Boards, which stores whole nodes in a Y.Map and last-writer-wins per
// node, prose uses Y.XmlFragment through y-prosemirror — TipTap's Collaboration extension owns
// it. Whole-node LWW is exactly the ceiling documented in boards/collab.ts and it is
// unacceptable for text: two people typing in one paragraph would clobber each other.
//
// Postgres stays canonical. onUpdate keeps writing the JSON snapshot through patchDoc, which is
// what keeps sync, search, offline and the read-only share page working. Yjs is the realtime
// channel and the merge algorithm; the snapshot is the durable, searchable artifact. Do not try
// to store Yjs updates in Postgres.

import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import { IndexeddbPersistence } from 'y-indexeddb'
import { collabUrl, makeMe, roomFor, type Presence } from '../shell/presence.ts'

export type DocCollab = {
  doc: Y.Doc
  provider: WebsocketProvider
  me: Presence
  onPresence: (cb: (list: Presence[]) => void) => void
  /** True once remote state has arrived, so the caller knows whether to seed. */
  whenSynced: Promise<void>
  destroy: () => void
}

/** Returns null when collaboration is off — the same feature-flag shape Boards uses. */
export function connectDoc(docId: string): DocCollab | null {
  const url = collabUrl()
  if (!url) return null

  const doc = new Y.Doc()
  const idb = new IndexeddbPersistence(`doc-${docId}`, doc)
  const provider = new WebsocketProvider(url, roomFor('doc', docId), doc)
  const me = makeMe()
  provider.awareness.setLocalState({ user: me })

  return {
    doc,
    provider,
    me,
    onPresence: (cb) =>
      provider.awareness.on('change', () =>
        cb(
          Array.from(provider.awareness.getStates().entries())
            .filter(([id]) => id !== provider.awareness.clientID)
            .map(([, s]) => (s as { user: Presence }).user)
            .filter(Boolean),
        ),
      ),
    whenSynced: idb.whenSynced.then(() => undefined),
    destroy: () => {
      provider.awareness.setLocalState(null)
      provider.destroy()
      idb.destroy()
      doc.destroy()
    },
  }
}
