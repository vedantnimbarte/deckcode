// Shared AI call, reusing the deck's /api/ai proxy (needs ANTHROPIC_API_KEY in .env, dev only).
// Any workspace can send an instruction plus some context and get text back.
export async function askAI(instruction: string, context: string): Promise<string> {
  const r = await fetch('/api/ai', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ instr: instruction, slide: context }),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'AI request failed')
  return j.text || ''
}
