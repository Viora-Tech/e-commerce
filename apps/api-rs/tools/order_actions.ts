/**
 * Prints (or with --write, writes src/procs/order_actions.json) the deployment's apps that have
 * order actions: id, name, icon, kind, built in, provider ids, whether a setupState decides
 * "connected", and the actions as `summaries()` has them. For `orders.listPage` appActions.
 *   cd packages/api && bun ../../apps/api-rs/tools/order_actions.ts --write
 */
import { join } from 'node:path'
import { getRegistries } from '../../../packages/core/src/plugins/registries'

const r = getRegistries()
const out = r.summaries().filter((p) => p.admin.orderActions.length > 0).map((p) => {
  const m = r.plugins.find((x) => x.id === p.id)
  const providerIds = [...p.provides.payments, ...p.provides.shipping, ...p.provides.notifications, ...p.provides.storage].map((x) => x.id)
  return { id: p.id, name: p.name, icon: p.admin.icon, kind: p.kind, builtIn: p.builtIn, providerIds, setupState: Boolean(m?.setupState), actions: p.admin.orderActions }
})
if (process.argv.includes('--write')) await Bun.write(join(import.meta.dir, '../src/procs/order_actions.json'), JSON.stringify(out, null, 1) + '\n')
console.log(JSON.stringify(out.map((a) => ({ id: a.id, kind: a.kind, builtIn: a.builtIn, providers: a.providerIds, setup: a.setupState, n: a.actions.length })), null, 0))
