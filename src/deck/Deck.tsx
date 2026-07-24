import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, CSSProperties } from 'react'
import type { Slide } from './parse.ts'
import { askAI, type AiAction } from '../ai/client.ts'
import { renderChart, type ChartSpec } from './charts.ts'
import { renderEmbedSVG } from '../shell/embed.ts'
import { Editor } from './Editor.tsx'
import { applyUi, getUiPref, resolveUi, type UiPref } from './ui-theme.ts'
import { isFav, toggleFav } from './library.ts'
import QRCode from 'qrcode'

// Mermaid is heavy — lazy-load it only when a slide actually has a diagram.
let mermaidP: Promise<typeof import('mermaid').default> | null = null
function getMermaid() {
  if (!mermaidP) mermaidP = import('mermaid').then((m) => {
    m.default.initialize({ startOnLoad: false, theme: 'dark', securityLevel: 'strict' })
    return m.default
  })
  return mermaidP
}

function hashIndex(len: number): number {
  const n = parseInt(location.hash.slice(1), 10)
  return Number.isFinite(n) ? Math.min(Math.max(n - 1, 0), len - 1) : 0
}

function slideMeta(raw: string) {
  const h = raw.match(/^(#{1,6})\s+(.+)$/m)
  return {
    title: h ? h[2].replace(/[*_`]/g, '').trim() : 'Untitled',
    hasCode: /```/.test(raw),
  }
}

function openPresenter() {
  window.open(location.pathname + '?presenter=1' + location.hash, 'deckcode-presenter', 'width=1180,height=720')
}

type View = 'slide' | 'grid'

const THEMES = [
  { id: 'dark-technical', name: 'Dark Technical', bg: '#0b0d12' },
  { id: 'anthropic', name: 'Editorial Cream', bg: '#faf9f5' },
  { id: 'light-editorial', name: 'Light Editorial', bg: '#fbfaf7' },
]

export function Deck({ slides, html, steps, fit, source, deckId, plan, title: deckTitle }: { slides: Slide[]; html: string[]; steps: number[]; fit: boolean; source: string; deckId: string; plan: string; title: string }) {
  const cls = (n: number, extra = '') => `slide${extra}${slides[n].layout ? ` layout-${slides[n].layout}` : ''}`
  const [i, setI] = useState(() => hashIndex(html.length))
  const [clicks, setClicks] = useState(0)
  const [view, setView] = useState<View>(() => (localStorage.getItem('dc:view') as View) || 'slide')
  const [sidebar, setSidebar] = useState(() => localStorage.getItem('dc:sidebar') !== '0')
  const [hideUI, setHideUI] = useState(false)
  const [fs, setFs] = useState(false)
  const [overflow, setOverflow] = useState(false)
  const [help, setHelp] = useState(false)
  const [palette, setPalette] = useState(false)
  const [ai, setAi] = useState(false)
  const [phone, setPhone] = useState(false)
  const [editing, setEditing] = useState(false)
  const [annot, setAnnot] = useState<'off' | 'pen' | 'spot'>('off')
  const [ui, setUi] = useState<UiPref>(() => getUiPref())

  // topbar
  const [menu, setMenu] = useState<null | 'appearance' | 'more' | 'notif' | 'share'>(null)
  const [title, setTitle] = useState(() => localStorage.getItem('dc:title') || deckTitle)
  const [fav, setFav] = useState(() => isFav(deckId))
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'dark-technical')
  const [copied, setCopied] = useState(false)
  const [shareQr, setShareQr] = useState('')

  const stageRef = useRef<HTMLDivElement>(null)
  const slideRef = useRef<HTMLDivElement>(null)
  const chanRef = useRef<BroadcastChannel | null>(null)
  const clickerRef = useRef<WebSocket | null>(null)
  const chartTimers = useRef<number[]>([])
  const annotStore = useRef(new Map<number, string>())
  const [annotClear, setAnnotClear] = useState(0)

  const meta = useMemo(() => slides.map((s) => slideMeta(s.raw)), [slides])
  const stepsOf = useCallback((n: number) => steps[n] ?? 0, [steps])
  const go = useCallback((n: number) => setI(Math.min(Math.max(n, 0), html.length - 1)), [html.length])

  // Builds: advance reveals the next step before moving to the next slide.
  const advance = useCallback(() => {
    if (clicks < stepsOf(i)) setClicks((c) => c + 1)
    else if (i < html.length - 1) { setI(i + 1); setClicks(0) }
  }, [i, clicks, stepsOf, html.length])
  const retreat = useCallback(() => {
    if (clicks > 0) setClicks((c) => c - 1)
    else if (i > 0) { const p = i - 1; setI(p); setClicks(stepsOf(p)) }
  }, [i, clicks, stepsOf])
  const jump = useCallback((n: number) => { go(n); setClicks(0) }, [go])

  const toggleFull = () =>
    document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
  const atStart = i === 0 && clicks === 0
  const atEnd = i === html.length - 1 && clicks >= stepsOf(i)

  useEffect(() => { history.replaceState(null, '', `#${i + 1}`) }, [i])
  useEffect(() => { localStorage.setItem('dc:view', view) }, [view])
  useEffect(() => { localStorage.setItem('dc:sidebar', sidebar ? '1' : '0') }, [sidebar])
  useEffect(() => {
    applyUi(ui); localStorage.setItem('dc:ui', ui)
    if (ui !== 'system') return
    const m = window.matchMedia('(prefers-color-scheme: dark)')
    const on = () => applyUi('system')
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [ui])
  useEffect(() => { localStorage.setItem('dc:title', title); document.title = title }, [title])
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('dc:theme', theme) }, [theme])

  useEffect(() => {
    const onHash = () => setI(hashIndex(html.length))
    const onFs = () => setFs(!!document.fullscreenElement)
    window.addEventListener('hashchange', onHash)
    document.addEventListener('fullscreenchange', onFs)
    return () => {
      window.removeEventListener('hashchange', onHash)
      document.removeEventListener('fullscreenchange', onFs)
    }
  }, [html.length])

  // Reveal steps up to `clicks` (layout effect avoids a flash of hidden content).
  useLayoutEffect(() => {
    const el = slideRef.current
    if (!el) return
    el.querySelectorAll<HTMLElement>('.step').forEach((s, idx) => s.classList.toggle('revealed', idx <= clicks))
  }, [clicks, i, view, html])

  // Overflow: warn (badge) or, when `fit` is on, scale the slide to fit.
  // ResizeObserver re-measures when async content (mermaid/charts) changes the height.
  useEffect(() => {
    if (view !== 'slide') { setOverflow(false); return }
    const st = stageRef.current, sl = slideRef.current
    if (!st || !sl) return
    const measure = () => {
      sl.style.transform = ''
      const cs = getComputedStyle(st)
      const avail = st.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)
      const over = sl.scrollHeight > avail + 1
      if (fit && over) { sl.style.transform = `scale(${Math.max(avail / sl.scrollHeight, 0.4)})`; setOverflow(false) }
      else setOverflow(over)
    }
    const ro = new ResizeObserver(measure)
    ro.observe(sl); ro.observe(st)
    return () => ro.disconnect()
  }, [i, clicks, view, html, fit])

  // Render any ```mermaid diagrams on the active slide.
  useEffect(() => {
    if (view !== 'slide') return
    const el = stageRef.current
    if (!el) return
    const nodes = el.querySelectorAll<HTMLElement>('.mermaid:not([data-processed])')
    if (nodes.length) getMermaid().then((m) => m.run({ nodes: Array.from(nodes) }).catch(() => {}))
  }, [i, clicks, view, html])

  // Render live-data ```chart blocks on the active slide (fetch + optional refresh).
  useEffect(() => {
    if (view !== 'slide') return
    const el = stageRef.current
    if (!el) return
    el.querySelectorAll<HTMLElement>('.chart:not([data-done])').forEach((node) => {
      node.dataset.done = '1'
      let spec: ChartSpec
      try { spec = JSON.parse(node.dataset.spec || '{}') }
      catch { node.innerHTML = '<div class="chart-err">Invalid chart spec</div>'; return }
      renderChart(node, spec)
      if (spec.src && spec.refresh) {
        chartTimers.current.push(window.setInterval(() => renderChart(node, spec), spec.refresh * 1000))
      }
    })
    // ```sheetchart blocks: a live chart bound to a Sheets range (read from localStorage).
    el.querySelectorAll<HTMLElement>('.sheetchart:not([data-done])').forEach((node) => {
      node.dataset.done = '1'
      try { node.innerHTML = renderEmbedSVG(JSON.parse(node.dataset.spec || '{}')) }
      catch { node.innerHTML = '<div class="embed embed-note">Invalid chart spec</div>' }
    })
    return () => { chartTimers.current.forEach(clearInterval); chartTimers.current = [] }
  }, [i, clicks, view, html])

  // ---- presenter sync (BroadcastChannel). Refs keep the channel handler stable. ----
  const navRef = useRef({ advance, retreat, jump })
  navRef.current = { advance, retreat, jump }
  const stateRef = useRef({ i, clicks, total: html.length })
  stateRef.current = { i, clicks, total: html.length }
  useEffect(() => {
    const ch = new BroadcastChannel('deckcode')
    chanRef.current = ch
    ch.onmessage = (e) => {
      const m = e.data
      if (m.kind === 'hello') ch.postMessage({ kind: 'state', ...stateRef.current })
      else if (m.kind === 'nav') m.delta > 0 ? navRef.current.advance() : navRef.current.retreat()
      else if (m.kind === 'goto') navRef.current.jump(m.i)
    }
    return () => ch.close()
  }, [])
  useEffect(() => {
    chanRef.current?.postMessage({ kind: 'state', i, clicks, total: html.length })
  }, [i, clicks, html.length])

  // Phone remote: receive nav events relayed by the dev-server WS.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    let ws: WebSocket | null = null
    try {
      ws = new WebSocket(`ws://${location.host}/clicker`)
      clickerRef.current = ws
      ws.onmessage = (e) => {
        try { const m = JSON.parse(e.data); if (m.kind === 'nav') m.delta > 0 ? navRef.current.advance() : navRef.current.retreat() } catch { /* ignore */ }
      }
    } catch { /* clicker unavailable */ }
    return () => ws?.close()
  }, [])
  // Send position to the phone remote.
  useEffect(() => {
    const ws = clickerRef.current
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ kind: 'pos', i: i + 1, total: html.length }))
  }, [i, html.length])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') { if (e.key === 'Escape') (e.target as HTMLElement).blur(); return }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault(); setPalette((p) => !p); setHelp(false); return
      }
      if (palette || help || ai || phone || editing || menu) { if (e.key === 'Escape') { setPalette(false); setHelp(false); setAi(false); setPhone(false); setEditing(false); setMenu(null) }; return }
      switch (e.key) {
        case 'ArrowRight': case 'ArrowDown': case ' ': case 'PageDown':
          e.preventDefault(); view === 'grid' ? setView('slide') : advance(); break
        case 'ArrowLeft': case 'ArrowUp': case 'PageUp':
          e.preventDefault(); retreat(); break
        case 'Home': jump(0); break
        case 'End': jump(html.length - 1); break
        case 'g': case 'G': setView((v) => (v === 'grid' ? 'slide' : 'grid')); break
        case 's': case 'S': setSidebar((s) => !s); break
        case 'f': case 'F': toggleFull(); break
        case 'h': case 'H': setHideUI((h) => !h); break
        case 'p': case 'P': openPresenter(); break
        case 'a': case 'A': setAnnot((m) => (m === 'off' ? 'pen' : m === 'pen' ? 'spot' : 'off')); break
        case 'c': case 'C': if (annot !== 'off') { annotStore.current.delete(i); setAnnotClear((x) => x + 1) } break
        case '?': setHelp((h) => !h); break
        case 'Escape': setView('slide'); break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [advance, retreat, jump, view, html.length, palette, help, ai, phone, editing, menu, annot, i])

  const pick = (n: number) => { jump(n); setView('slide'); setPalette(false) }

  // Notifications are derived from real deck state, not a mock feed.
  const notes = useMemo(() => {
    const list: { id: string; text: string; warn?: boolean }[] = [
      { id: 'count', text: `This deck has ${html.length} slides.` },
    ]
    if (plan !== 'pro') list.push({ id: 'plan', text: 'Free plan — a “Made with DeckCode” watermark shows while presenting.', warn: true })
    const code = meta.filter((m) => m.hasCode).length
    if (code) list.push({ id: 'code', text: `${code} slide${code > 1 ? 's' : ''} contain live code blocks.` })
    return list
  }, [html.length, plan, meta])

  const toggle = (m: typeof menu) => { setCopied(false); setMenu((cur) => (cur === m ? null : m)) }
  const copyLink = () => { navigator.clipboard.writeText(location.href); setCopied(true) }
  const openShare = async () => {
    setCopied(false); setMenu('share')
    try { setShareQr(await QRCode.toDataURL(location.href, { margin: 1, width: 160 })) } catch { setShareQr('') }
  }
  const exportPdf = () => { window.open(location.pathname + '?print' + location.hash, '_blank'); setMenu(null) }
  const exportMd = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([source], { type: 'text/markdown' }))
    a.download = (title || 'deck').trim().replace(/\s+/g, '-').toLowerCase() + '.md'
    a.click(); URL.revokeObjectURL(a.href); setMenu(null)
  }

  // Run button on ```run blocks → execute in a WebContainer, stream output.
  const onStageClick = async (e: ReactMouseEvent) => {
    const btn = (e.target as HTMLElement).closest('.run-btn')
    if (!btn) return
    const box = btn.closest<HTMLElement>('.runnable')!
    const out = box.querySelector<HTMLElement>('.run-out')!
    out.hidden = false
    out.textContent = 'Booting WebContainer…'
    try {
      const { runNode } = await import('./webcontainer.ts')
      let first = true
      await runNode(box.dataset.code || '', (chunk) => {
        if (first) { out.textContent = ''; first = false }
        out.textContent += chunk
        out.scrollTop = out.scrollHeight
      })
    } catch (err) {
      out.textContent = 'Error: ' + (err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className={`deck${hideUI ? ' hide-ui' : ''}`}>
      <header className="topbar">
        <div className="tb-lead">
          <span className="tb-home">
            <span className="tb-mark" aria-hidden="true"><IconSpike /></span>
            <button className="tb-back" onClick={() => { location.href = '?view=library' }} title="Back to library" aria-label="Back to library"><IconArrowLeft /></button>
          </span>
          <input
            className="deck-title" value={title} aria-label="Deck name" spellCheck={false}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
          />
        </div>
        <div className="tb-actions">
          <button className={`tb-btn${menu === 'appearance' ? ' on' : ''}`} onClick={() => toggle('appearance')} title="Background & appearance" aria-label="Background and appearance"><IconDroplet /></button>
          <button className={`tb-btn${menu === 'more' ? ' on' : ''}`} onClick={() => toggle('more')} title="More options" aria-label="More options"><IconMore /></button>
          <button className={`tb-btn tb-bell${menu === 'notif' ? ' on' : ''}`} onClick={() => toggle('notif')} title="Notifications" aria-label={`Notifications (${notes.length})`}>
            <IconBell />{notes.length > 0 && <span className="tb-badge">{notes.length}</span>}
          </button>
          <button className={`tb-btn${fav ? ' fav-on' : ''}`} onClick={() => { toggleFav(deckId); setFav((f) => !f) }} title={fav ? 'Remove from favourites' : 'Add to favourites'} aria-label="Favourite" aria-pressed={fav}><IconStar filled={fav} /></button>
          <button className="tb-share" onClick={openShare} title="Share this deck"><IconShare /><span>Share</span></button>
        </div>

        {menu && <div className="tb-scrim" onClick={() => setMenu(null)} />}

        {menu === 'appearance' && (
          <div className="tb-pop tb-pop-appear">
            <div className="pop-eyebrow">Background</div>
            {THEMES.map((t) => (
              <button key={t.id} className={`pop-row${theme === t.id ? ' sel' : ''}`} onClick={() => setTheme(t.id)}>
                <span className="swatch" style={{ background: t.bg }} />
                <span className="pop-label">{t.name}</span>
                {theme === t.id && <IconCheck />}
              </button>
            ))}
            <div className="pop-sep" />
            <div className="pop-eyebrow">Interface</div>
            {UI_MODES.map((m) => (
              <button key={m.id} className={`pop-row${ui === m.id ? ' sel' : ''}`} onClick={() => setUi(m.id)}>
                <m.icon />
                <span className="pop-label">{m.name}</span>
                {ui === m.id && <IconCheck />}
              </button>
            ))}
          </div>
        )}

        {menu === 'more' && (
          <div className="tb-pop tb-pop-more">
            <button className="pop-row" onClick={exportPdf}><IconPdf /><span className="pop-label">Export to PDF…</span></button>
            <button className="pop-row" onClick={exportMd}><IconDownload /><span className="pop-label">Download Markdown</span></button>
            <button className="pop-row" onClick={copyLink}><IconLink /><span className="pop-label">{copied ? 'Link copied ✓' : 'Copy deck link'}</span></button>
            <div className="pop-sep" />
            <button className="pop-row" onClick={() => { openPresenter(); setMenu(null) }}><IconPresenter /><span className="pop-label">Open presenter</span></button>
          </div>
        )}

        {menu === 'notif' && (
          <div className="tb-pop tb-pop-notif">
            <div className="pop-eyebrow">Notifications</div>
            {notes.length === 0 && <div className="pop-empty">You’re all caught up.</div>}
            {notes.map((n) => (
              <div key={n.id} className={`note${n.warn ? ' warn' : ''}`}>
                <span className="note-dot" /><span className="note-text">{n.text}</span>
              </div>
            ))}
          </div>
        )}

        {menu === 'share' && (
          <div className="tb-pop tb-pop-share">
            <div className="pop-eyebrow">Share this deck</div>
            <div className="share-row">
              <input className="share-link" readOnly value={location.href} onFocus={(e) => e.target.select()} aria-label="Deck link" />
              <button className="share-copy" onClick={copyLink}>{copied ? 'Copied' : 'Copy'}</button>
            </div>
            {shareQr && <img className="share-qr" src={shareQr} width={160} height={160} alt="QR code linking to this deck" />}
            <p className="share-hint">Anyone with the link can open the live deck.</p>
          </div>
        )}
      </header>
      <div className="progress"><span style={{ width: `${((i + 1) / html.length) * 100}%` }} /></div>
      <span className="sr-only" aria-live="polite">Slide {i + 1} of {html.length}</span>

      <div className="workspace">
        <aside className={`sidebar${sidebar ? '' : ' closed'}`} aria-hidden={!sidebar}>
          <div className="sidebar-head">
            <span className="brand"><IconSpike /><span className="brand-name">DeckCode</span></span>
            <button className="tb-btn" onClick={() => setSidebar(false)} title="Collapse sidebar (S)" aria-label="Collapse sidebar">
              <IconSidebar />
            </button>
          </div>
          <div className="sidebar-eyebrow">Slides</div>
          <div className="sidebar-list">
            {meta.map((m, n) => (
              <button key={n} className={`slide-item${n === i ? ' active' : ''}`} onClick={() => jump(n)}>
                <div className="snap">
                  <div className="snap-page">
                    <div className={cls(n)} dangerouslySetInnerHTML={{ __html: html[n] }} />
                  </div>
                </div>
                <div className="slide-item-label">
                  <span className="slide-num">{String(n + 1).padStart(2, '0')}</span>
                  <span className="slide-name">{m.title}</span>
                  {m.hasCode && <span className="slide-code" title="contains code">{'{ }'}</span>}
                </div>
              </button>
            ))}
          </div>
        </aside>

        <main className="main">
          {view === 'grid' ? (
            <div className="grid">
              {html.map((h, n) => (
                <div key={n} className={`grid-cell${n === i ? ' active' : ''}`} onClick={() => jump(n)}>
                  <div className={cls(n, ' thumb')} dangerouslySetInnerHTML={{ __html: h }} />
                  <span className="num">{n + 1}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="stage" ref={stageRef} onClick={onStageClick} role="group" aria-roledescription="slide" aria-label={`Slide ${i + 1} of ${html.length}: ${meta[i].title}`}>
              <div key={i} ref={slideRef} className={cls(i)} dangerouslySetInnerHTML={{ __html: html[i] }} />
              {annot !== 'off' && <Annot key={`${i}-${annotClear}`} mode={annot} slideKey={i} store={annotStore} />}
            </div>
          )}
        </main>
      </div>

      <div className="toolbar">
        <div className="tb-group">
          <button className={`tb-btn${sidebar ? ' on' : ''}`} onClick={() => setSidebar((s) => !s)} title="Toggle sidebar (S)" aria-label="Toggle sidebar">
            <IconSidebar />
          </button>
          <span className="tb-counter"><b>{String(i + 1).padStart(2, '0')}</b> / {String(html.length).padStart(2, '0')}</span>
          {overflow && (
            <span className="overflow-badge" title="Content overflows the slide — it will be clipped when presenting">
              <IconWarn /> overflow
            </span>
          )}
        </div>

        <div className="tb-group center">
          <button className="tb-btn tb-nav" onClick={retreat} disabled={atStart} title="Previous (←)" aria-label="Previous">
            <IconPrev />
          </button>
          <button className="tb-btn tb-nav" onClick={() => (view === 'grid' ? setView('slide') : advance())} disabled={atEnd && view !== 'grid'} title="Next (→)" aria-label="Next">
            <IconNext />
          </button>
        </div>

        <div className="tb-group">
          <button className="tb-btn" onClick={() => setPalette(true)} title="Jump to slide (Cmd/Ctrl-K)" aria-label="Command palette">
            <IconSearch />
          </button>
          <button className="tb-btn" onClick={openPresenter} title="Presenter mode (P)" aria-label="Open presenter mode">
            <IconPresenter />
          </button>
          {import.meta.env.DEV && (
            <button className="tb-btn" onClick={() => setAi(true)} title="AI actions on this slide" aria-label="AI actions">
              <IconSparkle />
            </button>
          )}
          {import.meta.env.DEV && (
            <button className="tb-btn" onClick={() => setPhone(true)} title="Control from your phone" aria-label="Phone remote">
              <IconPhone />
            </button>
          )}
          {import.meta.env.DEV && (
            <button className="tb-btn" onClick={() => setEditing(true)} title="Edit deck (split editor)" aria-label="Edit deck">
              <IconEdit />
            </button>
          )}
          <div className="tb-seg" role="group" aria-label="View mode">
            <button className={`tb-btn${view === 'slide' ? ' on' : ''}`} onClick={() => setView('slide')} title="Slide view" aria-label="Slide view">
              <IconSlideView />
            </button>
            <button className={`tb-btn${view === 'grid' ? ' on' : ''}`} onClick={() => setView('grid')} title="Grid view (G)" aria-label="Grid view">
              <IconGrid />
            </button>
          </div>
          <span className="tb-divider" />
          <button className="tb-btn" onClick={() => setUi((u) => (u === 'system' ? 'light' : u === 'light' ? 'dark' : 'system'))} title={`Interface: ${ui} (click to cycle)`} aria-label={`Interface: ${ui}. Cycle system, light, dark`}>
            {ui === 'system' ? <IconMonitor /> : resolveUi(ui) === 'light' ? <IconMoon /> : <IconSun />}
          </button>
          <button className={`tb-btn${annot !== 'off' ? ' on' : ''}`} onClick={() => setAnnot((m) => (m === 'off' ? 'pen' : m === 'pen' ? 'spot' : 'off'))} title={`Annotate: ${annot} (A)`} aria-label="Annotate">
            <IconPen />
          </button>
          <button className="tb-btn" onClick={toggleFull} title="Fullscreen (F)" aria-label="Toggle fullscreen">
            {fs ? <IconExitFull /> : <IconFull />}
          </button>
          <button className="tb-btn" onClick={() => setHelp(true)} title="Shortcuts (?)" aria-label="Keyboard shortcuts">
            <IconHelp />
          </button>
          <button className="tb-btn" onClick={() => setHideUI(true)} title="Hide UI (H)" aria-label="Hide interface">
            <IconHide />
          </button>
        </div>
      </div>

      {hideUI && (
        <button className="reveal-hint" onClick={() => setHideUI(false)} title="Show UI (H)" aria-label="Show interface">
          <IconChevronUp />
        </button>
      )}

      {palette && <Palette items={meta.map((m, n) => ({ n, title: m.title }))} onPick={pick} onClose={() => setPalette(false)} />}
      {help && <HelpOverlay onClose={() => setHelp(false)} />}
      {ai && <AiPanel slide={slides[i].raw} title={meta[i].title} index={i + 1} onClose={() => setAi(false)} />}
      {phone && <PhonePanel onClose={() => setPhone(false)} />}
      {editing && <Editor source={source} deckId={deckId} onClose={() => setEditing(false)} />}
      {plan !== 'pro' && <div className="watermark" aria-hidden="true">✳ Made with DeckCode</div>}
    </div>
  )
}

function PhonePanel({ onClose }: { onClose: () => void }) {
  const [url, setUrl] = useState('')
  const [qr, setQr] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    fetch('/api/lan')
      .then((r) => r.json())
      .then(async (d: { url: string }) => { setUrl(d.url); setQr(await QRCode.toDataURL(d.url, { margin: 1, width: 220 })) })
      .catch(() => setError('Remote is available in `npm run dev` only.'))
  }, [])
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="phone-card" onMouseDown={(e) => e.stopPropagation()}>
        <div className="eyebrow">Phone remote</div>
        {error && <p className="ai-error">{error}</p>}
        {qr && <img src={qr} alt="QR code to open the remote" width={220} height={220} />}
        {url && <code className="phone-url">{url}</code>}
        <p className="ai-muted">Scan on a phone on the same Wi-Fi to control the deck.</p>
      </div>
    </div>
  )
}

const AI_ACTIONS: { key: AiAction; label: string }[] = [
  { key: 'rewrite', label: 'Rewrite' },
  { key: 'notes', label: 'Speaker notes' },
  { key: 'critique', label: 'Critique' },
  { key: 'design', label: 'Design pass' },
]

function AiPanel({ slide, title, index, onClose }: { slide: string; title: string; index: number; onClose: () => void }) {
  const [action, setAction] = useState<AiAction | null>(null)
  const [loading, setLoading] = useState(false)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [applied, setApplied] = useState(false)

  const run = async (a: AiAction) => {
    setAction(a); setLoading(true); setText(''); setError(''); setCopied(false); setApplied(false)
    try { setText(await askAI(a, slide)) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setLoading(false) }
  }

  const canApply = action === 'rewrite' || action === 'notes'
  const apply = async () => {
    const payload = action === 'rewrite' ? { index, body: text } : { index, notes: text }
    try { await fetch('/api/deck', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }); setApplied(true) }
    catch { setError('Apply failed') }
  }

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="ai-panel" onMouseDown={(e) => e.stopPropagation()}>
        <div className="ai-head">
          <span className="eyebrow">AI</span>
          <span className="ai-title">{title}</span>
        </div>
        <div className="ai-actions">
          {AI_ACTIONS.map((a) => (
            <button key={a.key} className={action === a.key ? 'on' : ''} onClick={() => run(a.key)} disabled={loading}>
              {a.label}
            </button>
          ))}
        </div>
        <div className="ai-body">
          {!action && <p className="ai-muted">Pick an action to run it on this slide.</p>}
          {loading && <p className="ai-muted"><span className="ai-spin" />Thinking…</p>}
          {error && <p className="ai-error">{error}</p>}
          {!loading && text && <div className="ai-result">{text}</div>}
        </div>
        <div className="ai-foot">
          {text && !loading && canApply && (
            <button className="ai-apply" onClick={apply}>{applied ? 'Applied ✓ (deck reloads)' : `Apply to slide ${index}`}</button>
          )}
          {text && !loading && (
            <button onClick={() => { navigator.clipboard.writeText(text); setCopied(true) }}>
              {copied ? 'Copied ✓' : 'Copy'}
            </button>
          )}
          <button onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  )
}

function Palette({ items, onPick, onClose }: {
  items: { n: number; title: string }[]
  onPick: (n: number) => void
  onClose: () => void
}) {
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const filtered = items.filter(
    (it) => it.title.toLowerCase().includes(q.toLowerCase()) || String(it.n + 1).includes(q),
  )
  const clamped = Math.min(sel, Math.max(filtered.length - 1, 0))
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="palette-card" onMouseDown={(e) => e.stopPropagation()}>
        <input
          autoFocus
          placeholder="Jump to slide…"
          value={q}
          onChange={(e) => { setQ(e.target.value); setSel(0) }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, filtered.length - 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)) }
            else if (e.key === 'Enter') { e.preventDefault(); if (filtered[clamped]) onPick(filtered[clamped].n) }
            else if (e.key === 'Escape') { e.preventDefault(); onClose() }
          }}
        />
        <div className="palette-list">
          {filtered.length === 0 && <div className="palette-empty">No matching slides</div>}
          {filtered.map((it, idx) => (
            <div key={it.n} className={`palette-row${idx === clamped ? ' sel' : ''}`} onMouseDown={() => onPick(it.n)}>
              <span className="n">{String(it.n + 1).padStart(2, '0')}</span>
              <span>{it.title}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function HelpOverlay({ onClose }: { onClose: () => void }) {
  const rows: [string, string][] = [
    ['→ / Space', 'Next (reveals builds)'],
    ['←', 'Previous'],
    ['Home / End', 'First / last slide'],
    ['G', 'Grid view'],
    ['S', 'Toggle sidebar'],
    ['F', 'Fullscreen'],
    ['P', 'Presenter mode'],
    ['A', 'Annotate (pen / spotlight)'],
    ['C', 'Clear annotation'],
    ['H', 'Hide interface'],
    ['Cmd/Ctrl-K', 'Jump to slide'],
    ['?', 'This help'],
  ]
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="help-card" onMouseDown={(e) => e.stopPropagation()}>
        <h3>Keyboard</h3>
        {rows.map(([k, v]) => (
          <div key={k} className="help-row"><span>{v}</span><kbd>{k}</kbd></div>
        ))}
      </div>
    </div>
  )
}

// Annotation layer over the active slide: freehand pen or a follow-cursor spotlight.
function Annot({ mode, slideKey, store }: { mode: 'pen' | 'spot'; slideKey: number; store: { current: Map<number, string> } }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const last = useRef({ x: 0, y: 0 })
  const [spot, setSpot] = useState({ x: -999, y: -999 })

  useEffect(() => {
    const c = ref.current
    if (!c) return
    const r = c.getBoundingClientRect()
    c.width = r.width; c.height = r.height
    const saved = store.current.get(slideKey) // restore prior strokes for this slide
    if (saved) { const img = new Image(); img.onload = () => c.getContext('2d')!.drawImage(img, 0, 0); img.src = saved }
  }, [slideKey, mode, store])

  if (mode === 'spot') {
    const move = (e: ReactPointerEvent) => {
      const r = e.currentTarget.getBoundingClientRect()
      setSpot({ x: e.clientX - r.left, y: e.clientY - r.top })
    }
    return <div className="spotlight" style={{ '--mx': `${spot.x}px`, '--my': `${spot.y}px` } as CSSProperties} onPointerMove={move} />
  }

  const at = (e: ReactPointerEvent) => {
    const r = ref.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const down = (e: ReactPointerEvent) => { drawing.current = true; last.current = at(e) }
  const draw = (e: ReactPointerEvent) => {
    if (!drawing.current) return
    const ctx = ref.current!.getContext('2d')!
    const p = at(e)
    ctx.strokeStyle = getComputedStyle(ref.current!).getPropertyValue('--primary').trim() || '#7c9cff'
    ctx.lineWidth = 3; ctx.lineCap = 'round'
    ctx.beginPath(); ctx.moveTo(last.current.x, last.current.y); ctx.lineTo(p.x, p.y); ctx.stroke()
    last.current = p
  }
  const up = () => { drawing.current = false; if (ref.current) store.current.set(slideKey, ref.current.toDataURL()) }
  return <canvas ref={ref} className="annot" onPointerDown={down} onPointerMove={draw} onPointerUp={up} onPointerLeave={up} />
}

/* ---- inline line icons (18px, stroke: currentColor) ---- */
function Svg({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  )
}
const IconSidebar = () => <Svg><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></Svg>
const IconPrev = () => <Svg><path d="M15 6l-6 6 6 6" /></Svg>
const IconNext = () => <Svg><path d="M9 6l6 6-6 6" /></Svg>
const IconGrid = () => <Svg><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></Svg>
const IconSlideView = () => <Svg><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 9h18" /></Svg>
const IconFull = () => <Svg><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></Svg>
const IconExitFull = () => <Svg><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /></Svg>
const IconHide = () => <Svg><path d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8" /><path d="M9.4 5.2A9.5 9.5 0 0112 5c5 0 9 4.5 9 7a12 12 0 01-2.2 3M6.1 6.1C3.8 7.5 2 9.9 2 12c0 2 4 7 10 7a9.7 9.7 0 004-.8" /></Svg>
const IconChevronUp = () => <Svg><path d="M6 15l6-6 6 6" /></Svg>
const IconSearch = () => <Svg><circle cx="11" cy="11" r="7" /><path d="M21 21l-4-4" /></Svg>
const IconHelp = () => <Svg><circle cx="12" cy="12" r="9" /><path d="M9.2 9.2a2.8 2.8 0 015.4 1c0 1.8-2.6 2.2-2.6 3.8" /><path d="M12 17.2v.01" /></Svg>
const IconWarn = () => <Svg><path d="M12 3l9 16H3z" /><path d="M12 10v4M12 17.5v.01" /></Svg>
const IconPresenter = () => <Svg><rect x="2" y="4" width="20" height="13" rx="2" /><path d="M8 21h8M12 17v4M10.5 8.5l3.5 2-3.5 2z" /></Svg>
const IconSparkle = () => <Svg><path d="M12 3l1.7 5.1L19 10l-5.3 1.9L12 17l-1.7-5.1L5 10l5.3-1.9z" /><path d="M19 15l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z" /></Svg>
const IconPhone = () => <Svg><rect x="7" y="2" width="10" height="20" rx="2.5" /><path d="M11 18h2" /></Svg>
const IconPen = () => <Svg><path d="M4 20h4L20 8l-4-4L4 16z" /><path d="M14 6l4 4" /></Svg>
const IconMoon = () => <Svg><path d="M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z" /></Svg>
const IconSun = () => <Svg><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4 12H2M22 12h-2M5 5l1.5 1.5M17.5 17.5L19 19M19 5l-1.5 1.5M6.5 17.5L5 19" /></Svg>
const IconMonitor = () => <Svg><rect x="3" y="4" width="18" height="13" rx="1.5" /><path d="M8 21h8M12 17v4" /></Svg>
// Defined after its icons (const declarations aren't hoisted).
const UI_MODES: { id: UiPref; name: string; icon: () => ReactNode }[] = [
  { id: 'system', name: 'System', icon: IconMonitor },
  { id: 'light', name: 'Light interface', icon: IconSun },
  { id: 'dark', name: 'Dark interface', icon: IconMoon },
]
const IconEdit = () => <Svg><path d="M4 20h4L18 10l-4-4L4 16z" /><path d="M13 5l4 4" /><path d="M14 20h6" /></Svg>
const IconDroplet = () => <Svg><path d="M12 3s6 6.4 6 11a6 6 0 01-12 0c0-4.6 6-11 6-11z" /></Svg>
const IconMore = () => <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>
const IconBell = () => <Svg><path d="M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 01-3.4 0" /></Svg>
const IconStar = ({ filled }: { filled?: boolean }) => (
  <svg viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 3l2.6 5.6 6.1.7-4.5 4.1 1.2 6-5.4-3-5.4 3 1.2-6L3.3 9.3l6.1-.7z" />
  </svg>
)
const IconShare = () => <Svg><path d="M4 12v7a1 1 0 001 1h14a1 1 0 001-1v-7" /><path d="M12 15V3M8 7l4-4 4 4" /></Svg>
const IconCheck = () => <Svg><path d="M5 12l4 4 10-10" /></Svg>
const IconPdf = () => <Svg><path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z" /><path d="M14 3v5h5" /></Svg>
const IconDownload = () => <Svg><path d="M12 3v12M8 11l4 4 4-4" /><path d="M5 21h14" /></Svg>
const IconLink = () => <Svg><path d="M9 15l6-6" /><path d="M11 7l1-1a3.5 3.5 0 015 5l-2 2" /><path d="M13 17l-1 1a3.5 3.5 0 01-5-5l2-2" /></Svg>
// DeckCode brand mark
const IconSpike = () => (
  <img className="spike" src="/logo.png" width="18" height="18" alt="" aria-hidden="true" />
)
const IconArrowLeft = () => <Svg><path d="M19 12H5M12 19l-7-7 7-7" /></Svg>
