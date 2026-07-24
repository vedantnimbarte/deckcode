import { WebContainer } from '@webcontainer/api'

// One WebContainer per page (boot() throws if called twice).
let wcP: Promise<WebContainer> | null = null
const boot = () => (wcP ??= WebContainer.boot())

/** Run a Node script in-browser, streaming stdout/stderr to `onData`. */
export async function runNode(code: string, onData: (chunk: string) => void): Promise<void> {
  const wc = await boot()
  await wc.mount({ 'index.js': { file: { contents: code } } })
  const proc = await wc.spawn('node', ['index.js'])
  proc.output.pipeTo(new WritableStream({ write: (chunk) => onData(chunk) }))
  const exit = await proc.exit
  onData(`\n[exit ${exit}]`)
}
