import 'server-only'
import { settingsSecret } from '@commerce/config'
import {
  buildRecapStory,
  type RecapStory,
  recapFacts,
  sampleRecapFacts,
  storeCheckoutLook,
  verifyRecapToken,
  yearRecapState,
} from '@commerce/core'
import type { YearRecapSettings } from '@commerce/core/recap'
import { withThemeLogo } from './checkout-look'
import { inStore } from './store-context'

/** What a recap page may show: the story and the shop's look; no ids of anyone. */
export type RecapView = {
  story: RecapStory
  storeName: string
  logoUrl: string | null
  timeZone: string
  shareFirstName: boolean
  /** A staff preview (or the built-in sample), not a sent link. */
  preview: boolean
}

export type RecapLoad =
  | { kind: 'ok'; view: RecapView; settings: YearRecapSettings }
  | { kind: 'ended' }
  | { kind: 'missing' }

/**
 * The recap behind a token: a sent link opens while the app is installed and on; a staff preview
 * also opens while it is off. An expired link reads "ended"; anything else is a plain 404.
 */
export async function loadRecap(storeId: string, token: string): Promise<RecapLoad> {
  const verified = verifyRecapToken(token, storeId, settingsSecret())
  if (!verified.ok) return verified.reason === 'expired' ? { kind: 'ended' } : { kind: 'missing' }
  return inStore(storeId, async (tx) => {
    const { installed, settings } = await yearRecapState(tx, storeId)
    if (!installed) return { kind: 'missing' } as const
    if (verified.purpose === 'recap' && !settings.enabled) return { kind: 'ended' } as const
    const ctx = { tx, storeId }
    const id = verified.customerId
    const facts =
      id === 'sample-full' || id === 'sample-one'
        ? sampleRecapFacts(id === 'sample-full' ? 'full' : 'one', verified.year)
        : await recapFacts(ctx, { customerId: id, year: verified.year })
    const story = buildRecapStory(facts, { ...settings, year: verified.year })
    if (story.kind === 'none') return { kind: 'missing' } as const
    const look = await withThemeLogo(storeId, await storeCheckoutLook(ctx))
    return {
      kind: 'ok',
      settings,
      view: {
        story,
        storeName: look.storeName,
        logoUrl: look.logoDarkUrl ?? look.logoUrl ?? null,
        timeZone: facts.timeZone,
        shareFirstName: settings.shareFirstName,
        preview: verified.purpose === 'recap-preview',
      },
    } as const
  })
}
