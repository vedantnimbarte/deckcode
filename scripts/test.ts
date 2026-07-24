// Runs every src/**/*.test.ts. Replaces the hand-maintained `&&` chain in package.json,
// which both drifted (four test files were never run) and short-circuited on the first
// failure, hiding every later one. This runs them all and reports each failure.
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'

const files = readdirSync('src', { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.test.ts'))
  .map((f) => `src/${f.replace(/\\/g, '/')}`)
  .sort()

if (!files.length) {
  console.error('no test files found under src/')
  process.exit(1)
}

const failed: string[] = []
for (const file of files) {
  try {
    execFileSync(process.execPath, ['--import', 'tsx', file], { stdio: 'inherit' })
  } catch {
    failed.push(file)
  }
}

if (failed.length) {
  console.error(`\n${failed.length}/${files.length} test files failed:`)
  for (const f of failed) console.error(`  ${f}`)
  process.exit(1)
}
console.log(`\n${files.length} test files passed`)
