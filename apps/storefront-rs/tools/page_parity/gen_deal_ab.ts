// Cases for the Quantity breaks A/B test on the Rust product page (breaks.rs `ab_cases`):
// dealArm, isBotUserAgent and visitorTiers' version B tiers, from the TS code.
// Run: bun --no-env-file run tools/page_parity/gen_deal_ab.ts > src/pages/render/generated/deal-ab-cases.json
import { dealArm, dealVersion } from '../../../../packages/core/src/quantity-breaks/ab-test.ts'
import { isBotUserAgent } from '../../../../packages/core/src/marketing/short-links.ts'
// dealTiers copied from packages/core/src/quantity-breaks/schemas.ts (it imports zod, not installed here)
function dealTiers(tiers: any[] | null, texts: any[]) {
  const at = (q: number) => texts.findIndex((t) => t.quantity === q)
  return [...(tiers ?? [])].sort((a, b) => at(a.quantity) - at(b.quantity)).map((t) => {
    const w = texts[at(t.quantity)]
    return { ...t, name: w?.name ?? '', label: w?.label ?? '', badge: w?.badge ?? '' }
  })
}
const tests = ['0191f3a2-7c4e-7aaa-8bbb-111111111111', '0192aaaa-0000-7000-8000-abcdefabcdef', 'x']
const visitors = ['aaaaaaaa-1111-2222-3333-444444444444', '01234567-89ab-4def-8123-456789abcdef', 'ffffffff-ffff-4fff-bfff-ffffffffffff', 'b1b2b3b4-0000-4000-8000-000000000001', 'c0ffee00-1234-4567-89ab-cdef01234567', 'deadbeef-dead-4eef-8ead-beefdeadbeef']
const arms: any[] = []
for (const t of tests) for (const v of visitors) for (const bot of [false, true]) arms.push([t, v, bot, dealArm({ id: t, status: 'running' }, v, bot), 'running'])
arms.push(['x', 'aaaaaaaa-1111-2222-3333-444444444444', false, dealArm({ id: 'x', status: 'ended' } as any, 'aaaaaaaa-1111-2222-3333-444444444444'), 'ended'])
arms.push(['x', '', false, dealArm({ id: 'x', status: 'running' } as any, ''), 'running'])
const uas = [null, '', '   ', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36', 'Googlebot/2.1 (+http://www.google.com/bot.html)', 'Mozilla/5.0 (compatible; bingbot/2.0)', 'Robotics app', 'abbot', 'BOT', 'WhatsApp/2.23', 'curl/8.0', 'Mozilla/5.0 HeadlessChrome/120', 'Lighthouse', 'facebookexternalhit/1.1', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Mobile/15E148', 'botanist', 'my-bot', 'Java/17', 'Uptime-Kuma']
const bots = uas.map((u) => [u, isBotUserAgent(u)])
// version B tiers as visitorTiers gives them
const aTiers = dealTiers([{ quantity: 1, method: 'percent', value: 0 }, { quantity: 2, method: 'percent', value: 10 }, { quantity: 3, method: 'percent', value: 15 }], [{ quantity: 2, name: 'Two', label: 'L2', badge: 'Popular' }, { quantity: 1, name: 'One', label: 'L1', badge: '' }, { quantity: 3, name: 'Three', label: 'L3', badge: 'Best' }])
const bs = [
  { kind: 'deal', tiers: [{ quantity: 3, method: 'fixed', value: 50000 }, { quantity: 1, method: 'percent', value: 0 }, { quantity: 5, method: 'price', value: 9000 }, { quantity: 2, method: 'percent', value: 20 }], gift: true, addon: false },
  { kind: 'none' },
]
const versions = bs.map((b) => {
  const v = dealVersion({ live: true, tiers: aTiers, gift: { g: 1 } as any, addon: { a: 1 } as any }, { status: 'running', b } as any, 'b')
  if (!v.live) return { a: aTiers, b, out: null }
  return { a: aTiers, b, out: { tiers: dealTiers(v.tiers, aTiers), gift: v.gift !== null, addon: v.addon !== null } }
})
console.log(JSON.stringify({ arms, bots, versions }))
