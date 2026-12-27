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
import { DEFAULT_INBOX_WIDGET, type InboxWidget } from '@commerce/core/inbox'
import { CHAT_ICON_PATHS } from '../../../storefront/src/components/inbox/chat-icon'
import { inboxChatContent } from '../../../storefront/src/data/inbox'
import { LAUNCHER_BOTTOM, PHONE_EDGE, CHAT_ROOT_ATTR } from '../../../storefront/src/lib/launcher-lift'
import { PHONE_QUERY } from '../../../storefront/src/lib/launcher-tuck'
import { chatFontFamily } from '../../../storefront/src/lib/inbox-guard'
import { chatLauncherHtml, chatModuleSpec } from '../../../storefront/src/lib/plain-html/chat-launcher'
import { islandModuleUrl } from '../../../storefront/src/lib/plain-html/modules'
import { PRIVATE_PREFIXES } from '../../../storefront/src/lib/tracking-paths'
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
      pixelsModule: islandModuleUrl('pixels'),
      chatModule: islandModuleUrl('chat'),
      chatwootModule: islandModuleUrl('chatwoot'),
      consentCopy: consentContent,
    },
    null,
    2,
  )}\n`,
)
// The banner's copy exactly as `JSON.stringify` writes it (key order kept), spliced into the
// island config by the Rust page.
writeFileSync(join(out, 'consent-copy.json'), JSON.stringify(consentContent).replace(/</g, '\\u003c'))

// The island apps' fixed parts (`islandScript`'s pixels, chat and market entries), each as the
// exact JSON text `JSON.stringify` writes, so the Rust page can splice them in unchanged.
const STORE = '@@RS_STORE@@'
const BASE = '@@RS_BASE@@'
const chatSpec = JSON.stringify(chatModuleSpec(DEFAULT_INBOX_WIDGET, STORE))
const baseOf = (w: InboxWidget) => JSON.stringify(chatModuleSpec(w, STORE).config.base)
if (chatSpec.split(JSON.stringify(STORE).slice(1, -1)).length !== 2) throw new Error('chat title marker not unique')
// The market pop-up's words, per page language the copy knows (`marketSuggestionCopy`).
const marketCopy = (locale: string) => {
  const data = islandScript({
    bannerVersion: 1,
    region: 'open',
    tracking: { ga4: '', gtm: '', metaPixel: '', googleAds: '' },
    umami: null,
    marketBanner: true,
    locale,
  })
  const json = data.slice(data.indexOf('var c = ') + 8, data.indexOf(';\n  var nonce'))
  const at = json.indexOf('"market":')
  return json.slice(at + '"market":'.length, -1)
}
writeFileSync(
  join(out, 'island-apps.json'),
  `${JSON.stringify(
    {
      private: JSON.stringify(PRIVATE_PREFIXES),
      chatSpec: chatSpec.replace(baseOf(DEFAULT_INBOX_WIDGET), JSON.stringify(BASE)),
      market: { en: marketCopy('en'), hi: marketCopy('hi') },
      launcher: {
        bottom: LAUNCHER_BOTTOM,
        phoneEdge: PHONE_EDGE,
        phoneQuery: PHONE_QUERY,
        root: CHAT_ROOT_ATTR,
        fontInherit: chatFontFamily(true),
        fontSystem: chatFontFamily(false),
        open: inboxChatContent.open,
        label: inboxChatContent.launcher,
        icons: CHAT_ICON_PATHS,
      },
    },
    null,
    2,
  )}\n`,
)

// Launcher cases for the Rust unit test (`chat_launcher_matches_next`): each widget and the
// exact button Next draws for it.
const W = DEFAULT_INBOX_WIDGET
const widgets: InboxWidget[] = [
  W,
  { ...W, background: '#112233', textColour: '#ffffff' },
  { ...W, invertActivator: true },
  { ...W, invertActivator: true, background: '#000000' },
  { ...W, activatorIcon: 'none' },
  { ...W, activatorIcon: 'bubble', activatorLabel: 'Talk <to> "us" & co' },
  { ...W, activatorIcon: 'help', horizontal: 'left', vertical: 'higher' },
  { ...W, horizontal: 'center', vertical: 'highest', inheritFont: false },
  { ...W, activatorIcon: 'none', activatorLabel: 'Help', horizontal: 'left' },
  { ...W, activatorFontSize: 13, borderRadius: 7 },
  { ...W, borderRadius: 0, activatorFontSize: 20, horizontal: 'center' },
]
writeFileSync(
  join(out, 'chat-launcher-cases.json'),
  `${JSON.stringify(
    widgets.map((w) => ({ widget: w, html: chatLauncherHtml(w), base: chatModuleSpec(w, 'S').config.base })),
    null,
    1,
  )}\n`,
)
// The app embeds our apps ship (`commerce.blocks.config.ts`, the client-safe mirror of the
// manifests): app id, embed type, on by default, and the page kinds each draws on (`drawsOn`), for
// the Rust `app-embed` skip.
const { APP_BLOCK_SOURCES } = await import('../../../../commerce.blocks.config')
// `plain`: the page draws the embed itself instead of handing the page to React (`embeds.ts`).
const { PLAIN_EMBEDS } = await import('../../../storefront/src/lib/plain-html/embeds')
writeFileSync(
  join(out, 'app-embeds.json'),
  `${JSON.stringify(
    APP_BLOCK_SOURCES.flatMap((s) =>
      (s.embeds ?? []).map((e) => ({
        app: s.id,
        type: e.type,
        enabledByDefault: e.enabledByDefault ?? false,
        drawsOn: e.drawsOn,
        plain: PLAIN_EMBEDS.has(e.type),
      })),
    ),
    null,
    2,
  )}\n`,
)
console.log('wrote', out)
