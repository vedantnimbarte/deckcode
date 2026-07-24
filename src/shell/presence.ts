// Who you appear as to other people in a shared document or board.
//
// This moved out of boards/collab.ts, where makeMe() hardcoded name:'You' and never called
// getUser() — so every collaborator saw every other collaborator labelled "You". The colour was
// also picked from the clock, so two people could collide or one person could change colour
// between sessions. Both are now derived from the account.

import { getUser } from '../auth/session.ts'

export type Presence = { userId: string; name: string; color: string; x: number; y: number }

const COLORS = ['#cc785c', '#2a78d6', '#1baf7a', '#e87ba4', '#4a3aa7', '#eda100']

/** Stable per-identity colour — the same person is the same colour on every device and reload. */
export function colorFor(seed: string): string {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0
  return COLORS[Math.abs(h) % COLORS.length]
}

export function makeMe(): Presence {
  const user = getUser()
  const id = user.email || crypto.randomUUID?.() || String(Math.random())
  return { userId: id, name: user.name || 'Guest', color: colorFor(id), x: 0, y: 0 }
}

/**
 * The collaboration endpoint. Same-origin now, so the session cookie authenticates the socket —
 * the Go server checks it and proxies to the Node Yjs process. Returns null when collaboration
 * is switched off, which is the feature flag: callers treat null as solo mode.
 */
export function collabUrl(): string | null {
  const configured = import.meta.env.VITE_COLLAB_URL as string | undefined
  if (configured) return configured
  if (typeof location === 'undefined') return null
  // Opt in per deployment: without the flag the app stays purely local, as before.
  if (!import.meta.env.VITE_COLLAB) return null
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/collab`
}

/** Rooms are namespaced by kind so a doc and a board can never share CRDT state. */
export const roomFor = (kind: 'doc' | 'board', id: string) => `${kind}:${id}`
