// One fetch wrapper for the whole app. Every call sends the session cookie, parses JSON, and
// unwraps the server's {error} shape into a thrown Error — so callers keep the try/catch style
// they already had when these endpoints were Vite middleware.

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

export async function apiFetch<T = unknown>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {}
  const res = await fetch(path, {
    ...rest,
    credentials: 'include', // same-origin, but explicit so a future split origin still works
    headers: json !== undefined ? { 'content-type': 'application/json', ...rest.headers } : rest.headers,
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  })
  const text = await res.text()
  let body: unknown
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = null
  }
  if (!res.ok) {
    const msg = (body as { error?: string } | null)?.error
    throw new ApiError(msg || `Request failed (${res.status})`, res.status)
  }
  return body as T
}

export const apiPost = <T = unknown>(path: string, json?: unknown) => apiFetch<T>(path, { method: 'POST', json })
export const apiPatch = <T = unknown>(path: string, json?: unknown) => apiFetch<T>(path, { method: 'PATCH', json })
