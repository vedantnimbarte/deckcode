// CLI: npm run export:pptx  → deck.pptx (best-effort: title + body + code + notes per slide)
// ponytail: naive markdown→PPTX mapping. Pixel/layout fidelity is the future moat, not MVP.
import { readFileSync } from 'node:fs'
import pptxgen from 'pptxgenjs'
import { parseDeck } from '../src/deck/parse.ts'

const deck = parseDeck(readFileSync('deck.md', 'utf8'))

/** Pull title, body text, code, and chart specs out of one slide's markdown. */
function extract(raw: string) {
  let title = ''
  const body: string[] = []
  const code: string[] = []
  const charts: { title?: string; data?: [string, number][] }[] = []
  let mode: '' | 'code' | 'chart' = ''
  let buf: string[] = []
  for (const line of raw.split('\n')) {
    if (line.startsWith('```')) {
      if (mode === 'chart') { try { charts.push(JSON.parse(buf.join('\n'))) } catch { /* skip */ } }
      else if (mode === 'code') code.push(buf.join('\n'))
      if (mode) { mode = ''; buf = [] }
      else mode = line.slice(3).trim() === 'chart' ? 'chart' : 'code'
      continue
    }
    if (mode) { buf.push(line); continue }
    const h = line.match(/^#{1,3}\s+(.*)/)
    if (h && !title) { title = h[1].replace(/[*_`]/g, '').trim(); continue }
    const t = line.replace(/^[>#*\-\s]+/, '').replace(/[*_`]/g, '').trim()
    if (t) body.push(t)
  }
  return { title, body: body.join('\n'), code: code.join('\n'), charts }
}

const pptx = new pptxgen()
pptx.defineLayout({ name: '16x9', width: 13.33, height: 7.5 })
pptx.layout = '16x9'

for (const slide of deck.slides) {
  const { title, body, code, charts } = extract(slide.raw)
  const s = pptx.addSlide()
  if (title) s.addText(title, { x: 0.6, y: 0.5, w: 12, h: 1, fontSize: 32, bold: true })
  if (body) s.addText(body, { x: 0.6, y: 1.7, w: 12, h: code || charts.length ? 2 : 5, fontSize: 18, valign: 'top' })
  let y = body ? 3.8 : 1.7
  if (code) { s.addText(code, { x: 0.6, y, w: 12, h: 3, fontFace: 'Courier New', fontSize: 14, color: '333333', fill: { color: 'F4F4F4' }, valign: 'top' }); y += 3.2 }
  for (const c of charts) {
    if (!c.data?.length) continue
    s.addChart('bar', [{ name: c.title ?? 'data', labels: c.data.map((d) => String(d[0])), values: c.data.map((d) => d[1]) }],
      { x: 0.6, y, w: 12, h: 3, showTitle: !!c.title, title: c.title, chartColors: ['CC785C'] })
    y += 3.2
  }
  if (slide.notes) s.addNotes(slide.notes)
}

await pptx.writeFile({ fileName: 'deck.pptx' })
console.log(`Wrote deck.pptx (${deck.slides.length} slides)`)
