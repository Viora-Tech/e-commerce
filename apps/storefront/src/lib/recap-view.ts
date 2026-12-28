import 'server-only'
import { settingsSecret } from '@commerce/config'
import {
  buildRecapStory,
  issueRecapCode,
  linkExpiry,
  type RecapStory,
  recapFacts,
  sampleRecapFacts,
  signRecapToken,
  storeCheckoutLook,
  verifyRecapToken,
  yearRecapState,
} from '@commerce/core'
import type { RecapGift, YearRecapSettings } from '@commerce/core/recap'
import type { StoreTx } from '@commerce/db'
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
export async function loadRecap(
  storeId: string,
  token: string,
  opts: { issueCode?: boolean } = {},
): Promise<RecapLoad> {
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
    let story = buildRecapStory(facts, { ...settings, year: verified.year })
    if (story.kind === 'none') return { kind: 'missing' } as const
    // A customer who was not in the send (joined later, or no marketing consent) still gets the
    // gift the last slide promises: their own one-use code, made the first time they open it.
    const real = verified.purpose === 'recap' && id !== 'sample-full' && id !== 'sample-one'
    if (opts.issueCode && real && story.gift && !story.code) {
      const code = await codeOnOpen(tx, storeId, {
        customerId: id,
        year: verified.year,
        settings,
        timeZone: facts.timeZone,
        gift: story.gift,
      })
      if (code) story = { ...story, code }
    }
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

/**
 * The customer's thank-you code when they open a recap that has none: the same deterministic,
 * one-use code a send would have made (`issueRecapCode`), in a savepoint so a clash with a
 * second tab opening at the same moment leaves the page drawing without it.
 */
async function codeOnOpen(
  tx: StoreTx,
  storeId: string,
  input: {
    customerId: string
    year: number
    settings: YearRecapSettings
    timeZone: string
    gift: RecapGift
  },
): Promise<string | null> {
  const endsAt = linkExpiry(input.settings.codeEndsOn, input.timeZone)
  if (endsAt.getTime() <= Date.now()) return null
  try {
    return await tx.transaction((sp) =>
      issueRecapCode(sp, storeId, {
        customerId: input.customerId,
        year: input.year,
        prefix: input.settings.codePrefix,
        gift: input.gift,
        endsAt,
        title: `Year recap ${input.year}`,
      }),
    )
  } catch (err) {
    console.error('[recap] code on open failed', err)
    return null
  }
}

export type RecapStart =
  | { kind: 'ready'; token: string }
  | { kind: 'none'; year: number }
  | { kind: 'ended' }
  | { kind: 'off' }

/**
 * `/recap` for a signed-in shopper: their own private link, signed now with the same end date as
 * the sent links, so the page and its share card work as if it came in the message. The thank-you
 * code is made when the page opens (`loadRecap` with `issueCode`), if the send did not make one.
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
