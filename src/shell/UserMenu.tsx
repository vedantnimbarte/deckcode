import { useEffect, useRef, useState } from 'react'
import { Icon } from '../deck/icons.tsx'
import { applyUi, getUiPref, type UiPref } from '../deck/ui-theme.ts'
import { getUser, signOut } from '../auth/session.ts'

const initials = (name: string) => name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase()

// Account popover anchored to the sidebar's user block. Opens upward — the block sits at the
// bottom of the nav. Theme reuses the same seg-choice control as Settings so the two agree.
export function UserMenu({ go }: { go: (v: 'settings' | 'billing') => void }) {
  const [open, setOpen] = useState(false)
  const [ui, setUi] = useState<UiPref>(getUiPref)
  const user = getUser()
  const btnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); btnRef.current?.focus() }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [open])

  const pickUi = (p: UiPref) => { setUi(p); applyUi(p); localStorage.setItem('dc:ui', p) }

  const pick = (v: 'settings' | 'billing') => { setOpen(false); go(v) }

  const out = () => {
    signOut()
    location.assign('?auth=login')
  }

  return (
    <div className="shell-user-wrap">
      {open && <div className="user-scrim" onClick={() => setOpen(false)} />}

      <button
        ref={btnRef}
        className={`shell-user${open ? ' on' : ''}`}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <span className="shell-avatar" aria-hidden="true">{initials(user.name)}</span>
        <span className="shell-user-meta">
          <span className="shell-user-name">{user.name}</span>
          <span className="shell-user-plan">{user.plan} plan</span>
        </span>
        <span className="shell-user-caret" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 9l4-4 4 4M8 15l4 4 4-4" /></svg>
        </span>
      </button>

      {open && (
        <div className="user-pop" role="menu" aria-label="Account">
          <div className="user-pop-id">
            <span className="user-pop-avatar" aria-hidden="true">{initials(user.name)}</span>
            <span className="user-pop-who">
              <span className="user-pop-name">{user.name}</span>
              <span className="user-pop-email">{user.email}</span>
            </span>
          </div>

          <div className="user-pop-theme">
            <span className="user-pop-label">Appearance</span>
            <div className="seg-choice">
              {(['system', 'light', 'dark'] as UiPref[]).map((p) => (
                <button key={p} className={`seg-opt${ui === p ? ' on' : ''}`} onClick={() => pickUi(p)}>
                  {p[0].toUpperCase() + p.slice(1)}
                </button>
              ))}
            </div>
          </div>

          <div className="user-pop-sep" />

          <button className="user-pop-row" role="menuitem" onClick={() => pick('settings')}>
            <Icon name="gear" /><span>Account settings</span>
          </button>
          <button className="user-pop-row" role="menuitem" onClick={() => pick('billing')}>
            <Icon name="card" /><span>Billing &amp; plan</span>
            <span className="user-pop-chip">{user.plan}</span>
          </button>
          <a className="user-pop-row" role="menuitem" href="?auth=two-factor">
            <Icon name="shield" /><span>Two-factor authentication</span>
          </a>

          <div className="user-pop-sep" />

          <button className="user-pop-row out" role="menuitem" onClick={out}>
            <Icon name="logout" /><span>Sign out</span>
          </button>
        </div>
      )}
    </div>
  )
}
