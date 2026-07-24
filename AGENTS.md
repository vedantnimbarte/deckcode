# DeckCode — authoring guide for AI agents

This repo renders a single `deck.md` markdown file as an in-browser slide deck. To build a
deck, **write `deck.md`** — no other file needs editing.

## Frontmatter

```yaml
---
theme: dark-technical      # or light-editorial
title: My Talk
fit: true                  # optional: auto-scale slides that overflow
primary: "#7c9cff"         # optional brand-kit overrides: primary, bg, surface, fg,
font-head: Inter           #   hairline, font-head, font-body (recolor the whole deck)
---
```

## Slides

- Separate slides with a line containing only `---`.
- One `#` (cover) or `##` (content) heading per slide, then body / lists / fenced code.
- Speaker notes: `<!-- notes: ... -->`
- Reveal-on-click builds: split a slide with `<!-- step -->`
- Per-slide layout: `<!-- layout: center -->` or `<!-- layout: full -->`

## Rich elements (HTML + CSS)

Slides are HTML — mix markdown with raw HTML, `<style>` blocks, and inline styles.
Utility classes (scoped to slides): `cols-2` `cols-3` `cols-auto` `row` `stack` `between`
`center` · `card` `panel` `dark` `frame` · `callout` `callout coral` · `badge` `pill` `dot`
`circle` `arrow` · `abs` `pin-tr`/`pin-br`/… (free positioning) · `eyebrow` `big` `muted` `accent`.

- **Images:** `![](/assets/pic.png)` · any URL · **drop or paste** an image in the editor
  (saved to `public/assets/`) · **AI-generate** via the editor's prompt box (needs `IMAGE_API_KEY`).
- **Icons:** `:icon[name]` → inline SVG (check, rocket, github, chart, lock, …). Works inside HTML.
- **Vector / diagrams:** inline `<svg>`, ```mermaid```, ```chart```.
- **Shapes / connectors:** utility shapes above, or draw an inline `<svg>` for custom connectors.

## Rich blocks

| Fence | Renders as |
|-------|-----------|
| ` ```ts ` (any lang) | Shiki-highlighted code |
| ` ```mermaid ` | diagram |
| ` ```chart ` | bar chart from `{ "title", "data": [[label,value]], "src": url, "refresh": sec }` |
| ` ```run:js ` | highlighted code + a **Run** button (executes in a WebContainer) |
| `$x$` / `$$x$$` | KaTeX math |

## Commands

| Command | Does |
|---------|------|
| `npm run dev` | live preview (hot-reloads on `deck.md` edits) |
| `npm run gen -- "topic"` | AI-generate a first draft into `deck.md` (needs `ANTHROPIC_API_KEY`) |
| `npm run export:pptx` / `:html` / `:notes` / `:og` | PPTX (native charts) · single-file HTML · notes handout · social card |
| `npm run import -- deck.md` | import a Marp / Slidev / reveal markdown deck |
| `npm run serve` / `deploy` | host the built deck on your LAN (shareable link) |
| `npm run mcp` | MCP server exposing `read_deck` / `list_slides` / `add_slide` / `set_slide` to agents |

Frontmatter also: `fit: true` (autofit), `plan: pro` (remove watermark), brand-kit overrides
(`primary:`, `bg:`, `font-head:` …). Push to GitHub → the Pages workflow deploys `dist/`.

## Presenting

`→ ← Space Home End` navigate · `G` grid · `S` sidebar · `P` presenter (2nd window) ·
`A` annotate (pen / spotlight) · `F` fullscreen · `H` hide UI · `Cmd/Ctrl-K` jump · `?` help.
In-app: an AI panel (rewrite / notes / critique / design) and a phone-remote QR (dev only).
