export type AiAction = 'rewrite' | 'notes' | 'critique' | 'design'

/** Ask the dev-server AI proxy to act on a slide's markdown (key stays server-side). */
export async function askAI(action: AiAction, slide: string): Promise<string> {
  const r = await fetch('/api/ai', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, slide }),
  })
  const data = await r.json().catch(() => ({ error: 'Bad response' }))
  if (!r.ok) throw new Error(data.error || 'AI request failed')
  return data.text
}
