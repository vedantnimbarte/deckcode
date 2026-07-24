// Backup & restore all DeckCode content (everything under the dc: localStorage namespace) as a
// single JSON file. This is the portable safety net against a cleared cache. ponytail: real
// cross-device durability wants a backend or IndexedDB sync; this covers "don't lose my work".
export function exportAll(): string {
  const data: Record<string, string> = {}
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (k && k.startsWith('dc:')) data[k] = localStorage.getItem(k) || ''
  }
  return JSON.stringify({ app: 'deckcode', v: 1, data }, null, 2)
}

export function downloadBackup() {
  const blob = new Blob([exportAll()], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `deckcode-backup-${new Date().toISOString().slice(0, 10)}.json`
  a.click()
  URL.revokeObjectURL(url)
}

// Merge a backup back into localStorage. Returns how many keys were restored.
export function importAll(json: string): number {
  const parsed = JSON.parse(json)
  const data: Record<string, unknown> = parsed?.data && typeof parsed.data === 'object' ? parsed.data : parsed
  let n = 0
  for (const [k, v] of Object.entries(data)) {
    if (k.startsWith('dc:') && typeof v === 'string') { localStorage.setItem(k, v); n++ }
  }
  return n
}
