'use client'

import { type CookieBannerSettings, ZeroDriftCookieBanner } from '@commerce/blocks'
import {
  allowedTags,
  CONSENT_COOKIE,
  CONSENT_MAX_AGE,
  type Consent,
  type ConsentPreferences,
  encodeConsent,
  type PageConsentRegion,
  type StoredConsent,
} from '@commerce/core/consent'
import {
  type ChatwootIdentity,
  type ChatwootWidget as ChatwootWidgetConfig,
  chatwootAllowed,
} from '@commerce/plugin-chatwoot/widget'
import { syncUmamiOptOut, type UmamiTracker, umamiAllowed } from '@commerce/plugin-umami/tracker'
import { useEffect, useState } from 'react'
import DiscoveryTracker from '@/components/analytics/discovery-tracker'
import PixelEvents from '@/components/analytics/pixel-events'
import TrackingTags from '@/components/analytics/tracking-tags'
import UmamiScript from '@/components/analytics/umami-script'
import VisitBeacon from '@/components/analytics/visit-beacon'
import WebVitalsBeacon from '@/components/analytics/web-vitals-beacon'
import CookieBanner from '@/components/privacy/cookie-banner'
import ChatwootWidget from '@/components/support/chatwoot-widget'
import { consentContent } from '@/data/online-store'
import { useAdClick } from '@/hooks/use-ad-click'
import { useConsentState } from '@/hooks/use-consent-state'
import { usePendingReferral } from '@/hooks/use-pending-referral'
import { COOKIE_SETTINGS_HASH } from '@/lib/cookie-settings'
import type { BrowserPixel } from '@/lib/pixels/track'
import { recordConsentAction } from '@/lib/privacy-actions'

type ConsentManagerProps = {
  tracking: ConsentPreferences['tracking']
  /** Settings → Customer privacy: custom banner text (empty for the default) and its version. */
  bannerMessage: string
  bannerVersion: number
  /**
   * The Pixels app's pixels when the store installed it (then the old single Meta pixel in
   * `tracking` is ignored); null without the app. They load, like the old pixel, only after a
   * yes to marketing.
   */
  pixels?: BrowserPixel[] | null | undefined
  /** The choice read from the cookie on the server; null until the shopper decides. */
  initial: StoredConsent | null
  /**
   * Shopify's model (`lib/consent-cookie.ts`): `ask` shows the banner and waits for a yes,
   * `open` (a region that does not require consent) runs everything until the shopper says no,
   * `pending` (a page a shared cache may keep) asks `/api/consent-region` first.
   */
  region: PageConsentRegion
  /** This request's script CSP nonce; the tracking tags need it to run. */
  nonce?: string | undefined
  /**
   * The Umami app's tracker, when installed and set up. Cookieless, so the store may let it
   * count visitors who have not answered yet (`waitForConsent: false`); a no always stops it.
   */
  umami?: UmamiTracker | null | undefined
  /**
   * The Chatwoot app's chat, when installed and set up, with the signed-in shopper's signed
   * identity. Loads after the cookie category the store picked (`necessary`: for everyone).
   */
  chatwoot?: { widget: ChatwootWidgetConfig; identity: ChatwootIdentity | null } | null | undefined
  /**
   * The footer group's CookieBanner section (its look and labels), when the theme has one.
   * Only the banner changes: the cookie, the version check and what each answer loads do not.
   */
  appearance?: CookieBannerSettings | undefined
  /**
   * An imported Shopify theme draws its own banner (`lib/liquid-shim.ts` answers its
   * `Shopify.customerPrivacy` calls): no banner here, only the answer it sends.
   */
  themeBanner?: boolean | undefined
}

/** The event the imported theme's banner sends with the shopper's choice. */
const THEME_CONSENT_EVENT = 'commerce:consent'

type ThemeAnswer = { analytics?: unknown; marketing?: unknown }

declare global {
  interface Window {
    /** The shim's last answer not yet taken by a listener (`lib/liquid-shim.ts`). */
    __commerceConsentAnswer?: ThemeAnswer | null
  }
}

function remember(consent: Consent, version: number): void {
  const secure = window.location.protocol === 'https:' ? '; secure' : ''
  // biome-ignore lint/suspicious/noDocumentCookie: one first-party cookie; the Cookie Store API is not in Safari or Firefox.
  document.cookie = `${CONSENT_COOKIE}=${encodeConsent(consent, version, new Date())}; path=/; max-age=${CONSENT_MAX_AGE}; samesite=lax${secure}`
}

/** The page's local storage, or null where the browser blocks it. */
function localStore(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/**
 * The cookie banner and everything it gates: our own visit beacon, GA4, Tag Manager and
 * the Umami app's tracker (analytics) and the Meta pixel (marketing), as Shopify's customer
 * privacy works. In a region that requires consent (or when the store asks everyone) the banner
 * asks and nothing optional renders before a yes, except Umami (cookieless) when the store chose
 * not to wait; a choice made for an older banner version does not count there. Elsewhere there
 * is no banner and everything runs from the first page; Cookie settings in the footer still
 * opens the choice, and a saved no stops it all. Each tag loads the moment its category is
 * allowed, without a reload. The Chatwoot app's chat waits for the category its store picked.
 */
export default function ConsentManager({
  tracking,
  bannerMessage,
  bannerVersion,
  initial,
  region: drawnRegion,
  nonce,
  pixels,
  appearance,
  themeBanner,
  umami,
  chatwoot,
}: ConsentManagerProps) {
  // Hooks
  const { region, consent, unanswered, choose } = useConsentState({
    initial,
    bannerVersion,
    region: drawnRegion,
    themeBanner: themeBanner === true,
  })
  const [reopened, setReopened] = useState(false)

  useEffect(() => {
    const check = () => {
      if (window.location.hash !== COOKIE_SETTINGS_HASH) return
      setReopened(true)
      // Drop the hash so the same link works again next time.
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
    }
    check()
    window.addEventListener('hashchange', check)
    return () => window.removeEventListener('hashchange', check)
  }, [])

  // A loaded Umami keeps counting page views by itself: a no must also flip its own off switch.
  useEffect(() => {
    if (umami) syncUmamiOptOut(localStore(), umamiAllowed(umami, consent))
  }, [umami, consent])

  useEffect(() => {
    if (!themeBanner) return
    const take = (detail: ThemeAnswer | null | undefined) => {
      window.__commerceConsentAnswer = null
      const next = { analytics: detail?.analytics === true, marketing: detail?.marketing === true }
      remember(next, bannerVersion)
      choose(next)
      void recordConsentAction(next).catch(() => undefined)
    }
    const handleThemeChoice = (event: Event) => take((event as CustomEvent<ThemeAnswer>).detail)
    window.addEventListener(THEME_CONSENT_EVENT, handleThemeChoice)
    // The theme's banner works from the first paint (`lib/liquid-consent-reveal.ts`): an answer
    // given before React hydrated waits on the shim.
    if (window.__commerceConsentAnswer) take(window.__commerceConsentAnswer)
    return () => window.removeEventListener(THEME_CONSENT_EVENT, handleThemeChoice)
  }, [themeBanner, bannerVersion, choose])

  // The affiliate referral cookie waits until marketing is allowed (`hooks/use-pending-referral.ts`).
  usePendingReferral(consent?.marketing === true)
  // A Meta ad click waits in the browser for the answer; a no deletes it.
  useAdClick(consent ? consent.marketing : null)

  // Event handlers
  const handleChoose = (next: Consent) => {
    remember(next, bannerVersion)
    choose(next)
    setReopened(false)
    // The proof row; the cookie above already works if this fails.
    void recordConsentAction(next).catch(() => undefined)
  }

  // Render logic
  const tags = allowedTags({ tracking }, consent)
  // With the Pixels app, its pixels replace the old single one.
  const appPixels = pixels && consent?.marketing ? pixels : null
  const asking = !themeBanner && (unanswered || reopened)
  const current = consent ?? { analytics: false, marketing: false }

  return (
    <>
      {/* Every visit counts: without a yes the server counts it cookieless (totals only). Once
          the region is known, so a pending page sends one beacon, not an anonymous one first. */}
      {region === 'pending' ? null : (
        <VisitBeacon
          consented={consent?.analytics === true}
          adClicks={consent?.marketing === true}
        />
      )}
      {consent?.analytics ? <DiscoveryTracker /> : null}
      {/* Anonymous page speed (no cookies, no ids): reported whatever the consent. */}
      <WebVitalsBeacon />
      <TrackingTags
        {...tags}
        metaPixel={pixels ? null : tags.metaPixel}
        pixels={appPixels?.map((p) => p.id)}
        nonce={nonce}
      />
      {appPixels?.length ? <PixelEvents pixels={appPixels} /> : null}
      {umami && umamiAllowed(umami, consent) ? <UmamiScript tracker={umami} nonce={nonce} /> : null}
      {chatwoot && chatwootAllowed(chatwoot.widget, consent) ? (
        <ChatwootWidget widget={chatwoot.widget} identity={chatwoot.identity} nonce={nonce} />
      ) : null}
      {asking && appearance ? (
        <ZeroDriftCookieBanner
          {...appearance}
          storeMessage={bannerMessage}
          initial={current}
          startChoosing={reopened}
          onChoose={handleChoose}
          labels={{ save: consentContent.save, categories: consentContent.categories }}
        />
      ) : null}
      {asking && !appearance ? (
        <CookieBanner
          message={bannerMessage}
          initial={current}
          startChoosing={reopened}
          onChoose={handleChoose}
        />
      ) : null}
    </>
  )
}
