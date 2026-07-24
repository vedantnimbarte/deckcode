import { useState } from 'react'
import { Icon } from '../deck/icons.tsx'
import { copyText, makeShareUrl } from './share.ts'
import type { ContentKind } from './registry.ts'

// Copies a self-contained read-only link to the clipboard, with brief inline feedback.
export function ShareButton({ kind, id, className = 'btn-ghost' }: { kind: ContentKind; id: string; className?: string }) {
  const [label, setLabel] = useState('Share')
  const share = async () => {
    const url = makeShareUrl(kind, id)
    if (!url) { setLabel('Too large to link'); setTimeout(() => setLabel('Share'), 2000); return }
    const ok = await copyText(url)
    if (!ok) window.prompt('Copy this read-only link:', url)
    setLabel(ok ? 'Link copied ✓' : 'Share')
    setTimeout(() => setLabel('Share'), 1600)
  }
  return (
    <button className={className} onClick={share} title="Copy a read-only link to this"><Icon name="external" /><span>{label}</span></button>
  )
}
