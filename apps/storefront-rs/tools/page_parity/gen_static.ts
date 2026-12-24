/**
 * Writes the plain HTML page's fixed scripts and styles, exactly as the TypeScript storefront
 * makes them, into `src/pages/render/generated/` for the Rust page wrapper (`include_str!`).
 * Run it again whenever one of these TS files changes:
 *
 *   cd apps/storefront && bun ../storefront-rs/tools/page_parity/gen_static.ts
 *
 * (From `apps/storefront`, so its `@/` imports resolve.) No database, no network.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CONSENT_COOKIE,
  CONSENT_MAX_AGE,
  REGION_CHECK_TIMEOUT_MS,
  REGION_FALLBACK,
} from '@commerce/core/consent'
import { liquidShim } from '../../../storefront/src/lib/liquid-shim'
import { islandScript } from '../../../storefront/src/lib/plain-html/islands'
import { islandModuleUrl } from '../../../storefront/src/lib/plain-html/modules'
import { THEME_COMPAT_CSS } from '../../../storefront/src/lib/plain-html/theme-compat'
import { revealConsentEarly } from '../../../storefront/src/lib/liquid-consent-reveal'

const out = join(import.meta.dir, '../../src/pages/render/generated')
const MARK = '@@RS_CONFIG@@'

// The shim with its config JSON swapped for a marker the Rust side fills in.
const shim = liquidShim({ askConsent: MARK as unknown as boolean })
const shimJson = JSON.stringify({ askConsent: MARK })
if (shim.split(shimJson).length !== 2) throw new Error('shim config marker not unique')
writeFileSync(join(out, 'shim.js'), shim.replace(shimJson, MARK))

// The island script around its `var c = {...};` config.
const island = islandScript({
  bannerVersion: 1,
  region: 'open',
  tracking: { ga4: '', gtm: '', metaPixel: '', googleAds: '' },
  umami: null,
})
const start = island.indexOf('var c = ') + 'var c = '.length
const end = island.indexOf(';\n  var nonce')
if (start < 8 || end < start) throw new Error('island config not found')
writeFileSync(join(out, 'islands.js'), island.slice(0, start) + MARK + island.slice(end))

writeFileSync(join(out, 'theme-compat.css'), THEME_COMPAT_CSS)

// The cookie banner's early reveal script (`liquid-consent-reveal.ts`).
const revealed = revealConsentEarly('</cookie-banner>', 'N')
const reveal = revealed.slice(revealed.indexOf('>', '</cookie-banner>'.length) + 1, revealed.lastIndexOf('</script>'))
writeFileSync(join(out, 'consent-reveal.js'), reveal)

// The island config's fixed values, for a store with none of the island apps.
const { consentContent } = await import('../../../storefront/src/data/online-store')
writeFileSync(
  join(out, 'island-constants.json'),
  `${JSON.stringify(
    {
      fallback: REGION_FALLBACK,
      regionTimeout: REGION_CHECK_TIMEOUT_MS,
      cookie: CONSENT_COOKIE,
      maxAge: CONSENT_MAX_AGE,
      consentModule: islandModuleUrl('consent'),
      marketModule: islandModuleUrl('market'),
      consentCopy: consentContent,
    },
    null,
    2,
  )}\n`,
)
// The banner's copy exactly as `JSON.stringify` writes it (key order kept), spliced into the
// island config by the Rust page.
writeFileSync(join(out, 'consent-copy.json'), JSON.stringify(consentContent).replace(/</g, '\\u003c'))
console.log('wrote', out)
