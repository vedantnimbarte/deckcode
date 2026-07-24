import { useEffect, useState, type ReactNode, type ComponentType } from 'react'
import { Icon } from './icons.tsx'
import { LibraryPage } from './Library.tsx'
import { Dashboard, AiHub, Favourites, Folders, Shared, Settings, Billing } from './pages.tsx'
import { DocsApp } from '../docs/DocsApp.tsx'
import { SheetsApp } from '../sheets/SheetsApp.tsx'
import { DashApp } from '../dash/DashApp.tsx'
import { BoardsApp } from '../boards/BoardsApp.tsx'
import { CommandPalette } from '../shell/CommandPalette.tsx'
import { Tooltip } from '../shell/Tooltip.tsx'
import { UserMenu } from '../shell/UserMenu.tsx'
import { TeamsPage, useInviteRedemption } from '../shell/TeamsPage.tsx'

// Signed-in user comes from the session — re-exported so pages keep a single import site.
export { getUser } from '../auth/session.ts'

type View = 'dashboard' | 'ai' | 'library' | 'docs' | 'sheets' | 'dashboards' | 'boards' | 'favourites' | 'folders' | 'shared' | 'teams' | 'settings' | 'billing'

// `gap` opens space above an item — with the labels gone, that spacing is the only
// thing left separating workspaces from organisation from account.
const NAV: { id: View; label: string; icon: Parameters<typeof Icon>[0]['name']; gap?: true }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: 'home' },
  { id: 'ai', label: 'AI', icon: 'sparkle' },
  { id: 'library', label: 'Library', icon: 'layers', gap: true },
  { id: 'docs', label: 'Docs', icon: 'doc' },
  { id: 'sheets', label: 'Sheets', icon: 'table' },
  { id: 'dashboards', label: 'Dashboards', icon: 'chart' },
  { id: 'boards', label: 'Boards', icon: 'grid' },
  { id: 'favourites', label: 'Favourites', icon: 'star', gap: true },
  { id: 'folders', label: 'Folders', icon: 'folder' },
  { id: 'shared', label: 'Shared with me', icon: 'users' },
  { id: 'teams', label: 'Teams', icon: 'users' },
  { id: 'settings', label: 'Settings', icon: 'gear', gap: true },
  { id: 'billing', label: 'Billing', icon: 'card' },
]

const PAGES: Record<View, ComponentType<{ go: (v: View) => void }>> = {
  dashboard: Dashboard, ai: AiHub, library: LibraryPage, docs: DocsApp, sheets: SheetsApp, dashboards: DashApp, boards: BoardsApp, favourites: Favourites,
  folders: Folders, shared: Shared, teams: TeamsPage, settings: Settings, billing: Billing,
}

const normalize = (v: string | null): View => (v && v in PAGES ? (v as View) : 'dashboard')

// Shared page header: mono eyebrow + serif title + optional actions.
export function PageHead({ eyebrow, title, children }: { eyebrow: string; title: string; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <p className="page-eyebrow">{eyebrow}</p>
        <h1 className="page-title">{title}</h1>
      </div>
      {children && <div className="page-actions">{children}</div>}
    </div>
  )
}

export function Shell({ initialView }: { initialView: string }) {
  const [view, setView] = useState<View>(() => normalize(initialView))
  // An ?invite=<token> link is redeemed as soon as a session exists, then stripped from the URL
  // so a refresh does not try to redeem it twice.
  useInviteRedemption(() => setView('teams'))

  const go = (v: View) => {
    setView(v)
    history.pushState({ v }, '', `?view=${v}`)
    document.querySelector('.shell-main')?.scrollTo(0, 0)
  }

  useEffect(() => {
    const onPop = () => setView(normalize(new URLSearchParams(location.search).get('view')))
    addEventListener('popstate', onPop)
    return () => removeEventListener('popstate', onPop)
  }, [])

  const Page = PAGES[view]

  return (
    <div className="shell">
      <aside className="shell-nav">
        <Tooltip label="Open deck" side="right">
          <a className="shell-brand" href={location.pathname}>
            <img className="spike" src="/logo.png" width="26" height="26" alt="" aria-hidden="true" />
          </a>
        </Tooltip>
        <nav className="shell-links">
          {NAV.map((n) => (
            <Tooltip key={n.id} label={n.label} side="right">
              <button
                className={`shell-link${view === n.id ? ' on' : ''}${n.gap ? ' gap' : ''}`}
                onClick={() => go(n.id)}
                aria-current={view === n.id ? 'page' : undefined}
              >
                <Icon name={n.icon} />
              </button>
            </Tooltip>
          ))}
        </nav>
        {/* Account popover owns its own trigger + tooltip — see shell/UserMenu.tsx. */}
        <UserMenu go={go} />
      </aside>
      <main className="shell-main">
        <Page go={go} />
      </main>
      <CommandPalette />
    </div>
  )
}
