import { useEffect, useMemo, useState } from 'react'
// deck.md is the bundled 'current' deck; ?raw imports it as a string (Vite HMR reloads on edit).
// Library decks carry their own markdown in localStorage and open via ?deck=<id>.
import deckSource from '../deck.md?raw'
import { parseDeck } from './deck/parse.ts'
import { getRenderer } from './deck/highlight.ts'
import { Deck } from './deck/Deck.tsx'
import { applyUi, getUiPref } from './deck/ui-theme.ts'
import { Presenter } from './deck/Presenter.tsx'
import { Shell } from './deck/Shell.tsx'
import { SharePage } from './shell/SharePage.tsx'
import { AuthApp, normalizeScreen } from './auth/AuthApp.tsx'
import { currentAccount } from './auth/session.ts'
import { upsertDeck, getDeck } from './deck/library.ts'

const STEP_RE = /\n?[ \t]*<!--\s*step\s*-->[ \t]*\n?/

// Which deck to open: ?deck=<id>. 'current' (or missing/unknown) → the bundled deck.md.
function resolveSource(): { id: string; source: string } {
  const id = new URLSearchParams(location.search).get('deck') || 'current'
  const rec = id !== 'current' ? getDeck(id) : undefined
  return rec?.source ? { id, source: rec.source } : { id: 'current', source: deckSource }
}

// Top-level route pick. Auth screens and read-only share links are reachable signed out;
// everything else needs a session, and an account mid-signup is sent back to finish it.
export function App() {
  const params = new URLSearchParams(location.search)

  useEffect(() => {
    document.documentElement.dataset.theme = localStorage.getItem('dc:theme') || 'dark-technical'
    applyUi(getUiPref())
  }, [])

  if (params.has('share')) return <SharePage />
  if (params.has('auth')) return <AuthApp initial={normalizeScreen(params.get('auth'))} />

  // Verification is no longer a hard gate: the server owns `verified`, and only an emailed code
  // can set it, so blocking here would strand anyone whose mail is slow behind a wall the client
  // is not allowed to open. Signing in and finishing onboarding are still required.
  const account = currentAccount()
  const gate = !account ? 'login' : !account.onboarded ? 'onboarding' : null
  if (gate) {
    location.replace(`?auth=${gate}`)
    return null
  }

  if (params.has('view')) return <Shell initialView={params.get('view') || 'dashboard'} />
  return <DeckApp />
}

function DeckApp() {
  const { id: deckId, source } = useMemo(resolveSource, [])
  const deck = useMemo(() => parseDeck(source), [source])
  // html[] = rendered slides (each step wrapped in .step); steps[] = extra reveal steps per slide
  const [html, setHtml] = useState<string[] | null>(null)
  const [steps, setSteps] = useState<number[]>([])

  useEffect(() => {
    document.documentElement.dataset.theme = localStorage.getItem('dc:theme') || deck.frontmatter.theme || 'dark-technical'
    applyUi(getUiPref())
    if (deck.frontmatter.title) document.title = deck.frontmatter.title
    // Brand kit: frontmatter can override any brand token (primary, bg, fg, font-head, …).
    const BRAND: Record<string, string> = {
      primary: '--primary', bg: '--bg', surface: '--surface', fg: '--fg', hairline: '--hairline',
      'font-head': '--font-head', 'font-body': '--font-body',
    }
    for (const [key, cssVar] of Object.entries(BRAND)) {
      if (deck.frontmatter[key]) document.documentElement.style.setProperty(cssVar, deck.frontmatter[key])
    }
    // Keep the open deck's library entry fresh (title/theme/slide count) so the list stays accurate.
    upsertDeck({
      id: deckId,
      title: deck.frontmatter.title || 'Untitled deck',
      theme: deck.frontmatter.theme || 'dark-technical',
      slides: deck.slides.length,
      ...(deckId !== 'current' ? { source } : {}),
    })
    getRenderer().then((render) => {
      const built = deck.slides.map((s) => {
        const parts = s.raw.split(STEP_RE)
        return {
          html: parts.map((p) => `<div class="step">${render(p)}</div>`).join(''),
          steps: parts.length - 1,
        }
      })
      setHtml(built.map((b) => b.html))
      setSteps(built.map((b) => b.steps))
    })
  }, [])

  const params = new URLSearchParams(location.search)

  if (!html) return null

  // Presenter view — a synced second window (opened from the toolbar).
  if (params.has('presenter')) {
    return <Presenter slides={deck.slides} html={html} />
  }

  // /?print → all slides stacked, one per page, for browser Ctrl-P → PDF.
  if (params.has('print')) {
    return (
      <div className="stage">
        {html.map((h, n) => (
          <div key={n} className="slide print-slide" dangerouslySetInnerHTML={{ __html: h }} />
        ))}
      </div>
    )
  }

  return <Deck slides={deck.slides} html={html} steps={steps} fit={deck.frontmatter.fit === 'true'} source={source} deckId={deckId} plan={deck.frontmatter.plan || 'free'} title={deck.frontmatter.title || 'Untitled deck'} />
}
