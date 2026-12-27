import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * Writes docs/migration-checklist.md: every Next admin page and whether the SPA has it: moved by
 * hand (every area since 28 Dec 2026), run through its Next server page (docs/generated-routes.json,
 * from scripts/gen-server-routes.ts), or still linked to Next and why. Usage: `bun scripts/checklist.ts`.
 */
const appDir = path.resolve(import.meta.dir, '../../admin/src/app')
const pages: string[] = []
function walk(d: string) {
  for (const f of readdirSync(d)) {
    const p = path.join(d, f)
    if (statSync(p).isDirectory()) walk(p)
    else if (f === 'page.tsx') pages.push(path.relative(appDir, p).replaceAll('\\', '/'))
  }
}
walk(appDir)
const done: Record<string, string> = {}
/* Pages the SPA runs through their Next server page (scripts/gen-server-routes.ts). */
const generated = JSON.parse(
  readFileSync(path.join(import.meta.dir, '../docs/generated-routes.json'), 'utf8'),
) as {
  moved: string[]
  linked: { page: string; reason: string }[]
}
for (const f of generated.moved) done[f] = 'Moved (Next server page run in the loader)'
for (const l of generated.linked) done[l.page] = `Linked to Next: ${l.reason}`
/* Moved by hand onto API reads (signInPage, onboarding.start, oauthConsent, devEmails). */
for (const f of [
  '(auth)/login/page.tsx',
  'onboarding/page.tsx',
  'oauth/authorize/page.tsx',
  '(admin)/dev/emails/page.tsx',
  '(admin)/dev/emails/[template]/page.tsx',
])
  done[f] = 'Moved'
/* Unknown addresses: the SPA's own not-found page (`notFoundComponent` on the root route). */
done['(admin)/[...missing]/page.tsx'] = 'Moved (SPA not-found page)'
for (const f of pages) if (f.startsWith('(admin)/orders/')) done[f] = 'Moved'
/* Moved by hand onto TanStack Query reads, 28 Dec 2026: whole areas. */
/* 28 Dec 2026 (batch 2): Apps, Analytics, Growth, Markets, Online store (with its two editor
   pages), Account and the Products extras (gift cards, pre-orders, Write with AI). */
const movedAreas = [
  'customers',
  'discounts',
  'stock',
  'settings',
  'apps',
  'analytics',
  'growth',
  'markets',
  'online-store',
  'account',
  'products/gift-cards',
  'products/preorders',
  'products/bulk-write',
  // 28 Dec 2026 (batch 3): the last ones.
  'content',
  'sales-channels',
  'dev/editor',
]
for (const f of pages) if (movedAreas.some((a) => f.startsWith(`(admin)/${a}/`))) done[f] = 'Moved'
for (const f of pages) if (f.startsWith('(editor)/online-store/')) done[f] = 'Moved'
/* Batch 3: the staff console, Home, the store picker, the checkout editor and invitations. */
for (const f of pages) if (f.startsWith('(platform)/')) done[f] = 'Moved'
for (const f of [
  '(admin)/page.tsx',
  '(admin)/select-store/page.tsx',
  '(editor)/settings/checkout/editor/page.tsx',
  'accept-invitation/[id]/page.tsx',
])
  done[f] = 'Moved'
for (const f of [
  '(admin)/products/page.tsx',
  '(admin)/products/new/page.tsx',
  '(admin)/products/[id]/page.tsx',
  '(admin)/products/[id]/variants/[variantId]/page.tsx',
  '(admin)/products/bulk-edit/page.tsx',
  '(admin)/products/collections/page.tsx',
  '(admin)/products/collections/new/page.tsx',
  '(admin)/products/collections/[id]/page.tsx',
  '(admin)/stock/inventory/page.tsx',
])
  done[f] = 'Moved'
const toUrl = (f: string) =>
  '/' +
  f
    .replace(/\/?page\.tsx$/, '')
    .split('/')
    .filter((s) => !/^\(.*\)$/.test(s))
    .join('/')
pages.sort()
const rows = pages.map((f) => {
  const src = readFileSync(path.join(appDir, f), 'utf8')
  const server = /from '@\/lib\/api'|serverContext|getSession|from 'next\/headers'/.test(src)
  const group = f.split('/').filter((s) => !/^\(.*\)$/.test(s))[0] ?? 'home'
  return {
    f,
    url: toUrl(f),
    group,
    status: done[f] ?? 'To do',
    loader: server ? 'server reads → loader' : 'client only',
  }
})
const groups = [...new Set(rows.map((r) => r.group))]
let md = `# Admin SPA migration checklist\n\nEvery page of the Next admin (\`apps/admin/src/app/**/page.tsx\`, ${rows.length} pages) and where it stands in the SPA.\n"server reads → loader" means the Next page reads data on the server, which becomes a route loader + query in the SPA; "client only" pages mostly need just a route file.\n\nMoved: ${rows.filter((r) => r.status.startsWith('Moved')).length}. Generated 25 Dec 2026; update the Status column as pages move.\n\n`
for (const g of groups) {
  const rs = rows.filter((r) => r.group === g)
  md += `## ${g} (${rs.length})\n\n| Address | Next file | Data | Status |\n| --- | --- | --- | --- |\n`
  for (const r of rs) md += `| \`${r.url}\` | \`${r.f}\` | ${r.loader} | ${r.status} |\n`
  md += '\n'
}
writeFileSync(path.resolve(import.meta.dir, '../docs/migration-checklist.md'), md)
console.log(`${rows.length} pages, ${groups.length} areas`)
