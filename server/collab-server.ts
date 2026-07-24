// Standalone Yjs multiplayer server for Boards. Run: npm run collab (needs the app to set
// VITE_COLLAB_URL=ws://localhost:1234 in .env). Rooms = boardId (the WS path). LevelDB persists
// each board's CRDT so state survives restarts. Deploy this as its own process for production.
import { WebSocketServer } from 'ws'
import { setupWSConnection, setPersistence } from '@y/websocket-server/utils'
import { LeveldbPersistence } from 'y-leveldb'
import * as Y from 'yjs'

const port = Number(process.env.COLLAB_PORT || 1234)
const dir = process.env.YPERSISTENCE || './boards-collab-db'

const ldb = new LeveldbPersistence(dir)
setPersistence({
  provider: ldb,
  bindState: async (docName: string, ydoc: Y.Doc) => {
    const persisted = await ldb.getYDoc(docName)
    Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(persisted))
    // writeState was an empty no-op and nothing ever compacted, so the update log grew without
    // bound. Flush a merged snapshot every so often and drop the superseded updates.
    let sinceFlush = 0
    ydoc.on('update', (update: Uint8Array) => {
      void ldb.storeUpdate(docName, update)
      if (++sinceFlush >= 200) { sinceFlush = 0; void ldb.flushDocument(docName) }
    })
  },
  writeState: async (docName: string) => { await ldb.flushDocument(docName) },
})

// Bound to localhost: this process no longer faces the network. The Go server authenticates
// /collab/{room} against the session cookie and content_level, then reverse-proxies here.
const host = process.env.COLLAB_HOST || '127.0.0.1'
const wss = new WebSocketServer({ port, host })
wss.on('connection', (conn, req) => setupWSConnection(conn, req))
wss.on('listening', () => console.log(`Collab server → ws://${host}:${port} (persist: ${dir}); reachable via the Go /collab proxy`))
