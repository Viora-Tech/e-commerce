/**
 * What the outbox relay's routing reads from TS, printed as JSON for worker-rs
 * (src/jobs/outbox_relay/routes.json): the event tables (packages/core/src/outbox/types.ts and the
 * push, automation and pixel type lists) and, from the loaded plugins (commerce.config.ts), which
 * app hooks which app event and which app has the products-changed job, in load order.
 *
 * Run from packages/core: bun ../../apps/worker-rs/tools/outbox/consts.ts > ../../apps/worker-rs/src/jobs/outbox_relay/routes.json
 * The parity harness case `outbox-routes` checks the file is still what this prints.
 */
import { getRegistries } from '../../../../packages/core/src/plugins/registries.ts'
import {
  OUTBOX_APP_EVENT,
  OUTBOX_NOTIFICATION_TEMPLATE,
  PRODUCTS_CHANGED_JOB,
  REPEATABLE_OUTBOX_EVENTS,
  RESEND_OUTBOX_EVENTS,
} from '../../../../packages/core/src/outbox/types.ts'
import { PUSH_OUTBOX_TYPES } from '../../../../packages/core/src/push/queue.ts'
import { MOBILE_PUSH_OUTBOX_TYPES } from '../../../../packages/core/src/push/mobile-queue.ts'
import { AUTOMATION_OUTBOX_TYPES } from '../../../../packages/core/src/automations/engine/trigger.ts'
import { PIXELS_APP_ID, PIXELS_OUTBOX_TYPES } from '../../../../packages/core/src/pixels/jobs.ts'
import { ROUTE_JOB_ATTEMPTS, ROUTE_JOB_BACKOFF_MS } from '../../../../packages/core/src/domains/routes.ts'
import { CORE_PLUGIN_ID } from '../../../../packages/plugins/src/load.ts'

const sorted = (s: ReadonlySet<string>) => [...s].sort()
const plugins = getRegistries().plugins.map((p) => ({
  id: p.id,
  hooks: Object.keys(p.hooks ?? {}).filter((k) => p.hooks?.[k as never]).sort(),
  jobs: Object.keys(p.jobs ?? {}).sort(),
}))
// Apps that add links or files to order emails (`orderLinks` / `emailAttachments`): worker-rs asks
// the TS render step for those extras only when one of them is installed (or is core).
const emailExtraApps = getRegistries()
  .plugins.filter((p) => p.orderLinks || p.emailAttachments)
  .map((p) => p.id)
  .sort()
console.log(
  JSON.stringify(
    {
      notificationTemplate: OUTBOX_NOTIFICATION_TEMPLATE,
      appEvent: OUTBOX_APP_EVENT,
      repeatable: sorted(REPEATABLE_OUTBOX_EVENTS),
      resend: sorted(RESEND_OUTBOX_EVENTS),
      push: sorted(PUSH_OUTBOX_TYPES),
      mobilePush: sorted(MOBILE_PUSH_OUTBOX_TYPES),
      automation: sorted(AUTOMATION_OUTBOX_TYPES),
      pixels: sorted(PIXELS_OUTBOX_TYPES),
      pixelsAppId: PIXELS_APP_ID,
      productsChangedJob: PRODUCTS_CHANGED_JOB,
      routeAttempts: ROUTE_JOB_ATTEMPTS,
      routeBackoffMs: ROUTE_JOB_BACKOFF_MS,
      corePluginId: CORE_PLUGIN_ID,
      plugins,
      emailExtraApps,
    },
    null,
    1,
  ),
)
process.exit(0)
