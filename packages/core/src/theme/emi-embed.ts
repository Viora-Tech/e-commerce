/**
 * SOURCE OF TRUTH KEYWORDS: EMI offers app embed, emiPlacement, withCarriedEmi
 * WHAT:  Where the EMI & pay later app shows its offer on the store: the theme's "EMI offers"
 *        app embed (Customize → App embeds) with two places, under the price on product pages
 *        and on product cards. Off until the merchant turns it on: installing the app alone
 *        shows nothing.
 * WHY:   Before 6 Dec 2026 the offer showed by itself (MainProduct `showEmiHint`, Theme settings
 *        → Product cards `cards.showEmi`). A theme that had either explicitly on keeps it, read
 *        as the embed switched on (`withCarriedEmi`), until the merchant saves the embed.
 * WHERE: core `library.ts` (getTheme, liveThemeSettings) carries the old switches; the
 *        storefront's product page and store layout read `emiPlacement`; `vars.ts` mirrors it
 *        on the root so the editor's canvas hides it at once. The embed itself:
 *        `@commerce/plugin-emi/blocks` (`emiEmbeds`).
 */
import type { Theme } from './schema'

/** The embed's type, `<pluginId>/<Name>` as every app embed (`emi-pay-later` is the app id). */
export const EMI_EMBED = 'emi-pay-later/Offers'

/** The places the EMI offer shows on the store. */
export type EmiPlacement = { underPrice: boolean; onCards: boolean }

/** Where this theme shows the EMI offer: nowhere unless the embed is on. */
export function emiPlacement(theme: Pick<Theme, 'appEmbeds'>): EmiPlacement {
  const state = theme.appEmbeds[EMI_EMBED]
  if (!state?.enabled) return { underPrice: false, onCards: false }
  return {
    underPrice: state.settings.underPrice !== false,
    onCards: state.settings.onCards !== false,
  }
}

/**
 * A theme saved before the embed existed, read as the merchant left it: `showEmiHint` set on
 * in the product template (`legacyHint`) or "Show EMI on product cards" set on turns the embed
 * on with just those places. A theme that has the embed saved, or had neither on, is unchanged.
 */
export function withCarriedEmi<T extends Pick<Theme, 'appEmbeds' | 'cards'>>(
  theme: T,
  legacyHint: boolean,
): T {
  if (theme.appEmbeds[EMI_EMBED]) return theme
  const onCards = theme.cards.showEmi === true
  if (!legacyHint && !onCards) return theme
  return {
    ...theme,
    appEmbeds: {
      ...theme.appEmbeds,
      [EMI_EMBED]: { enabled: true, settings: { underPrice: legacyHint, onCards } },
    },
  }
}

/** Whether a product template's sections switch the old EMI line on: a saved `true` only. */
export function templateEmiHint(sections: unknown): boolean {
  const content = (sections as { content?: unknown } | null)?.content
  if (!Array.isArray(content)) return false
  return content.some(
    (s) =>
      (s as { type?: unknown })?.type === 'MainProduct' &&
      (s as { props?: { showEmiHint?: unknown } }).props?.showEmiHint === true,
  )
}
