/**
 * Builds the SPA without writing files and prints every build error once, with how often it
 * came up (the Vite CLI shows only the first few of a failed build). Usage:
 * `node scripts/build-errors.mjs`.
 */
import { build } from 'vite'

try {
  await build({ logLevel: 'silent', build: { write: false } })
  console.log('OK')
} catch (e) {
  const errs = e.errors ?? [e]
  const counts = new Map()
  for (const x of errs) {
    const line = `${x.code ?? ''} ${String(x.message).split('\n')[0]} @ ${x.id ?? x.loc?.file ?? ''}`
    counts.set(line, (counts.get(line) ?? 0) + 1)
  }
  for (const [line, n] of [...counts].sort((a, b) => b[1] - a[1])) console.log(n, line)
}
