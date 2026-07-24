import { useEffect, useState } from 'react'
import {
  createInvite, createTeam, inviteUrl, listInvites, listMembers, listTeams, removeMember,
  setMemberRole, type Invite, type Member, type Team, type TeamRole,
} from './teams.ts'
import { copyText } from './share.ts'

const ROLES: TeamRole[] = ['owner', 'admin', 'member', 'viewer']
const INVITE_ROLES: TeamRole[] = ['admin', 'member', 'viewer']
const manages = (r?: TeamRole) => r === 'owner' || r === 'admin'

export function TeamsPage() {
  const [teams, setTeams] = useState<Team[] | null>(null)
  const [active, setActive] = useState<string>('')
  const [members, setMembers] = useState<Member[]>([])
  const [invites, setInvites] = useState<Invite[]>([])
  const [err, setErr] = useState('')
  const [copied, setCopied] = useState('')

  const refresh = () =>
    listTeams()
      .then((t) => {
        setTeams(t)
        setActive((a) => a || t[0]?.id || '')
      })
      .catch((e) => setErr(e.message))

  useEffect(() => void refresh(), [])
  useEffect(() => {
    if (!active) return
    void listMembers(active).then(setMembers).catch(() => setMembers([]))
    void listInvites(active).then(setInvites).catch(() => setInvites([]))
  }, [active])

  const team = teams?.find((t) => t.id === active)
  const reload = () => {
    void refresh()
    if (active) {
      void listMembers(active).then(setMembers).catch(() => {})
      void listInvites(active).then(setInvites).catch(() => {})
    }
  }

  const run = (p: Promise<unknown>) => {
    setErr('')
    p.then(reload).catch((e) => setErr(e.message))
  }

  const newTeam = () => {
    const name = window.prompt('Team name')
    if (name?.trim()) run(createTeam(name.trim()).then((t) => setActive(t.id)))
  }

  const invite = async (withEmail: boolean) => {
    if (!team) return
    const email = withEmail ? window.prompt('Invite which email address?')?.trim() : undefined
    if (withEmail && !email) return
    setErr('')
    try {
      const inv = await createInvite(team.id, 'member', email)
      if (inv.link) {
        const url = inviteUrl(inv.link)
        // Both deliveries produce the same token; the link is always copyable so an invite
        // works even when mail is not configured.
        setCopied((await copyText(url)) ? 'Invite link copied' : url)
      }
      reload()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not create the invite.')
    }
  }

  if (teams === null) return <div className="page"><p className="db-hint">Loading teams…</p></div>

  return (
    <div className="page">
      <header className="page-head">
        <h1 className="page-title">Teams</h1>
        <button className="btn-primary" onClick={newTeam}>New team</button>
      </header>

      {err && <p className="teams-err">{err}</p>}
      {copied && <p className="teams-note">{copied}</p>}

      {!teams.length ? (
        <p className="db-hint">
          No teams yet. A team shares content with people you invite — everything you make stays private
          until you move it into one.
        </p>
      ) : (
        <>
          <div className="db-tabs teams-tabs">
            {teams.map((t) => (
              <button key={t.id} className={t.id === active ? 'on' : ''} onClick={() => setActive(t.id)}>
                {t.name} <span className="teams-count">{t.members}</span>
              </button>
            ))}
          </div>

          <section className="panel">
            <div className="panel-head">
              <h2>Members</h2>
              {manages(team?.role) && (
                <span className="teams-actions">
                  <button onClick={() => invite(false)}>Copy invite link</button>
                  <button onClick={() => invite(true)}>Invite by email</button>
                </span>
              )}
            </div>
            <table className="db-table">
              <thead><tr><th>Name</th><th>Email</th><th>Role</th><th /></tr></thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.userId}>
                    <td>{m.name || '—'}</td>
                    <td>{m.email}</td>
                    <td>
                      {manages(team?.role) ? (
                        <select value={m.role} onChange={(e) => run(setMemberRole(active, m.userId, e.target.value as TeamRole))}>
                          {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                        </select>
                      ) : m.role}
                    </td>
                    <td>
                      {manages(team?.role) && (
                        <button className="db-row-x" title="Remove" onClick={() => run(removeMember(active, m.userId))}>×</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {manages(team?.role) && !!invites.length && (
            <section className="panel">
              <div className="panel-head"><h2>Pending invites</h2></div>
              <ul className="teams-invites">
                {invites.map((i) => (
                  <li key={i.id}>
                    <span className="db-chip">{i.role}</span>
                    {i.email || 'anyone with the link'}
                    <span className="teams-exp">expires {new Date(i.expires).toLocaleDateString()}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  )
}

/** `?invite=<token>` is redeemed once a session exists, then stripped from the URL. */
export function useInviteRedemption(onDone: () => void) {
  useEffect(() => {
    const token = new URLSearchParams(location.search).get('invite')
    if (!token) return
    void import('./teams.ts').then(({ acceptInvite }) =>
      acceptInvite(token)
        .catch(() => {})
        .finally(() => {
          const url = new URL(location.href)
          url.searchParams.delete('invite')
          history.replaceState({}, '', url)
          onDone()
        }),
    )
  }, [])
}

export const INVITE_ROLE_OPTIONS = INVITE_ROLES
