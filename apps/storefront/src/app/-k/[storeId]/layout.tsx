import '@/app/globals.css'
import { liveThemeSettings, storeCheckoutLook, themeRootAttrs, themeToCss } from '@commerce/core'
import { checkoutBrandingVars } from '@commerce/core/checkout-settings'
import type { Metadata, Viewport } from 'next'
import { cookies, headers } from 'next/headers'
import type { CSSProperties, ReactNode } from 'react'
import CheckoutBrand from '@/components/checkout/checkout-brand'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import DocumentStyles from '@/components/theme/document-styles'
import { withThemeLogo } from '@/lib/checkout-look'
import { contractCopy } from '@/lib/contract-copy'
import { themeFontVariables } from '@/lib/fonts'
import { MARKET_HEADERS } from '@/lib/markets'
import { inStore } from '@/lib/store-context'
import { htmlThemeAttr, resolveThemeMode, THEME_COOKIE, themeViewport } from '@/lib/theme-mode'

type Props = { children: ReactNode; params: Promise<{ storeId: string }> }

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
  formatDetection: { telephone: false, date: false, address: false, email: false },
}

export async function generateViewport({ params }: Pick<Props, 'params'>): Promise<Viewport> {
  const { storeId } = await params
  const theme = await inStore(storeId, (tx) => liveThemeSettings(tx, storeId))
  return themeViewport(
    theme,
    resolveThemeMode((await cookies()).get(THEME_COOKIE)?.value, theme.darkMode),
  )
}

/**
 * The document of a private contract link (`/contract/<token>`, `lib/contract-routing.ts`): the
 * shop's logo, colours and type from its checkout, light or dark, with none of the theme's
 * header, scripts or pixels. The proxy routes here.
 */
export default async function ContractLayout({ children, params }: Props) {
  // Hooks
  const { storeId } = await params
  const { theme, checkout } = await inStore(storeId, async (tx) => ({
    theme: await liveThemeSettings(tx, storeId),
    checkout: await storeCheckoutLook({ tx, storeId }),
  }))
  const look = await withThemeLogo(storeId, checkout)
  const locale = (await headers()).get(MARKET_HEADERS.locale)
  const mode = resolveThemeMode((await cookies()).get(THEME_COOKIE)?.value, theme.darkMode)

  // Render logic
  const copy = contractCopy(locale)
  return (
    <html
      lang={locale === 'hi' ? 'hi' : 'en'}
      data-theme={htmlThemeAttr(mode)}
      className={themeFontVariables}
      {...themeRootAttrs(theme)}
    >
      <head>
        <DocumentStyles page="contract" />
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: CSS is built only from ThemeSchema-validated hex colours, numbers and enums; no free-form user string reaches it. */}
        <style dangerouslySetInnerHTML={{ __html: themeToCss(theme) }} />
        {theme.brand.favicon ? <link rel="icon" href={theme.brand.favicon.url} /> : null}
      </head>
      <body>
        <div
          className="ck min-h-dvh bg-ck-canvas font-ck text-[0.9375rem] leading-normal text-ck-ink antialiased"
          style={checkoutBrandingVars(look.branding) as CSSProperties}
        >
          <div className="mx-auto! flex min-h-dvh w-full max-w-[40rem] flex-col px-4">
            <header className="flex items-center justify-between gap-4 py-3">
              <CheckoutBrand
                storeName={look.storeName}
                logoUrl={look.logoUrl}
                logoDarkUrl={look.logoDarkUrl}
                href="/"
                label={copy.home}
              />
              <span className="flex shrink-0 items-center gap-1.5 text-[0.8125rem] text-ck-muted">
                <CheckoutIcon name="lock" className="size-4" />
                {copy.privateLink}
              </span>
            </header>
            {children}
          </div>
        </div>
      </body>
    </html>
  )
}
