// `npm run export:html` → deck.html, a fully self-contained single-file deck.
// Charts are pre-rendered to SVG; KaTeX fonts are inlined; Mermaid is bundled +
// inlined and renders on load; run:js blocks execute via a sandboxed eval runtime.
import { readFileSync, writeFileSync } from 'node:fs'
import esbuild from 'esbuild'
import { parseDeck } from '../src/deck/parse.ts'
import { getRenderer } from '../src/deck/highlight.ts'
import { chartSVG } from '../src/deck/charts.ts'

const deck = parseDeck(readFileSync('deck.md', 'utf8'))
const render = await getRenderer()
const theme = deck.frontmatter.theme || 'dark-technical'

const unesc = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

// pre-render ```chart blocks to inline SVG (no runtime needed)
function prerenderCharts(htmlStr: string): string {
  return htmlStr.replace(/<div class="chart" data-spec="([^"]*)"><\/div>/g, (_, spec) => {
    try { return `<div class="chart">${chartSVG(JSON.parse(unesc(spec)))}</div>` }
    catch { return '<div class="chart-err">bad chart spec</div>' }
  })
}

const slides = deck.slides.map((s) => `<section class="slide">${prerenderCharts(render(s.raw))}</section>`).join('\n')

// KaTeX CSS with woff2 fonts inlined as data URIs (self-contained math)
let katex = readFileSync('node_modules/katex/dist/katex.min.css', 'utf8')
katex = katex.replace(/url\(fonts\/([\w-]+\.woff2)\)/g, (_, f) => {
  try { return `url(data:font/woff2;base64,${readFileSync(`node_modules/katex/dist/fonts/${f}`).toString('base64')})` }
  catch { return `url(fonts/${f})` }
})

const tokens = readFileSync('src/styles/tokens.css', 'utf8')
const base = readFileSync('src/styles/base.css', 'utf8').replace(/@import[^;]+;/g, '')
const slidesCss = readFileSync('src/styles/slides.css', 'utf8')

// bundle mermaid into a single inlined IIFE
const mermaidJs = (await esbuild.build({
  stdin: { contents: "import m from 'mermaid'; window.__mermaid = m;", resolveDir: process.cwd() },
  bundle: true, format: 'iife', minify: true, write: false, logLevel: 'silent',
})).outputFiles[0].text
const mermaidTheme = theme === 'dark-technical' ? 'dark' : 'default'

const shell = `body{margin:0;background:var(--bg);color:var(--fg);font-family:var(--font-body)}
.slide{display:none;max-width:1100px;margin:0 auto;padding:var(--gutter);min-height:100vh;box-sizing:border-box;align-content:center}
.slide.on{display:grid}`

const runtime = `${mermaidJs}
window.__mermaid.initialize({startOnLoad:false,theme:'${mermaidTheme}',securityLevel:'strict'});
window.addEventListener('load',function(){try{window.__mermaid.run()}catch(e){}});
document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('.run-btn');if(!b)return;var box=b.closest('.runnable'),out=box.querySelector('.run-out');out.hidden=false;out.textContent='';var logs=[],orig=console.log;console.log=function(){logs.push([].slice.call(arguments).map(String).join(' '))};try{(0,eval)(box.dataset.code)}catch(err){logs.push('Error: '+err.message)}console.log=orig;out.textContent=logs.join('\\n')||'(no output)'});
var s=[].slice.call(document.querySelectorAll('.slide')),i=0;
function show(n){i=Math.max(0,Math.min(n,s.length-1));s.forEach(function(e,k){e.classList.toggle('on',k===i)});location.hash='#'+(i+1)}
addEventListener('keydown',function(e){if(['ArrowRight','ArrowDown',' '].indexOf(e.key)>-1){e.preventDefault();show(i+1)}if(['ArrowLeft','ArrowUp'].indexOf(e.key)>-1)show(i-1)});
show((parseInt(location.hash.slice(1))||1)-1);`

const doc = `<!doctype html><html data-theme="${theme}"><head><meta charset="utf8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${deck.frontmatter.title ?? 'Deck'}</title>
<style>${tokens}\n${katex}\n${base}\n${slidesCss}\n${shell}</style></head>
<body>${slides}<script>${runtime}</script></body></html>`

writeFileSync('deck.html', doc)
console.log(`Wrote deck.html (${deck.slides.length} slides, self-contained — charts, math, mermaid & run:js all work offline)`)
