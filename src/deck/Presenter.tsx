import { useEffect, useRef, useState } from 'react'
import type { Slide } from './parse.ts'

/** Scaled, faithful slide preview at an arbitrary pixel width (virtual page = 1160px). */
function Preview({ html, width }: { html: string; width: number }) {
  return (
    <div className="pv" style={{ width, height: (width * 9) / 16 }}>
      <div className="pv-page" style={{ transform: `scale(${width / 1160})` }}>
        <div className="slide" dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    </div>
  )
}

function clock(sec: number) {
  const m = Math.floor(sec / 60), s = sec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/** Second-window presenter view — current + next slide, notes, elapsed timer, synced via BroadcastChannel. */
export function Presenter({ slides, html }: { slides: Slide[]; html: string[] }) {
  const [i, setI] = useState(0)
  const [total, setTotal] = useState(html.length)
  const [elapsed, setElapsed] = useState(0)
  const chRef = useRef<BroadcastChannel | null>(null)
  const nav = (delta: number) => chRef.current?.postMessage({ kind: 'nav', delta })

  useEffect(() => {
    const ch = new BroadcastChannel('deckcode')
    chRef.current = ch
    ch.onmessage = (e) => {
      if (e.data.kind === 'state') { setI(e.data.i); setTotal(e.data.total) }
    }
    ch.postMessage({ kind: 'hello' })
    document.title = 'Presenter · DeckCode'
    return () => ch.close()
  }, [])
  useEffect(() => {
    const t = setInterval(() => setElapsed((e) => e + 1), 1000)
    return () => clearInterval(t)
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (['ArrowRight', 'ArrowDown', ' ', 'PageDown'].includes(e.key)) { e.preventDefault(); nav(1) }
      else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); nav(-1) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const next = slides[i + 1]

  return (
    <div className="presenter">
      <div className="pv-head">
        <span className="pv-clock">{clock(elapsed)}</span>
        <span className="pv-count"><b>{i + 1}</b> / {total}</span>
        <button className="pv-reset" onClick={() => setElapsed(0)}>reset timer</button>
      </div>

      <div className="pv-main">
        <div className="pv-current">
          <div className="pv-label">Now</div>
          <Preview html={html[i]} width={680} />
        </div>
        <div className="pv-side">
          <div className="pv-label">Next</div>
          {next ? <Preview html={html[i + 1]} width={320} /> : <div className="pv-end">End of deck</div>}
          <div className="pv-label" style={{ marginTop: '1.2rem' }}>Notes</div>
          <div className="pv-notes">{slides[i]?.notes || <em>No notes for this slide.</em>}</div>
        </div>
      </div>

      <div className="pv-controls">
        <button onClick={() => nav(-1)}>← Prev</button>
        <button onClick={() => nav(1)}>Next →</button>
      </div>
    </div>
  )
}
