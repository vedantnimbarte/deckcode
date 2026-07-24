// markdown-it + shiki renderer. Built once, then render(raw) is synchronous.
import MarkdownIt from 'markdown-it'
import Shiki from '@shikijs/markdown-it'
import texmath from 'markdown-it-texmath'
import katex from 'katex'
import { ICONS } from './icons-lib.ts'

function iconSvg(name: string): string {
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] ?? ICONS.circle}</svg>`
}

// Replace :icon[name] everywhere except inside fenced code blocks (so it works inside raw HTML too).
function preprocessIcons(src: string): string {
  return src
    .split(/(```[\s\S]*?```)/g)
    .map((seg, i) => (i % 2 === 1 ? seg : seg.replace(/:icon\[([\w-]+)\]/g, (_, n) => iconSvg(n))))
    .join('')
}

let md: MarkdownIt | null = null

export async function getRenderer(): Promise<(raw: string) => string> {
  if (!md) {
    md = MarkdownIt({ html: true, linkify: true, typographer: true })
    md.use(
      await Shiki({
        themes: { light: 'github-light', dark: 'github-dark' },
      }),
    )
    // $…$ / $$…$$ math via KaTeX
    md.use(texmath, { engine: katex, delimiters: 'dollars', katexOptions: { throwOnError: false } })
    // ```mermaid → diagram, ```chart → live chart (both processed post-render); else Shiki highlight.
    const shikiFence = md.renderer.rules.fence!
    md.renderer.rules.fence = (tokens, idx, options, env, self) => {
      const t = tokens[idx]
      const info = t.info.trim()
      if (info === 'mermaid') return `<pre class="mermaid">${md!.utils.escapeHtml(t.content)}</pre>`
      if (info === 'chart') return `<div class="chart" data-spec="${md!.utils.escapeHtml(t.content.trim())}"></div>`
      if (info === 'sheetchart') return `<div class="sheetchart" data-spec="${md!.utils.escapeHtml(t.content.trim())}"></div>`
      // ```run / ```run:lang → highlighted code + a Run button (executed in a WebContainer).
      if (info === 'run' || info.startsWith('run:')) {
        const lang = info.includes(':') ? info.slice(4) : 'ts'
        const orig = t.info
        t.info = lang
        const code = shikiFence(tokens, idx, options, env, self)
        t.info = orig
        return `<div class="runnable" data-code="${md!.utils.escapeHtml(t.content)}">${code}` +
          `<div class="run-bar"><button class="run-btn" type="button">▶ Run</button></div>` +
          `<pre class="run-out" hidden></pre></div>`
      }
      return shikiFence(tokens, idx, options, env, self)
    }
  }
  return (raw: string) => md!.render(preprocessIcons(raw))
}
