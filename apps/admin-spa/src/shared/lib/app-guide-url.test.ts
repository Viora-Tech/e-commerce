import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { siteConfig } from '@commerce/config/site'
import { describe, expect, it } from 'vitest'
import { APP_GUIDE_FALLBACK, APP_GUIDE_PAGES, appGuideUrl } from './app-guide-url'

const guide = fileURLToPath(new URL('../../../../../docs/content/merchant-guide/', import.meta.url))

describe('appGuideUrl', () => {
  it("opens the app's own merchant-guide page", () => {
    expect(appGuideUrl('whatsapp')).toBe(
      `${siteConfig.urls.docs}/merchant-guide/apps/whatsapp`,
    )
    expect(appGuideUrl('delhivery')).toBe(`${siteConfig.urls.docs}/merchant-guide/apps/couriers`)
  })

  it('falls back to the Apps page, not the docs home', () => {
    expect(appGuideUrl('no-such-app')).toBe(
      `${siteConfig.urls.docs}/merchant-guide/apps/app-store`,
    )
  })

  it('points only at pages that exist in the docs', () => {
    for (const page of [...Object.values(APP_GUIDE_PAGES), APP_GUIDE_FALLBACK]) {
      expect(existsSync(`${guide}${page}.mdx`), page).toBe(true)
    }
  })
})
