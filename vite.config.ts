import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs'
import os from 'node:os'
import { WebSocketServer } from 'ws'

function lanUrl(port: number): string {
  for (const iface of Object.values(os.networkInterfaces())) {
    for (const n of iface ?? []) {
      if (n.family === 'IPv4' && !n.internal) return `http://${n.address}:${port}`
    }
  }
  return `http://localhost:${port}`
}

const REMOTE_HTML = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>DeckCode Remote</title>
<style>body{margin:0;height:100vh;display:flex;flex-direction:column;background:#0b0d12;color:#e7ecf3;font-family:system-ui}
h1{margin:0;padding:14px;text-align:center;font-size:.85rem;letter-spacing:.15em;text-transform:uppercase;color:#9aa4b2}
button{flex:1;margin:8px;font-size:2rem;border-radius:14px;background:#141821;color:#e7ecf3;border:1px solid #232936}
button:active{background:#1c2130}</style>
<h1>DeckCode remote</h1><div id="pos" style="text-align:center;font:600 1.4rem ui-monospace,monospace;color:#cc785c;padding:4px">—</div>
<button id="p">◀ Prev</button><button id="n">Next ▶</button>
<script>const ws=new WebSocket((location.protocol==='https:'?'wss':'ws')+'://'+location.host+'/clicker');
const s=d=>ws.readyState===1&&ws.send(JSON.stringify(d));
ws.onmessage=e=>{try{const m=JSON.parse(e.data);if(m.kind==='pos')pos.textContent=m.i+' / '+m.total}catch(_){}};
p.onclick=()=>s({kind:'nav',delta:-1});n.onclick=()=>s({kind:'nav',delta:1});</script>`

// Phone-as-clicker: a WS relay + a /remote page. Deck and phone both connect;
// nav events from the phone are relayed to the deck.
function clicker(): Plugin {
  return {
    name: 'deckcode-clicker',
    configureServer(server) {
      const wss = new WebSocketServer({ noServer: true })
      wss.on('connection', (ws) => {
        ws.on('message', (data) => {
          for (const c of wss.clients) if (c !== ws && c.readyState === 1) c.send(data.toString())
        })
      })
      server.httpServer?.on('upgrade', (req, socket, head) => {
        if ((req.url || '').split('?')[0] === '/clicker') {
          wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req))
        }
      })
      server.middlewares.use('/api/lan', (_req, res) => {
        const addr = server.httpServer?.address()
        const port = addr && typeof addr === 'object' ? addr.port : 5173
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ url: lanUrl(port) + '/remote' }))
      })
      server.middlewares.use('/remote', (_req, res) => {
        res.setHeader('content-type', 'text/html')
        res.end(REMOTE_HTML)
      })
    },
  }
}

// COOP/COEP enable SharedArrayBuffer, required by WebContainer. `credentialless`
// keeps cross-origin fetches (live-data chart `src`) working without CORP headers.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
}

// Dev-only: write deck.md — whole file (editor) or one slide (AI apply), preserving frontmatter/notes.
function deckWrite(): Plugin {
  return {
    name: 'deckcode-deck-write',
    configureServer(server) {
      // Mirror a doc to disk (docs/<id>.json) or delete it. localStorage stays the browser
      // source of truth; this is the git/versioning copy, matching how deck.md is written.
      server.middlewares.use('/api/docs', (req, res) => {
        if (req.method !== 'POST') { res.statusCode = 405; return res.end() }
        let body = ''
        req.on('data', (c) => (body += c))
        req.on('end', () => {
          res.setHeader('content-type', 'application/json')
          try {
            const p = JSON.parse(body || '{}')
            mkdirSync('docs', { recursive: true })
            if (p.doc?.id) {
              const id = String(p.doc.id).replace(/[^\w-]/g, '')
              if (!id) { res.statusCode = 400; return res.end(JSON.stringify({ error: 'bad id' })) }
              writeFileSync(`docs/${id}.json`, JSON.stringify(p.doc, null, 2) + '\n')
              return res.end(JSON.stringify({ ok: true }))
            }
            if (p.del) {
              const id = String(p.del).replace(/[^\w-]/g, '')
              if (id && existsSync(`docs/${id}.json`)) rmSync(`docs/${id}.json`)
              return res.end(JSON.stringify({ ok: true }))
            }
            res.statusCode = 400; res.end(JSON.stringify({ error: 'bad request' }))
          } catch (err) {
            res.statusCode = 500; res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }))
          }
        })
      })
      // Mirror a board to disk (boards/<id>.json) or delete it — see /api/docs.
      server.middlewares.use('/api/boards', (req, res) => {
        if (req.method !== 'POST') { res.statusCode = 405; return res.end() }
        let body = ''
        req.on('data', (c) => (body += c))
        req.on('end', () => {
          res.setHeader('content-type', 'application/json')
          try {
            const p = JSON.parse(body || '{}')
            mkdirSync('boards', { recursive: true })
            if (p.board?.id) {
              const id = String(p.board.id).replace(/[^\w-]/g, '')
              if (!id) { res.statusCode = 400; return res.end(JSON.stringify({ error: 'bad id' })) }
              writeFileSync(`boards/${id}.json`, JSON.stringify(p.board, null, 2) + '\n')
              return res.end(JSON.stringify({ ok: true }))
            }
            if (p.del) {
              const id = String(p.del).replace(/[^\w-]/g, '')
              if (id && existsSync(`boards/${id}.json`)) rmSync(`boards/${id}.json`)
              return res.end(JSON.stringify({ ok: true }))
            }
            res.statusCode = 400; res.end(JSON.stringify({ error: 'bad request' }))
          } catch (err) {
            res.statusCode = 500; res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }))
          }
        })
      })
      // Mirror a dashboard to disk (dashboards/<id>.json) or delete it — see /api/docs.
      server.middlewares.use('/api/dashboards', (req, res) => {
        if (req.method !== 'POST') { res.statusCode = 405; return res.end() }
        let body = ''
        req.on('data', (c) => (body += c))
        req.on('end', () => {
          res.setHeader('content-type', 'application/json')
          try {
            const p = JSON.parse(body || '{}')
            mkdirSync('dashboards', { recursive: true })
            if (p.dashboard?.id) {
              const id = String(p.dashboard.id).replace(/[^\w-]/g, '')
              if (!id) { res.statusCode = 400; return res.end(JSON.stringify({ error: 'bad id' })) }
              writeFileSync(`dashboards/${id}.json`, JSON.stringify(p.dashboard, null, 2) + '\n')
              return res.end(JSON.stringify({ ok: true }))
            }
            if (p.del) {
              const id = String(p.del).replace(/[^\w-]/g, '')
              if (id && existsSync(`dashboards/${id}.json`)) rmSync(`dashboards/${id}.json`)
              return res.end(JSON.stringify({ ok: true }))
            }
            res.statusCode = 400; res.end(JSON.stringify({ error: 'bad request' }))
          } catch (err) {
            res.statusCode = 500; res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }))
          }
        })
      })
      // Mirror a workbook to disk (sheets/<id>.json) or delete it — see /api/docs.
      server.middlewares.use('/api/sheets', (req, res) => {
        if (req.method !== 'POST') { res.statusCode = 405; return res.end() }
        let body = ''
        req.on('data', (c) => (body += c))
        req.on('end', () => {
          res.setHeader('content-type', 'application/json')
          try {
            const p = JSON.parse(body || '{}')
            mkdirSync('sheets', { recursive: true })
            if (p.workbook?.id) {
              const id = String(p.workbook.id).replace(/[^\w-]/g, '')
              if (!id) { res.statusCode = 400; return res.end(JSON.stringify({ error: 'bad id' })) }
              writeFileSync(`sheets/${id}.json`, JSON.stringify(p.workbook, null, 2) + '\n')
              return res.end(JSON.stringify({ ok: true }))
            }
            if (p.del) {
              const id = String(p.del).replace(/[^\w-]/g, '')
              if (id && existsSync(`sheets/${id}.json`)) rmSync(`sheets/${id}.json`)
              return res.end(JSON.stringify({ ok: true }))
            }
            res.statusCode = 400; res.end(JSON.stringify({ error: 'bad request' }))
          } catch (err) {
            res.statusCode = 500; res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }))
          }
        })
      })
      server.middlewares.use('/api/deck', (req, res) => {
        if (req.method !== 'POST') { res.statusCode = 405; return res.end() }
        let body = ''
        req.on('data', (c) => (body += c))
        req.on('end', () => {
          res.setHeader('content-type', 'application/json')
          try {
            const p = JSON.parse(body || '{}')
            if (typeof p.md === 'string') {
              writeFileSync('deck.md', p.md.endsWith('\n') ? p.md : p.md + '\n')
              return res.end(JSON.stringify({ ok: true }))
            }
            if (typeof p.index === 'number') {
              const src = readFileSync('deck.md', 'utf8').replace(/\r\n/g, '\n')
              const fm = src.match(/^---\n[\s\S]*?\n---\n?/)
              const head = fm ? fm[0] : ''
              const slides = (fm ? src.slice(fm[0].length) : src).split(/^\s*---\s*$/m).map((s) => s.trim()).filter(Boolean)
              const idx = p.index - 1
              if (idx < 0 || idx >= slides.length) { res.statusCode = 400; return res.end(JSON.stringify({ error: 'index out of range' })) }
              const chunk = slides[idx]
              const layout = chunk.match(/<!--\s*layout:[\s\S]*?-->/i)?.[0] ?? ''
              const notes = chunk.match(/<!--\s*notes:[\s\S]*?-->/i)?.[0] ?? ''
              const bodyOnly = chunk.replace(/<!--\s*(notes|layout):[\s\S]*?-->/gi, '').trim()
              if (typeof p.body === 'string') {
                slides[idx] = [p.body.trim(), layout, notes].filter(Boolean).join('\n\n')
              } else if (typeof p.notes === 'string') {
                slides[idx] = [bodyOnly, layout, `<!-- notes: ${p.notes.trim()} -->`].filter(Boolean).join('\n\n')
              }
              writeFileSync('deck.md', head + slides.join('\n\n---\n\n') + '\n')
              return res.end(JSON.stringify({ ok: true }))
            }
            res.statusCode = 400; res.end(JSON.stringify({ error: 'bad request' }))
          } catch (err) {
            res.statusCode = 500; res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }))
          }
        })
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), clicker(), deckWrite()],
  // The Go server owns auth, AI and asset writes. Everything it serves is proxied so dev runs on
  // one origin too — same-origin cookies in dev as in production, no CORS anywhere.
  // The remaining /api/{docs,boards,dashboards,sheets,deck} handlers below stay until the sync
  // layer replaces them; deleting them now would lose dev disk-mirroring for a phase.
  server: {
    headers: isolation,
    proxy: Object.fromEntries(
      ['/api/auth', '/api/ai', '/api/asset', '/api/image', '/api/health'].map((p) => [
        p,
        { target: process.env.API_ORIGIN || 'http://localhost:8080', changeOrigin: false },
      ]),
    ),
  },
  preview: { headers: isolation },
})

