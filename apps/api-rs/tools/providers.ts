/**
 * Writes src/procs/providers.json: every provider of the deployment's plugins (`getRegistries()`,
 * commerce.config.ts), per kind and in registry order, with its plugin, label, form fields and
 * `credentialsFrom`, so api-rs can answer the settings reads (`availableProviders`, the secret
 * fields `presentProviderSettings` masks) for a store's installed apps.
 *   cd packages/api && bun ../../apps/api-rs/tools/providers.ts
 * Re-run it when commerce.config.ts or an app's provider fields change (parity catches drift).
 */
import { join } from 'node:path'
import { getRegistries } from '../../../packages/core/src/plugins/registries'

type Factory = { id: string; label: string; fields?: unknown[]; credentialsFrom?: string }
const all = getRegistries()
const out: Record<string, unknown[]> = {}
for (const kind of ['payments', 'shipping', 'notifications', 'storage'] as const) {
  out[kind] = all.plugins.flatMap((p) =>
    ((p.provides?.[kind] ?? []) as Factory[]).map((f) => ({
      plugin: p.id,
      id: f.id,
      label: f.label,
      fields: f.fields ?? [],
      ...(f.credentialsFrom ? { credentialsFrom: f.credentialsFrom } : {}),
    })),
  )
}
await Bun.write(join(import.meta.dir, '../src/procs/providers.json'), `${JSON.stringify(out, null, 1)}\n`)
console.log(Object.entries(out).map(([k, v]) => `${k} ${v.length}`).join(', '))
