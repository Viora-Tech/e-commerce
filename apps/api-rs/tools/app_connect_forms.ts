/**
 * Writes src/procs/app_connect_forms.json (with --write; prints it without): every plugin this
 * deployment ships (`getRegistries().plugins`, `core` included so the refusal can be told apart),
 * with `connectFormFor(plugin)`: the account the install flow connects in its first step, or null.
 * For `apps.connectForm`, `apps.testConnection` and `apps.install` (procs/leftovers3.rs).
 *   cd packages/api && bun --no-env-file ../../apps/api-rs/tools/app_connect_forms.ts --write
 */
import { join } from 'node:path'
import { getRegistries } from '../../../packages/core/src/plugins/registries'
import { connectFormFor } from '../../../packages/api/src/services/app-connect.service'

const r = getRegistries()
const out = r.plugins.map((p) => ({ id: p.id, form: connectFormFor(p) }))
const text = `${JSON.stringify(out, null, 1)}\n`
if (process.argv.includes('--write')) await Bun.write(join(import.meta.dir, '../src/procs/app_connect_forms.json'), text)
else console.log(text)
