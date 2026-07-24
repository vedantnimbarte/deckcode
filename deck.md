---
theme: anthropic
title: DeckCode
---

# DeckCode

**Presentation decks you write in markdown, generate with AI, and export anywhere.**

Built for developers. Diffable in a PR. Highlighted like your editor.

<!-- notes: Open strong. This is a talk about treating slides like code. -->

---

## Why decks-as-code?

- **Write** in markdown — the format you already use for READMEs
- **Version** in git — review a deck in a pull request
- **Generate** a first draft with one prompt
- **Export** to PPTX and PDF when someone asks for "the slides"

<!-- notes: Hit the four verbs: write, version, generate, export. -->

---

## Code renders like your editor

```ts
async function generateDeck(prompt: string): Promise<string> {
  const md = await claude.messages.create({ model, prompt })
  await writeFile('deck.md', md)
  return md // your deck, ready to present
}
```

VS-Code-grade highlighting via Shiki — no screenshots of code.

<!-- notes: This is the developer wedge Gamma can't touch. -->

---

## Runnable, live

```run:js
const fib = (n) => (n < 2 ? n : fib(n - 1) + fib(n - 2))
console.log([...Array(10)].map((_, i) => fib(i)).join(' '))
```

Press **Run** — this executes in a WebContainer, right in the slide.

<!-- notes: No screenshots of output — the code actually runs. -->

---

## Compose with HTML + CSS

<div class="cols-2 gap-lg">
  <div class="card">
    <span class="eyebrow">Markdown</span>
    <p>Fast for prose, lists, and code.</p>
  </div>
  <div class="dark">
    <span class="eyebrow">HTML + CSS</span>
    <p>Columns, cards, callouts, free-positioned elements — anything the web can do.</p>
  </div>
</div>

<span class="badge pin-tr">NEW</span>

<div class="wrap muted" style="margin-top:1.5rem">
  <span><span class="accent">:icon[check]</span> icons</span>
  <span><span class="accent">:icon[rocket]</span> shapes</span>
  <span><span class="accent">:icon[chart]</span> charts</span>
  <span><span class="accent">:icon[code]</span> code</span>
</div>

<!-- notes: Slides are HTML — mix markdown, raw HTML/CSS, and :icon[name] freely. -->

---

## The workflow

1. `npm run gen -- "pitch DeckCode to a16z"`  →  writes `deck.md`
2. Edit `deck.md` — the browser hot-reloads instantly
3. Present in fullscreen, or `npm run export:pptx`

<!-- step -->

> Slides should be as easy to change as the code they describe.

<!-- notes: This quote reveals on the next arrow press — that's a build. -->


---

## How it renders

<!-- layout: center -->

```mermaid
flowchart LR
  MD[deck.md] --> Parse --> Shiki & Mermaid --> Deck
  Deck --> PPTX & PDF
```

---

## Numbers that matter

```chart
{ "type": "bar", "title": "ARR ($M)", "data": [["2024", 30], ["H1-25", 50], ["Oct-25", 102]] }
```

Growth compounds roughly as $A = P e^{rt}$.

<!-- notes: The chart is a fenced ```chart block; add a src URL for live data. -->

---

## Try it

`git clone` · `npm install` · `npm run dev`

Press **G** for grid · **F** for fullscreen · **→** to advance.

<!-- notes: Close with the call to action. Hand out the repo link. -->
