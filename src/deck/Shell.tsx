import { useEffect, useState, type ReactNode, type ComponentType } from 'react'
import { Icon } from './icons.tsx'
import { LibraryPage } from './Library.tsx'
import { Dashboard, AiHub, Favourites, Folders, Shared, Settings, Billing } from './pages.tsx'
import { DocsApp } from '../docs/DocsApp.tsx'
import { SheetsApp } from '../sheets/SheetsApp.tsx'
import { DashApp } from '../dash/DashApp.tsx'
import { BoardsApp } from '../boards/BoardsApp.tsx'
import { CommandPalette } from '../shell/CommandPalette.tsx'

export const USER = { name: 'Vedant Nimbarte', email: 'nimbartevedant@gmail.com', plan: 'Free' }

type View = 'dashboard' | 'ai' | 'library' | 'docs' | 'sheets' | 'dashboards' | 'boards' | 'favourites' | 'folders' | 'shared' | 'settings' | 'billing'

const NAV: { id: View; label: string; icon: Parameters<typeof Icon>[0]['name'] }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: 'home' },
  { id: 'ai', label: 'AI', icon: 'sparkle' },
  { id: 'library', label: 'Library', icon: 'layers' },
  { id: 'docs', label: 'Docs', icon: 'doc' },
  { id: 'sheets', label: 'Sheets', icon: 'table' },
  { id: 'dashboards', label: 'Dashboards', icon: 'chart' },
  { id: 'boards', label: 'Boards', icon: 'grid' },
  { id: 'favourites', label: 'Favourites', icon: 'star' },
  { id: 'folders', label: 'Folders', icon: 'folder' },
  { id: 'shared', label: 'Shared with me', icon: 'users' },
  { id: 'settings', label: 'Settings', icon: 'gear' },
  { id: 'billing', label: 'Billing', icon: 'card' },
]

const PAGES: Record<View, ComponentType<{ go: (v: View) => void }>> = {
  dashboard: Dashboard, ai: AiHub, library: LibraryPage, docs: DocsApp, sheets: SheetsApp, dashboards: DashApp, boards: BoardsApp, favourites: Favourites,
  folders: Folders, shared: Shared, settings: Settings, billing: Billing,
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
        <a className="shell-brand" href={location.pathname} title="Open deck">
          <img className="spike" src="/logo.png" width="26" height="26" alt="" aria-hidden="true" />
          <span className="brand-name">DeckCode</span>
        </a>
        <nav className="shell-links">
          {NAV.map((n) => (
            <button key={n.id} className={`shell-link${view === n.id ? ' on' : ''}`} onClick={() => go(n.id)} aria-current={view === n.id ? 'page' : undefined}>
              <Icon name={n.icon} />
              <span>{n.label}</span>
            </button>
          ))}
        </nav>
        <div className="shell-user">
          <span className="shell-avatar" aria-hidden="true">{USER.name.split(' ').map((w) => w[0]).join('').slice(0, 2)}</span>
          <span className="shell-user-meta">
            <span className="shell-user-name">{USER.name}</span>
            <button className="shell-user-plan" onClick={() => go('billing')}>{USER.plan} plan</button>
          </span>
        </div>
      </aside>
      <main className="shell-main">
        <Page go={go} />
      </main>
      <CommandPalette />
    </div>
  )
}
