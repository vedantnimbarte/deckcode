import { useEffect, useState } from 'react'
import { apiFetch, apiPost } from '../shell/apiFetch.ts'
import { threadsIn } from './commentMark.ts'

type Comment = {
  id: string
  threadId: string
  author: string
  authorId: string
  body: string
  resolved?: string
  created: string
}
type Backlink = { id: string; title: string; kind: string }

/**
 * Threaded comments plus backlinks. Bodies come from the server; the document only ever holds
 * the thread id, so a thread whose marked text was deleted becomes ORPHANED rather than lost —
 * it moves to its own section instead of disappearing.
 */
export function CommentsRail({
  docId,
  content,
  activeThread,
  onPickThread,
  onClose,
}: {
  docId: string
  content: unknown
  activeThread: string | null
  onPickThread: (id: string | null) => void
  onClose: () => void
}) {
  const [comments, setComments] = useState<Comment[]>([])
  const [backlinks, setBacklinks] = useState<Backlink[]>([])
  const [draft, setDraft] = useState('')
  const [err, setErr] = useState('')

  const load = () => {
    void apiFetch<Comment[]>(`/api/content/${docId}/comments`).then(setComments).catch(() => setComments([]))
    void apiFetch<Backlink[]>(`/api/content/${docId}/backlinks`).then(setBacklinks).catch(() => setBacklinks([]))
  }
  useEffect(load, [docId])

  const live = threadsIn(content)
  const threads = new Map<string, Comment[]>()
  for (const c of comments) threads.set(c.threadId, [...(threads.get(c.threadId) ?? []), c])
  const open = [...threads].filter(([id, list]) => live.has(id) && !list[0].resolved)
  const detached = [...threads].filter(([id, list]) => !live.has(id) || list[0].resolved)

  const post = async (threadId: string) => {
    if (!draft.trim()) return
    setErr('')
    try {
      await apiPost(`/api/content/${docId}/comments`, { threadId, body: draft.trim() })
      setDraft('')
      load()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not post the comment.')
    }
  }
  const resolve = async (id: string) => {
    await apiPost(`/api/comments/${id}/resolve`).catch(() => {})
    load()
  }

  const Thread = ({ id, list, muted }: { id: string; list: Comment[]; muted?: boolean }) => (
    <li className={`doc-thread${activeThread === id ? ' on' : ''}${muted ? ' muted' : ''}`} onClick={() => onPickThread(id)}>
      {list.map((c) => (
        <div key={c.id} className="doc-comment-row">
          <span className="doc-comment-author">{c.author}</span>
          <p className="doc-comment-body">{c.body}</p>
        </div>
      ))}
      {!muted && (
        <div className="doc-thread-actions">
          <button onClick={() => resolve(list[0].id)}>Resolve</button>
        </div>
      )}
    </li>
  )

  return (
    <aside className="doc-rail">
      <header className="doc-rail-head">
        <h3>Comments</h3>
        <button className="doc-rail-x" onClick={onClose} title="Close">×</button>
      </header>

      {err && <p className="teams-err">{err}</p>}

      {activeThread && (
        <div className="doc-comment-new">
          <textarea
            value={draft}
            placeholder="Add a comment. Use @email to mention someone."
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void post(activeThread) }}
          />
          <button className="btn-primary" onClick={() => void post(activeThread)}>Comment</button>
        </div>
      )}

      {!open.length && !activeThread && (
        <p className="db-hint">Select some text and choose Comment to start a thread.</p>
      )}
      <ul className="doc-threads">
        {open.map(([id, list]) => <Thread key={id} id={id} list={list} />)}
      </ul>

      {!!detached.length && (
        <>
          <h4 className="doc-rail-sub">Resolved &amp; detached</h4>
          <ul className="doc-threads">
            {detached.map(([id, list]) => <Thread key={id} id={id} list={list} muted />)}
          </ul>
        </>
      )}

      {!!backlinks.length && (
        <>
          <h4 className="doc-rail-sub">Linked from</h4>
          <ul className="doc-backlinks">
            {backlinks.map((b) => (
              <li key={b.id}><a href={`?view=docs&doc=${b.id}`}>{b.title || 'Untitled'}</a></li>
            ))}
          </ul>
        </>
      )}
    </aside>
  )
}
