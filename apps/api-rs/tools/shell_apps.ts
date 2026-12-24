/**
 * Writes src/procs/shell_apps.json (with --write; prints a short list without): every app this
 * deployment ships, in `summaries()` order, as `store.shell`'s `apps` list needs it: the
 * summary object itself (static), its provider ids, its storage provider ids, whether it has a
 * `setupState`, a `lastUsed` read or an `appBar` read, and `connectsIn` for a non-built-in app.
 *   cd packages/api && bun ../../apps/api-rs/tools/shell_apps.ts --write
 */
import { join } from 'node:path'
import { getRegistries } from '../../../packages/core/src/plugins/registries'
import { connectFormFor } from '../../../packages/api/src/services/app-connect.service'

const API_DIR = join(import.meta.dir, '../../../packages/api')
const { StandardRPCJsonSerializer } = await import(Bun.resolveSync('@orpc/client/standard', API_DIR))
const serializer = new StandardRPCJsonSerializer()

const r = getRegistries()
const summaries = r.summaries()
const pluginOrder = r.plugins.map((p) => p.id).filter((id) => summaries.some((s) => s.id === id))
if (pluginOrder.join() !== summaries.map((s) => s.id).join()) throw new Error('plugins and summaries differ in order')
const out = summaries.map((p) => {
  const m = r.plugins.find((x) => x.id === p.id)
  const [json, meta] = serializer.serialize(p)
  if (meta.length) throw new Error(`summary of ${p.id} has non-JSON values`)
  const providerIds = [...p.provides.payments, ...p.provides.shipping, ...p.provides.notifications, ...p.provides.storage].map((x) => x.id)
  return {
    summary: json,
    providerIds,
    storageIds: (m?.provides.storage ?? []).map((f) => f.id),
    setupState: Boolean(m?.setupState),
    lastUsed: Boolean(m?.lastUsed),
    appBar: Boolean(m?.appBar),
    connectsIn: p.kind === 'builtin' ? null : m && connectFormFor(m) ? 'flow' : 'page',
  }
})
if (process.argv.includes('--write')) await Bun.write(join(import.meta.dir, '../src/procs/shell_apps.json'), JSON.stringify(out) + '\n')
console.log(out.map((a) => `${a.summary.id}${a.setupState ? ' setup' : ''}${a.lastUsed ? ' lastUsed' : ''}${a.appBar ? ' bar' : ''}${a.storageIds.length ? ' storage' : ''} ${a.connectsIn}`).join('\n'))
