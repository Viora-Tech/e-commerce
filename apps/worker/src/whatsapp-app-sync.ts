import { sweepWhatsappAppSync } from '@commerce/core'
import type { Db } from '@commerce/db'
import { logger } from '@commerce/observability/logging'

export { WHATSAPP_APP_SYNC_EVERY_MS } from '@commerce/core'

/**
 * WhatsApp coexistence: a number that stays on the WhatsApp Business app asks Meta for the app's
 * contacts and chat history once, within 24 hours of onboarding. The admin asks straight after
 * Embedded Signup; this sweep retries an ask that failed while the window is open
 * (`sweepWhatsappAppSync`). Off without the Meta app secret.
 */
export function createWhatsappAppSync(
  db: Db,
  config: { settingsSecret: string; previousSecrets: string[]; metaAppSecret: string | null },
) {
  const run = async () => {
    if (!config.metaAppSecret) return { skipped: 1 }
    const result = await sweepWhatsappAppSync(db, {
      fetchImpl: fetch,
      appSecret: config.metaAppSecret,
      settingsSecret: config.settingsSecret,
      previousSecrets: config.previousSecrets,
    })
    if (result.failed) logger.warn('whatsapp app sync failed', { area: 'whatsapp', ...result })
    return result
  }
  return { run }
}
