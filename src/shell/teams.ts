// Client API for teams, invites and per-item sharing. Thin on purpose: every permission
// decision is made by the server, so nothing here is a check — it is only a call.

import { apiFetch, apiPatch, apiPost } from './apiFetch.ts'
import type { ContentKind } from './registry.ts'

export type TeamRole = 'owner' | 'admin' | 'member' | 'viewer'
export type ItemRole = 'editor' | 'commenter' | 'viewer'

export type Team = { id: string; name: string; role: TeamRole; members: number }
export type Member = { userId: string; email: string; name: string; role: TeamRole }
export type Invite = { id: string; email: string | null; role: TeamRole; link?: string; expires: string }
export type SharedItem = {
  id: string
  kind: ContentKind
  title: string
  owner: string
  updated: string
  role: ItemRole
}

/** The three labels the Shared page has always rendered, now backed by real rows. */
export const ROLE_LABEL: Record<ItemRole, string> = {
  editor: 'Can edit',
  commenter: 'Can comment',
  viewer: 'Can view',
}

export const listTeams = () => apiFetch<Team[]>('/api/teams')
export const createTeam = (name: string) => apiPost<Team>('/api/teams', { name })
export const listMembers = (teamId: string) => apiFetch<Member[]>(`/api/teams/${teamId}/members`)
export const setMemberRole = (teamId: string, userId: string, role: TeamRole) =>
  apiPatch(`/api/teams/${teamId}/members/${userId}`, { role })
export const removeMember = (teamId: string, userId: string) =>
  apiFetch(`/api/teams/${teamId}/members/${userId}`, { method: 'DELETE' })

/** One call for both deliveries: pass an email to mail it, omit it for a copyable link. */
export const createInvite = (teamId: string, role: TeamRole, email?: string) =>
  apiPost<Invite>(`/api/teams/${teamId}/invites`, { role, email: email ?? '' })
export const listInvites = (teamId: string) => apiFetch<Invite[]>(`/api/teams/${teamId}/invites`)
export const acceptInvite = (token: string) => apiPost<{ teamId: string; role: TeamRole }>('/api/invites/accept', { token })

export const moveToTeam = (contentId: string, teamId: string | null) =>
  apiPost(`/api/content/${contentId}/team`, { teamId })
export const shareWith = (contentId: string, email: string, role: ItemRole | '') =>
  apiPost(`/api/content/${contentId}/share`, { email, role })
export const listShared = () => apiFetch<SharedItem[]>('/api/shared')

/** Absolute invite URL for copying — the server returns a relative path. */
export const inviteUrl = (link: string) => `${location.origin}${location.pathname}${link}`
