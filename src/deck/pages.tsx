import { useEffect, useState, type ReactNode } from 'react'
import { parseDeck } from './parse.ts'
import { Icon } from './icons.tsx'
import { PageHead, getUser } from './Shell.tsx'
import { openDeck, newDeck, starterSource } from './Library.tsx'
import { applyUi, getUiPref, type UiPref } from './ui-theme.ts'
import {
  DeckRecord, loadDecks, upsertDeck, loadFolders, saveFolders, THEME_META, editedLabel,
} from './library.ts'
import { ContentCollection, useContent } from '../shell/Collection.tsx'
import { setFolder as setItemFolder, KIND_LABEL } from '../shell/registry.ts'
import { downloadBackup, importAll } from '../shell/backup.ts'
import { listShared, ROLE_LABEL, type SharedItem } from '../shell/teams.ts'

type Go = (v: 'dashboard' | 'ai' | 'library' | 'favourites' | 'folders' | 'shared' | 'settings' | 'billing') => void

// ---------- shared bits ----------
function StatTile({ label, value, icon }: { label: string; value: number; icon: Parameters<typeof Icon>[0]['name'] }) {
  return (
    <div className="stat">
      <span className="stat-icon"><Icon name={icon} /></span>
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  )
}
function ActionCard({ icon, title, desc, onClick }: { icon: Parameters<typeof Icon>[0]['name']; title: string; desc: string; onClick: () => void }) {
  return (
    <button className="action-card" onClick={onClick}>
      <span className="action-icon"><Icon name={icon} /></span>
      <span className="action-title">{title}</span>
      <span className="action-desc">{desc}</span>
    </button>
  )
}
function Panel({ title, desc, children }: { title: string; desc?: string; children: ReactNode }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2 className="panel-title">{title}</h2>
        {desc && <p className="panel-desc">{desc}</p>}
      </div>
      {children}
    </section>
  )
}

// ---------- Dashboard ----------
export function Dashboard({ go }: { go: Go }) {
  const [decks] = useState<DeckRecord[]>(loadDecks)
  const [items, refresh] = useContent()
  const favs = items.filter((i) => i.fav).length
  const recent = items.slice(0, 6)

  return (
    <div className="page">
      <PageHead eyebrow="Overview" title={`Welcome back, ${getUser().name.split(' ')[0]}`}>
        <button className="btn-primary" onClick={() => newDeck(decks)}><Icon name="plus" /><span>New deck</span></button>
      </PageHead>

      <div className="stat-row">
        <StatTile label="Decks" value={items.filter((i) => i.kind === 'deck').length} icon="layers" />
        <StatTile label="Docs" value={items.filter((i) => i.kind === 'doc').length} icon="doc" />
        <StatTile label="Sheets" value={items.filter((i) => i.kind === 'sheet').length} icon="table" />
        <StatTile label="Dashboards" value={items.filter((i) => i.kind === 'dashboard').length} icon="chart" />
        <StatTile label="Favourites" value={favs} icon="star" />
      </div>

      <Panel title="Recent" desc="Everything you've touched, newest first.">
        {recent.length ? (
          <ContentCollection items={recent} onChange={refresh} />
        ) : (
          <p className="muted-line">Nothing yet. <button className="link-btn inline" onClick={() => newDeck(decks)}>Start a deck</button>, or press <kbd>Ctrl-K</kbd>.</p>
        )}
      </Panel>

      <Panel title="Jump back in">
        <div className="action-grid">
          <ActionCard icon="sparkle" title="Draft with AI" desc="Turn a prompt into a deck" onClick={() => go('ai')} />
          <ActionCard icon="folder" title="Organise" desc="Sort decks into folders" onClick={() => go('folders')} />
          <ActionCard icon="users" title="Shared with me" desc="Decks others sent you" onClick={() => go('shared')} />
        </div>
      </Panel>
    </div>
  )
}

// ---------- AI hub ----------
function draftDeck(title: string) {
  const t = title.trim() || 'Untitled deck'
  const source = starterSource(t)
  const id = `new-${Date.now()}`
  upsertDeck({ id, title: t, theme: 'dark-technical', slides: parseDeck(source).slides.length, source })
  openDeck(id)
}
export function AiHub() {
  const [prompt, setPrompt] = useState('')
  return (
    <div className="page">
      <PageHead eyebrow="Assistant" title="AI" />

      <div className="ai-hero">
        <label className="ai-hero-label" htmlFor="ai-prompt">What's your deck about?</label>
        <textarea id="ai-prompt" className="ai-prompt" rows={3} placeholder="e.g. A 10-slide intro to WebAssembly for backend engineers…"
          value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        <div className="ai-hero-foot">
          <span className="ai-hint">Drafting opens in the editor. AI also lives inside docs — type <kbd>/</kbd> then “Ask AI” to summarize or continue a page.</span>
          <button className="btn-primary" onClick={() => draftDeck(prompt)} disabled={!prompt.trim()}><Icon name="sparkle" /><span>Draft deck</span></button>
        </div>
      </div>

      <Panel title="What AI can do">
        <div className="action-grid">
          <ActionCard icon="sparkle" title="Draft slides" desc="Generate a full deck from a topic" onClick={() => draftDeck(prompt)} />
          <ActionCard icon="image" title="Generate images" desc="Create cover art from a prompt" onClick={() => draftDeck(prompt)} />
          <ActionCard icon="wand" title="Rewrite & polish" desc="Tighten copy on any slide" onClick={() => draftDeck(prompt)} />
        </div>
      </Panel>

      <Panel title="Recent activity">
        <div className="empty-inline">
          <Icon name="clock" />
          <span>No AI activity yet. Draft a deck to get started.</span>
        </div>
      </Panel>
    </div>
  )
}

// ---------- Favourites (all content types) ----------
export function Favourites({ go }: { go: Go }) {
  const [items, refresh] = useContent()
  const favs = items.filter((i) => i.fav)
  return (
    <div className="page">
      <PageHead eyebrow={`${favs.length} ${favs.length === 1 ? 'item' : 'items'}`} title="Favourites" />
      {favs.length ? (
        <ContentCollection items={favs} onChange={refresh} />
      ) : (
        <div className="lib-empty">
          <p className="lib-empty-title">No favourites yet</p>
          <p className="lib-empty-sub">Star any deck, doc, sheet or dashboard and it shows up here for quick access.</p>
          <button className="btn-ghost" onClick={() => go('library')}><Icon name="layers" /><span>Go to library</span></button>
        </div>
      )}
    </div>
  )
}

// ---------- Folders (across all content types) ----------
export function Folders() {
  const [items, refresh] = useContent()
  const [folders, setFolders] = useState<string[]>(loadFolders)
  const [name, setName] = useState('')

  const add = () => {
    const n = name.trim()
    if (!n || folders.includes(n)) return
    const next = [...folders, n]; saveFolders(next); setFolders(next); setName('')
  }
  const removeFolder = (f: string) => {
    items.filter((it) => it.folder === f).forEach((it) => setItemFolder(it.kind, it.id, undefined))
    const next = folders.filter((x) => x !== f); saveFolders(next); setFolders(next); refresh()
  }
  const move = (kind: Parameters<typeof setItemFolder>[0], id: string, folder: string) => { setItemFolder(kind, id, folder || undefined); refresh() }
  const countIn = (f?: string) => items.filter((it) => (it.folder || '') === (f || '')).length

  return (
    <div className="page">
      <PageHead eyebrow={`${folders.length} ${folders.length === 1 ? 'folder' : 'folders'}`} title="Folders">
        <div className="folder-new">
          <input className="folder-input" placeholder="New folder name" value={name}
            onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add() }} />
          <button className="btn-primary" onClick={add} disabled={!name.trim()}><Icon name="plus" /><span>Add</span></button>
        </div>
      </PageHead>

      {folders.length === 0 ? (
        <div className="lib-empty">
          <p className="lib-empty-title">No folders yet</p>
          <p className="lib-empty-sub">Create a folder above, then file any deck, doc, sheet or dashboard into it below.</p>
        </div>
      ) : (
        <div className="folder-grid">
          <div className="folder-card unfiled"><span className="folder-ico"><Icon name="layers" /></span><span className="folder-name">Unfiled</span><span className="folder-count">{countIn()} items</span></div>
          {folders.map((f) => (
            <div key={f} className="folder-card">
              <span className="folder-ico"><Icon name="folder" /></span>
              <span className="folder-name">{f}</span>
              <span className="folder-count">{countIn(f)} items</span>
              <button className="folder-del" onClick={() => removeFolder(f)} title={`Delete ${f}`} aria-label={`Delete folder ${f}`}><Icon name="trash" /></button>
            </div>
          ))}
        </div>
      )}

      <Panel title="Organise content" desc="File any deck, doc, sheet or dashboard into a folder.">
        <ul className="assign-list">
          {items.map((it) => (
            <li key={it.kind + it.id} className="assign-row">
              <span className="assign-kind">{KIND_LABEL[it.kind]}</span>
              <button className="assign-title" onClick={() => { location.href = it.href }}>{it.title}</button>
              <select className="assign-select" value={it.folder || ''} onChange={(e) => move(it.kind, it.id, e.target.value)} aria-label={`Folder for ${it.title}`}>
                <option value="">Unfiled</option>
                {folders.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  )
}

// ---------- Shared with me (real rows) ----------
// This page was four hardcoded objects with fabricated owners. It now lists content other people
// have actually shared, and its three role labels are the same vocabulary content_acl stores.
export function Shared() {
  const [items, setItems] = useState<SharedItem[] | null>(null)
  useEffect(() => { void listShared().then(setItems).catch(() => setItems([])) }, [])

  if (items === null) return <div className="page"><PageHead eyebrow="" title="Shared with me" /></div>
  if (!items.length)
    return (
      <div className="page">
        <PageHead eyebrow="nothing yet" title="Shared with me" />
        <p className="db-hint">
          When someone shares a deck, doc, sheet, dashboard or board with you — or adds you to a team —
          it appears here.
        </p>
      </div>
    )

  return (
    <div className="page">
      <PageHead eyebrow={`${items.length} item${items.length === 1 ? '' : 's'}`} title="Shared with me" />
      <ul className="lib-grid">
        {items.map((s) => {
          const meta = THEME_META.anthropic
          return (
            <li key={s.id} className="lib-cell">
              <a className="lib-card shared-card" href={hrefFor(s)}>
                <span className="lib-cover" style={{ background: meta.bg }} aria-hidden="true">
                  <span className="lib-fold" />
                  <span className="lib-cover-title">{s.title || 'Untitled'}</span>
                  <span className="lib-cover-theme">{KIND_LABEL[s.kind]}</span>
                </span>
                <span className="lib-card-body">
                  <span className="lib-card-title">{s.title || 'Untitled'}</span>
                  <span className="shared-by">
                    <span className="shared-avatar">{initials(s.owner)}</span>
                    {s.owner} · {editedLabel(new Date(s.updated).getTime())}
                  </span>
                </span>
                <span className="shared-role">{ROLE_LABEL[s.role]}</span>
              </a>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

const initials = (name: string) => name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase() || '?'
const hrefFor = (s: SharedItem): string =>
  s.kind === 'deck' ? `?deck=${s.id}`
  : s.kind === 'doc' ? `?view=docs&doc=${s.id}`
  : s.kind === 'sheet' ? `?view=sheets&wb=${s.id}`
  : s.kind === 'dashboard' ? `?view=dashboards&dash=${s.id}`
  : `?view=boards&board=${s.id}`

// ---------- Settings (real prefs) ----------
const THEMES = [
  { id: 'dark-technical', name: 'Dark Technical' },
  { id: 'anthropic', name: 'Editorial Cream' },
  { id: 'light-editorial', name: 'Light Editorial' },
]
export function Settings() {
  const user = getUser()
  const [name, setName] = useState(() => getUser().name)
  const [ui, setUiState] = useState<UiPref>(getUiPref)
  const [theme, setTheme] = useState(() => localStorage.getItem('dc:theme') || 'dark-technical')
  const [saved, setSaved] = useState(false)

  const setUi = (p: UiPref) => { setUiState(p); applyUi(p); localStorage.setItem('dc:ui', p) }
  const setDefaultTheme = (t: string) => { setTheme(t); localStorage.setItem('dc:theme', t) }
  const saveProfile = () => { localStorage.setItem('dc:name', name.trim() || user.name); setSaved(true); setTimeout(() => setSaved(false), 1600) }

  return (
    <div className="page">
      <PageHead eyebrow="Preferences" title="Settings" />

      <Panel title="Profile">
        <div className="field-row">
          <label className="field"><span className="field-label">Name</span>
            <input className="field-input" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field"><span className="field-label">Email</span>
            <input className="field-input" value={user.email} readOnly aria-readonly />
          </label>
        </div>
        <button className="btn-primary" onClick={saveProfile}>{saved ? <><Icon name="check" /><span>Saved</span></> : <span>Save changes</span>}</button>
      </Panel>

      <Panel title="Appearance" desc="How the DeckCode interface looks.">
        <div className="setting-line">
          <span className="setting-name">Interface theme</span>
          <div className="seg-choice">
            {(['system', 'light', 'dark'] as UiPref[]).map((p) => (
              <button key={p} className={`seg-opt${ui === p ? ' on' : ''}`} onClick={() => setUi(p)}>{p[0].toUpperCase() + p.slice(1)}</button>
            ))}
          </div>
        </div>
        <div className="setting-line">
          <span className="setting-name">Default deck theme</span>
          <select className="field-input compact" value={theme} onChange={(e) => setDefaultTheme(e.target.value)}>
            {THEMES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
      </Panel>

      <Panel title="Data & backup" desc="Your decks, docs, sheets and dashboards live in this browser. Export a backup to keep them safe or move them.">
        <div className="setting-line">
          <span className="setting-name">Backup</span>
          <div className="row" style={{ gap: '0.5rem' }}>
            <button className="btn-ghost" onClick={downloadBackup}><Icon name="download" /><span>Export all</span></button>
            <label className="btn-ghost" style={{ cursor: 'pointer' }}>
              <Icon name="external" /><span>Import…</span>
              <input type="file" accept="application/json" hidden onChange={async (e) => {
                const f = e.target.files?.[0]; e.target.value = ''
                if (!f) return
                try { const n = importAll(await f.text()); alert(`Restored ${n} items. Reloading.`); location.reload() }
                catch { alert('That file could not be read as a DeckCode backup.') }
              }} />
            </label>
          </div>
        </div>
      </Panel>

      <Panel title="Account">
        <div className="setting-line"><span className="setting-name">Plan</span><span className="plan-chip">{user.plan}</span></div>
        <button className="btn-danger">Delete account</button>
      </Panel>
    </div>
  )
}

// ---------- Billing (designed mock) ----------
const FEATURES_FREE = ['Unlimited decks', 'Markdown editor', 'Present in browser', 'PDF export']
const FEATURES_PRO = ['Everything in Free', 'Remove watermark', 'AI drafting & images', 'Custom brand kit', 'Shared team folders']
export function Billing() {
  const decks = loadDecks().length
  const LIMIT = 3
  const used = Math.min(decks, LIMIT)
  return (
    <div className="page">
      <PageHead eyebrow="Plan & usage" title="Billing" />

      <div className="plan-row">
        <div className="plan-card current">
          <span className="plan-tag">Current</span>
          <h3 className="plan-name">Free</h3>
          <p className="plan-price">$0<span>/mo</span></p>
          <ul className="plan-features">{FEATURES_FREE.map((f) => <li key={f}><Icon name="check" />{f}</li>)}</ul>
        </div>
        <div className="plan-card pro">
          <h3 className="plan-name">Pro</h3>
          <p className="plan-price">$12<span>/mo</span></p>
          <ul className="plan-features">{FEATURES_PRO.map((f) => <li key={f}><Icon name="check" />{f}</li>)}</ul>
          <button className="btn-primary block">Upgrade to Pro</button>
        </div>
      </div>

      <Panel title="Usage this month">
        <div className="usage">
          <div className="usage-head"><span>AI drafts</span><span className="muted-line">{used} / {LIMIT} on Free</span></div>
          <div className="usage-bar"><span style={{ width: `${(used / LIMIT) * 100}%` }} /></div>
          <p className="usage-note">Upgrade to Pro for unlimited AI drafting and image generation.</p>
        </div>
      </Panel>

      <Panel title="Invoices">
        <div className="empty-inline"><Icon name="card" /><span>No invoices yet — you're on the Free plan.</span></div>
      </Panel>
    </div>
  )
}
