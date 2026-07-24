import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { hydrateSession } from './auth/session.ts'
import * as sync from './shell/sync.ts'
import { registerDocText } from './shell/sync.ts'
import { docText } from './docs/plaintext.ts'
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import '@fontsource/cormorant-garamond/400.css'
import '@fontsource/cormorant-garamond/500.css'
import 'katex/dist/katex.min.css'
import './styles/base.css'
import './styles/slides.css'
import './styles/docs.css'
import './styles/sheets.css'
import './styles/dash.css'
import './styles/shell.css'
import './styles/boards.css'
import './styles/auth.css'

// Resolve the session before the first paint. App.tsx's gate and the synchronous session readers
// all run during render, so they need a settled answer rather than a loading state threaded
// through every component. Chained rather than top-level await: Vite's default build target
// (es2020) does not support the latter, and raising the target for one call is not worth it.
void hydrateSession().then((account) => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
  // Sync only runs for a signed-in user; signed out, the app is purely local as before.
  if (account) {
    registerDocText(docText)
    sync.start()
  }
})

// Offline support (production only — avoids caching the dev server).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}))
}
