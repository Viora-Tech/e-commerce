/**
 * Sweep: every `dangerouslySetInnerHTML` usage must be on the allow-list below, with a
 * reason. It's a real XSS surface, so each one should be there because the HTML is
 * either fully static/trusted (a `<style>` tag, JSON-LD we built ourselves) or already
 * sanitised upstream (rich text through packages/richtext) — never raw user input.
 *
 * Ratchet: a NEW `dangerouslySetInnerHTML` outside this list fails the sweep.
 */
import { describe, expect, it } from 'vitest'
import { findDangerousHtml, listFiles, loadSourceFile, toRel } from './walk'

type AllowEntry = { file: string; reason: string }

const ALLOWLIST: AllowEntry[] = [
  {
    file: 'apps/www/src/components/common/json-ld.tsx',
    reason:
      'JSON-LD <script> built from our own static SEO data (lib/seo.ts) with every `<` escaped as a unicode escape, so nothing can close the tag',
  },
  {
    file: 'packages/blocks/src/components/section-custom-css.tsx',
    reason:
      "merchant's own section CSS in a <style> tag; cleanCustomCss (section-settings.ts) strips every `<` and @import, so it cannot close the style element or open HTML",
  },
  {
    file: 'apps/admin-spa/src/shared/components/themes/customize/liquid-canvas-section.tsx',
    reason:
      "the merchant's own imported Shopify theme rendered by our Liquid engine for the Customize canvas; the API strips every <script> and inline on* handler first (theme-import.service.ts stripScripts)",
  },
  {
    file: 'packages/blocks/src/components/custom/embed-element.tsx',
    reason:
      'merchant Custom HTML, rendered only after sanitizeEmbedHtml (sanitize-html allow-list: no scripts, handlers, styles or foreign iframes); also sanitised on save',
  },
  {
    file: 'packages/blocks/src/components/rich-html.tsx',
    reason:
      'section body copy from a Puck richtext field, sanitised before it gets here: on the server by richtextNode (richtextHtml: legacy plain text escaped; HTML through a sanitize-html allow-list of inline marks, paragraphs, lists and links), or by RichCopy through storedRichtextHtml (the same allow-list, or escaped text where the sanitiser is not loaded)',
  },
  {
    file: 'apps/admin/src/components/layout/accent-style.tsx',
    reason: 'injects a <style> tag of computed CSS variables, not user input',
  },
  {
    file: 'apps/admin-spa/src/shared/components/settings/accent-preview.tsx',
    reason: 'injects a <style> tag to preview an accent colour, not user input',
  },
  {
    file: 'apps/storefront/src/app/-k/[storeId]/layout.tsx',
    reason: 'the theme <style> we build ourselves, not user input',
  },
  {
    file: 'apps/storefront/src/app/-o/[storeId]/layout.tsx',
    reason: 'the theme <style> we build ourselves, not user input',
  },
  {
    file: 'apps/storefront/src/app/-p/[storeId]/layout.tsx',
    reason: 'JSON-LD / theme <style> we build ourselves, not user input',
  },
  {
    file: 'apps/storefront/src/app/-s/[storeId]/layout.tsx',
    reason: 'JSON-LD / theme <style> we build ourselves, not user input',
  },
  {
    file: 'packages/blocks/src/components/icon.tsx',
    reason: 'renders a fixed, bundled SVG icon set, not user input',
  },
  {
    file: 'packages/ui/src/components/shadcn/chart.tsx',
    reason: 'vendored shadcn chart component, injects computed CSS variables',
  },
  {
    file: 'apps/admin-spa/src/shared/components/themes/customize/icon-picker-field.tsx',
    reason:
      'fixed SVG glyphs from our own icon set (blocks-icon-set.ts), looked up by key; an unknown key draws nothing',
  },
  {
    file: 'apps/storefront/src/app/-f/[storeId]/layout.tsx',
    reason:
      "the affiliate portal's one-line dark mode <script>, a constant in the file (SYSTEM_THEME) with no input, under the page nonce",
  },
  {
    file: 'apps/storefront/src/components/seo/json-ld-script.tsx',
    reason:
      'JSON-LD whose only caller (json-ld.tsx) passes jsonLd() output: JSON.stringify with every `<` escaped, so nothing can close the tag',
  },
  {
    file: 'apps/storefront/src/components/theme/blocks-shell-style.tsx',
    reason:
      'a <style> built by blocksShellCss from a parsed theme only: whole numbers, #rrggbb colours and scheme ids of a-z, 0-9 and hyphen (ThemeSchema)',
  },
  {
    file: 'packages/blocks/src/components/blocks-theme/blocks-cart-pay-marks.tsx',
    reason:
      "fixed payment logos of ours (payment-marks.ts); the store's own label only picks one and is shown as text",
  },
  {
    file: 'packages/blocks/src/components/blocks-theme/blocks-icon.tsx',
    reason:
      'fixed SVG glyphs from our own icon set (blocks-icon-set.ts), looked up by own key only; an unknown key draws nothing',
  },
  {
    file: 'packages/blocks/src/components/blocks-theme/blocks-payment-icons.tsx',
    reason:
      "fixed payment logos of ours (payment-marks.ts); the merchant's label only picks one and is shown as text",
  },
  {
    file: 'packages/blocks/src/components/cart-upsell/cart-drawer-custom.tsx',
    reason:
      'merchant Custom HTML cleaned on save and on every storefront read (cleanCustomHtml: the Embed allow-list, no scripts or handlers), unsaved HTML shows only in an empty-sandbox iframe; the CSS goes through scopedCss, which cuts at the first `<`',
  },
  {
    file: 'packages/blocks/src/components/cart-upsell/cart-sticky-button.tsx',
    reason:
      'merchant CSS in a <style> after scopedCss, which cuts everything from the first `<`, so it cannot close the style element or open HTML',
  },
]

function isAllowlisted(file: string): boolean {
  return ALLOWLIST.some((e) => e.file === file)
}

async function findViolations(): Promise<string[]> {
  const files = await listFiles(['apps', 'packages'], { includeTests: false })
  const out: string[] = []
  for (const f of files) {
    const rel = toRel(f)
    if (!rel.endsWith('.tsx')) continue
    const sf = loadSourceFile(f)
    if (findDangerousHtml(sf).length > 0) out.push(rel)
  }
  return out
}

describe('sweep: dangerous-html', () => {
  it('every dangerouslySetInnerHTML usage is allow-listed with a reason', async () => {
    const violations = await findViolations()
    const unlisted = violations.filter((v) => !isAllowlisted(v))
    expect(unlisted, `new dangerouslySetInnerHTML usage:\n${unlisted.join('\n')}`).toEqual([])
  })

  it('the allow-list has no stale entries', async () => {
    const violations = await findViolations()
    const stale = ALLOWLIST.filter((e) => !violations.includes(e.file))
    expect(stale).toEqual([])
  })
})
