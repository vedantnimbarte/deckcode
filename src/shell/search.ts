// Server-backed content search, merged in below the instant local title matches.
//
// The local search stays exactly as it was: synchronous, offline-capable, and first. This only
// adds the results that were previously impossible — matches on text INSIDE a document.

import { apiFetch } from './apiFetch.ts'
import { KIND_ICON, KIND_LABEL, type ContentKind, type Item } from './registry.ts'

export type Hit = { kind: ContentKind; id: string; title: string; snippet: string }

const hrefFor = (kind: ContentKind, id: string): string =>
  kind === 'deck' ? `?deck=${id}`
  : kind === 'doc' ? `?view=docs&doc=${id}`
  : kind === 'sheet' ? `?view=sheets&wb=${id}`
  : kind === 'dashboard' ? `?view=dashboards&dash=${id}`
  : `?view=boards&board=${id}`

/** ts_headline marks matches with << >>; render them as plain text rather than injecting HTML. */
export const plainSnippet = (s: string) => s.replace(/<<|>>/g, '')

export async function searchContent(q: string): Promise<Item[]> {
  if (!q.trim()) return []
  const hits = await apiFetch<Hit[]>(`/api/search?q=${encodeURIComponent(q)}`)
  return hits.map((h) => ({
    kind: h.kind,
    id: h.id,
    title: h.title || 'Untitled',
    subtitle: plainSnippet(h.snippet) || KIND_LABEL[h.kind],
    icon: KIND_ICON[h.kind],
    updatedAt: 0,
    fav: false,
    href: hrefFor(h.kind, h.id),
    snippet: plainSnippet(h.snippet),
  }))
}

/** Debounced wrapper so a keystroke does not become a request. */
export function debouncedSearch(delay = 150) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let seq = 0
  return (q: string, onResults: (items: Item[]) => void) => {
    clearTimeout(timer)
    const mine = ++seq
    if (!q.trim()) return onResults([])
    timer = setTimeout(() => {
      void searchContent(q)
        .then((items) => {
          if (mine === seq) onResults(items) // ignore a response that lost the race
        })
        .catch(() => onResults([]))
    }, delay)
  }
}
