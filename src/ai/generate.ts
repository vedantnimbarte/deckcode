import Anthropic from '@anthropic-ai/sdk'

// The whole authoring format lives here so the model outputs a deck.md we can render as-is.
const SYSTEM = `You write developer conference/technical presentation decks as a single markdown file.

FORMAT (output exactly this, nothing else — no preamble, no explanation, no code fence around the whole thing):
- Start with YAML frontmatter: three dashes, then \`theme:\` (dark-technical or light-editorial) and \`title:\`, then three dashes.
- Separate each slide with a line containing only three dashes.
- Each slide: one \`#\` (cover) or \`##\` (content) heading, then tight body — short lines, bullet lists, and real code in fenced blocks with a language tag.
- Add speaker notes to any slide with an HTML comment: <!-- notes: ... -->
- Keep it developer-focused: real code, concrete claims, no filler bullets. 6-12 slides.

Output only the raw markdown deck.`

export async function generateDeck(prompt: string): Promise<{ md: string; model: string }> {
  const client = new Anthropic() // reads ANTHROPIC_API_KEY / ant profile from env
  const response = await client.messages.create({
    model: process.env.DECK_MODEL || 'claude-opus-4-8',
    max_tokens: 8000,
    system: SYSTEM,
    messages: [{ role: 'user', content: prompt }],
  })
  const md = response.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('')
  return { md: md.trim() + '\n', model: response.model }
}
