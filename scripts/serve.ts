// `npm run serve` (or `npm run deploy` = build + serve): host dist/ on the LAN with a shareable link.
import { createServer } from 'node:http'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve } from 'node:path'
import os from 'node:os'

const DIST = resolve('dist')
const PORT = Number(process.env.PORT) || 4321
const MIME: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.map': 'application/json',
}

if (!existsSync(DIST)) {
  console.error('No dist/ — run `npm run build` first (or use `npm run deploy`).')
  process.exit(1)
}

createServer((req, res) => {
  let p = decodeURIComponent((req.url || '/').split('?')[0])
  if (p === '/') p = '/index.html'
  const file = normalize(join(DIST, p))
  if (!file.startsWith(DIST)) { res.statusCode = 403; return res.end() }
  const target = existsSync(file) && statSync(file).isFile() ? file : join(DIST, 'index.html')
  // WebContainer/SharedArrayBuffer need isolation even when self-hosted.
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless')
  res.setHeader('content-type', MIME[extname(target)] || 'application/octet-stream')
  res.end(readFileSync(target))
}).listen(PORT, () => {
  let lan = `http://localhost:${PORT}`
  for (const iface of Object.values(os.networkInterfaces()))
    for (const n of iface ?? []) if (n.family === 'IPv4' && !n.internal) lan = `http://${n.address}:${PORT}`
  console.log(`\nDeckCode serving dist/ →\n  local:  http://localhost:${PORT}\n  shared: ${lan}\n`)
})
