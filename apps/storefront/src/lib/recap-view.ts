import 'server-only'
import { settingsSecret } from '@commerce/config'
import {
  buildRecapStory,
  linkExpiry,
  type RecapStory,
  recapFacts,
  sampleRecapFacts,
  signRecapToken,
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

export type RecapStart =
  | { kind: 'ready'; token: string }
  | { kind: 'none'; year: number }
  | { kind: 'ended' }
  | { kind: 'off' }

/**
 * `/recap` for a signed-in shopper: their own private link, signed now with the same end date as
 * the sent links, so the page and its share card work as if it came in the message. No thank-you
 * code is made here: codes go out with the message only (`core/src/recap/send.ts`).
 */
export async function recapStartFor(storeId: string, customerId: string): Promise<RecapStart> {
  return inStore(storeId, async (tx) => {
    const { installed, settings } = await yearRecapState(tx, storeId)
    if (!installed) return { kind: 'off' } as const
    if (!settings.enabled) return { kind: 'ended' } as const
    const facts = await recapFacts({ tx, storeId }, { customerId, year: settings.year })
    const expiresAt = linkExpiry(settings.linkEndsOn, facts.timeZone)
    if (expiresAt.getTime() <= Date.now()) return { kind: 'ended' } as const
    if (buildRecapStory(facts, settings).kind === 'none') {
      return { kind: 'none', year: settings.year } as const
    }
    const token = signRecapToken(
      { purpose: 'recap', storeId, customerId, year: settings.year, expiresAt },
      settingsSecret(),
    )
    return { kind: 'ready', token } as const
  })
}
