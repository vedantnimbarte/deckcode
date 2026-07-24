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
    ydoc.on('update', (update: Uint8Array) => ldb.storeUpdate(docName, update))
  },
  writeState: async () => {},
})

const wss = new WebSocketServer({ port })
wss.on('connection', (conn, req) => setupWSConnection(conn, req))
wss.on('listening', () => console.log(`Boards collab server → ws://localhost:${port} (persist: ${dir})`))
